// SPDX-License-Identifier: AGPL-3.0-only
// The mail server that operators typed in (P3.47, ADR 0108), as it is changed:
// by the API where only our own counts, and by the host's service
// (packages/devtools/src/mail-server.ts) where the login service has a copy.
// Nothing here opens a value.
import {
  MAIL_PREVIOUS_DAYS,
  MAIL_SECRET,
  MAIL_SWITCH_WAITS_MINUTES,
  type MailSwitchFailure,
  type SecretSource,
  type StoredSecret,
  uuidv7,
} from "@laganda/shared";
import { sql } from "drizzle-orm";

import { audit } from "./audit.ts";
import type { Tx } from "./database.ts";
import { type SealedSecret, sealedSecretSql } from "./installation-secrets.ts";
import { operatorActions } from "./operator-actions.ts";
import { outbox } from "./outbox.ts";

export type MailTarget = "trial" | "previous" | "env";

/** One change of the installation's secrets at a time, of any of them. */
export async function lock(tx: Tx): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended('ops.installation_secrets', 0))`,
  );
}

export async function sourceOf(tx: Tx, name: StoredSecret): Promise<SecretSource> {
  const { rows } = await tx.execute<{ source: SecretSource }>(
    sql`SELECT source FROM ops.installation_secrets WHERE name = ${name}`,
  );
  return rows[0]?.source ?? "env";
}

export async function saveSource(
  tx: Tx,
  name: StoredSecret,
  source: SecretSource,
): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO ops.installation_secrets AS s (name, source, changed_by_person_id)
    VALUES (${name}, ${source}, app.current_person_id())
    ON CONFLICT (name) DO UPDATE SET source = excluded.source,
      changed_by_person_id = excluded.changed_by_person_id, changed_at = now()
    RETURNING s.id`);
  return rows[0]!.id;
}

/** The sealed settings that a change would put to use; null when they are gone. */
export async function sealedMail(
  tx: Tx,
  slot: Exclude<MailTarget, "env">,
): Promise<SealedSecret | null> {
  const { rows } = await tx.execute<SealedSecret & Record<string, unknown>>(sql`
    SELECT ${sealedSecretSql} FROM ops.secret_values v
    WHERE v.name = ${MAIL_SECRET} AND v.slot = ${slot} AND v.expires_at > now()`);
  return rows[0] ?? null;
}

/** The server that is put to use; what it replaces is kept for a week if it was typed in. */
async function move(tx: Tx, target: MailTarget): Promise<void> {
  const until = sql`now() + make_interval(days => ${MAIL_PREVIOUS_DAYS})`;
  // The same statement for both: the two change places, or the one there is moves.
  if (target === "previous") {
    await tx.execute(sql`
      UPDATE ops.secret_values SET
        slot = CASE slot WHEN 'current' THEN 'previous' ELSE 'current' END,
        expires_at = CASE slot WHEN 'current' THEN ${until} END
      WHERE name = ${MAIL_SECRET} AND slot IN ('current', 'previous')`);
    return;
  }
  await tx.execute(
    sql`DELETE FROM ops.secret_values WHERE name = ${MAIL_SECRET} AND slot = 'previous'`,
  );
  await tx.execute(sql`
    UPDATE ops.secret_values SET slot = 'previous', expires_at = ${until}
    WHERE name = ${MAIL_SECRET} AND slot = 'current'`);
  if (target === "trial") {
    await tx.execute(sql`
      UPDATE ops.secret_values SET slot = 'current', expires_at = NULL
      WHERE name = ${MAIL_SECRET} AND slot = 'trial'`);
    await tx.execute(
      sql`UPDATE ops.mail_trials SET state = 'used', code_hash = NULL WHERE state = 'sent'`,
    );
  }
}

/**
 * Ours is changed, by the operator whose transaction this is, who may
 * (row-level security). Called with `lock` held.
 */
export async function apply(tx: Tx, target: MailTarget, env: boolean): Promise<void> {
  const from = await sourceOf(tx, MAIL_SECRET);
  await move(tx, target);
  const to = target === "env" ? "env" : "console";
  // Before a trial's server counts they have been told through the old one (ops:mail_trial).
  // Back to earlier settings needs no trial: they are told through the server that is left.
  if (target !== "trial" && (from === "console" || env)) {
    const payload = { switchId: uuidv7(), via: from === "console" ? "previous" : "env" };
    await tx.execute(sql`
      SELECT graphile_worker.add_job('ops:mail_notice', ${JSON.stringify(payload)}::json,
        max_attempts := 1)`);
  }
  const changed = {
    action: "platform.mail_server.changed",
    resourceType: "mail_server",
    resourceId: await saveSource(tx, MAIL_SECRET, to),
  } as const;
  await audit.record(tx, {
    ...changed,
    changedFields: [`from:${from}`, `to:${target === "previous" ? "previous" : to}`],
  });
  await operatorActions.record(tx, { ...changed, reason: null });
  await outbox.publish(tx, "ops.secret.changed", { name: MAIL_SECRET, source: to });
}

// --- Where the login service has a copy -----------------------------------------------

export type MailSwitchState = "waiting" | "running" | "undoing" | "changed" | "done" | "undone";

export interface MailSwitch {
  id: string;
  target: MailTarget;
  state: MailSwitchState;
  loginBefore: string | null;
  /** The operator who asked. */
  personId: string;
}

/** Asks the host's service for it. The settings are kept until it can no longer be fetched. */
export async function askHost(tx: Tx, target: MailTarget): Promise<void> {
  const waits = sql`make_interval(mins => ${MAIL_SWITCH_WAITS_MINUTES})`;
  await tx.execute(sql`
    UPDATE ops.mail_switches SET state = 'undone', failure = 'expired'
    WHERE state = 'waiting' AND created_at < now() - ${waits}`);
  await tx.execute(sql`
    INSERT INTO ops.mail_switches (id, target, person_id)
    VALUES (${uuidv7()}, ${target}, app.current_person_id())`);
  await tx.execute(sql`
    UPDATE ops.secret_values SET expires_at = greatest(expires_at, now() + 2 * ${waits})
    WHERE name = ${MAIL_SECRET} AND slot = ${target}`);
}

/** What the host's service has to do: a change first, and then what is left of one. */
export async function nextSwitch(tx: Tx): Promise<MailSwitch | null> {
  const { rows } = await tx.execute<MailSwitch & Record<string, unknown>>(sql`
    SELECT id, target, state, login_before AS "loginBefore", person_id AS "personId"
    FROM ops.mail_switches
    WHERE state IN ('running', 'undoing', 'changed')
      OR (state = 'waiting'
        AND created_at > now() - make_interval(mins => ${MAIL_SWITCH_WAITS_MINUTES}))
    ORDER BY state = 'changed', id LIMIT 1`);
  return rows[0] ?? null;
}

/** Written before the login service is touched: a change that stops here is found and taken back. */
export async function claim(tx: Tx, id: string, loginBefore: string | null): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE ops.mail_switches SET state = 'running', login_before = ${loginBefore}
    WHERE id = ${id} AND state = 'waiting' RETURNING id`);
  return rows.length > 0;
}

/** Whoever changes the state first decides how it ends; false when somebody else has. */
export async function advance(
  tx: Tx,
  id: string,
  from: readonly MailSwitchState[],
  to: MailSwitchState,
  failure: MailSwitchFailure | null = null,
): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE ops.mail_switches SET state = ${to}, failure = coalesce(failure, ${failure}::text)
    WHERE id = ${id} AND state = ANY (${`{${from.join(",")}}`}::text[]) RETURNING id`);
  if (to === "undone") {
    // What was typed in lives no longer than its trial.
    await tx.execute(sql`
      UPDATE ops.secret_values v SET expires_at = t.expires_at FROM ops.mail_trials t
      WHERE t.value_id = v.id AND v.slot = 'trial'`);
  }
  return rows.length > 0;
}
