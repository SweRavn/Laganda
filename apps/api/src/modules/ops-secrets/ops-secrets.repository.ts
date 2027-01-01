// SPDX-License-Identifier: AGPL-3.0-only
// The installation's secrets (ops.installation_secrets: which, when, by whom;
// ops.secret_values: what was typed in, sealed) and the mail server's trials
// and changes. Nothing here returns an opened value.
import { type SealedSecret, sealedSecretSql, sql, type Tx } from "@laganda/db";
import { MAIL_SECRET, type SecretSource, type StoredSecret } from "@laganda/shared";

export interface SecretRow {
  id: string;
  name: string;
  source: SecretSource;
  changedAt: string;
  /** As the operators' own page calls them. */
  changedBy: string | null;
}

export type Slot = "current" | "previous" | "trial";

/** One change at a time, of any of them. */
export async function lock(tx: Tx): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended('ops.installation_secrets', 0))`,
  );
}

export async function secrets(tx: Tx): Promise<SecretRow[]> {
  const { rows } = await tx.execute<SecretRow & Record<string, unknown>>(sql`
    SELECT s.id, s.name, s.source, s.changed_at AS "changedAt",
      (SELECT coalesce(o.label, app.operator_name(o.person_id)) FROM public.platform_operators o
       WHERE o.person_id = s.changed_by_person_id
       ORDER BY o.valid_to DESC NULLS FIRST LIMIT 1) AS "changedBy"
    FROM ops.installation_secrets s`);
  return rows.map((r) => ({ ...r, changedAt: new Date(r.changedAt).toISOString() }));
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

/** Puts a sealed value in a slot; what was there is gone. */
export async function putValue(
  tx: Tx,
  value: { id: string; name: StoredSecret; slot: Slot; sealed: string; minutes?: number },
): Promise<void> {
  await deleteValue(tx, value.name, value.slot);
  await tx.execute(sql`
    INSERT INTO ops.secret_values (id, name, slot, sealed, expires_at)
    VALUES (${value.id}, ${value.name}, ${value.slot}, ${value.sealed},
      now() + make_interval(mins => ${value.minutes ?? null}::int))`);
}

export async function deleteValue(tx: Tx, name: StoredSecret, slot: Slot): Promise<void> {
  await tx.execute(sql`DELETE FROM ops.secret_values WHERE name = ${name} AND slot = ${slot}`);
}

export async function sealedMail(tx: Tx, slot: Slot): Promise<SealedSecret | null> {
  const { rows } = await tx.execute<SealedSecret & Record<string, unknown>>(sql`
    SELECT ${sealedSecretSql} FROM ops.secret_values v
    WHERE v.name = ${MAIL_SECRET} AND v.slot = ${slot}
      AND (v.expires_at IS NULL OR v.expires_at > now())`);
  return rows[0] ?? null;
}

/** The server that is put to use; what it replaces is kept for `days` if it was typed in. */
export async function moveMail(
  tx: Tx,
  target: "trial" | "previous" | "env",
  days: number,
): Promise<void> {
  const until = sql`now() + make_interval(days => ${days})`;
  // The same statement for both: the two change places, or the one there is moves.
  if (target === "previous") {
    await tx.execute(sql`
      UPDATE ops.secret_values SET
        slot = CASE slot WHEN 'current' THEN 'previous' ELSE 'current' END,
        expires_at = CASE slot WHEN 'current' THEN ${until} END
      WHERE name = ${MAIL_SECRET} AND slot IN ('current', 'previous')`);
    return;
  }
  await deleteValue(tx, MAIL_SECRET, "previous");
  await tx.execute(sql`
    UPDATE ops.secret_values SET slot = 'previous', expires_at = ${until}
    WHERE name = ${MAIL_SECRET} AND slot = 'current'`);
  if (target === "trial") {
    await tx.execute(sql`
      UPDATE ops.secret_values SET slot = 'current', expires_at = NULL
      WHERE name = ${MAIL_SECRET} AND slot = 'trial'`);
  }
}

// --- Trials ---------------------------------------------------------------------------

export interface TrialRow {
  id: string;
  state: "sending" | "sent" | "failed";
  failure: string | null;
  own: boolean;
  codeHash: string | null;
  attempts: number;
  expiresAt: string;
}

/** The mail server's page: the last trial, and until when the earlier settings are there. */
export async function mailStatus(
  tx: Tx,
): Promise<{ trial: TrialRow | null; previousUntil: string | null; settling: boolean }> {
  const { rows } = await tx.execute<{
    trial: TrialRow | null;
    previousUntil: string | null;
    settling: boolean;
  }>(sql`
    SELECT
      (SELECT jsonb_build_object('id', t.id, 'state', t.state, 'failure', t.failure,
          'own', t.person_id = app.current_person_id(), 'codeHash', t.code_hash,
          'attempts', t.attempts, 'expiresAt', t.expires_at)
        FROM ops.mail_trials t
        WHERE t.state IN ('sending', 'sent', 'failed') AND t.expires_at > now()
        ORDER BY t.id DESC LIMIT 1) AS trial,
      (SELECT v.expires_at FROM ops.secret_values v
        WHERE v.name = ${MAIL_SECRET} AND v.slot = 'previous' AND v.expires_at > now())
        AS "previousUntil",
      EXISTS (SELECT 1 FROM ops.mail_switches s WHERE s.state IN ('started', 'undoing')) AS settling`);
  const row = rows[0]!;
  const iso = (at: string) => new Date(at).toISOString();
  return {
    settling: row.settling,
    previousUntil: row.previousUntil ? iso(row.previousUntil) : null,
    trial: row.trial ? { ...row.trial, expiresAt: iso(row.trial.expiresAt) } : null,
  };
}

/** Trials by everybody in the last hour. */
export async function recentTrials(tx: Tx): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM ops.mail_trials WHERE created_at > now() - interval '1 hour'`);
  return rows[0]!.n;
}

export async function addTrial(
  tx: Tx,
  trial: { id: string; valueId: string; minutes: number },
): Promise<void> {
  await tx.execute(sql`
    WITH older AS (
      UPDATE ops.mail_trials SET state = 'replaced', code_hash = NULL
      WHERE state IN ('sending', 'sent', 'failed'))
    INSERT INTO ops.mail_trials (id, person_id, value_id, expires_at)
    VALUES (${trial.id}, app.current_person_id(), ${trial.valueId},
      now() + make_interval(mins => ${trial.minutes}))`);
  // Once: a code that is sent twice is two codes, and the operator is waiting at the page.
  await tx.execute(sql`
    SELECT graphile_worker.add_job('ops:mail_trial', ${JSON.stringify({ trialId: trial.id })}::json,
      max_attempts := 1)`);
}

/** A wrong code; after the last one the trial is over, and what was typed in is gone. */
export async function wrongCode(tx: Tx, trialId: string, over: boolean): Promise<void> {
  await tx.execute(sql`
    UPDATE ops.mail_trials SET attempts = attempts + 1,
      state = ${over ? "failed" : "sent"}, failure = ${over ? "code" : null}
    WHERE id = ${trialId}`);
  if (over) await deleteValue(tx, MAIL_SECRET, "trial");
}

export async function trialUsed(tx: Tx): Promise<void> {
  await tx.execute(
    sql`UPDATE ops.mail_trials SET state = 'used', code_hash = NULL WHERE state = 'sent'`,
  );
}

// --- Changes --------------------------------------------------------------------------

export interface SwitchRow {
  state: "started" | "undoing" | "done" | "undone";
  loginBefore: string | null;
}

/**
 * Written before the login service is touched. The job that takes it back if
 * nobody finishes is in the same transaction.
 */
export async function startSwitch(
  tx: Tx,
  input: { id: string; target: string; loginBefore: string | null; recoverAfterSeconds: number },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO ops.mail_switches (id, target, login_before, person_id)
    VALUES (${input.id}, ${input.target}, ${input.loginBefore}, app.current_person_id())`);
  await tx.execute(sql`
    SELECT graphile_worker.add_job('ops:mail_switch_recover',
      ${JSON.stringify({ switchId: input.id })}::json,
      run_at := now() + make_interval(secs => ${input.recoverAfterSeconds}))`);
}

/** Whoever changes the state first decides how it ends; false when somebody else has. */
export async function endSwitch(
  tx: Tx,
  id: string,
  from: readonly SwitchRow["state"][],
  to: SwitchRow["state"],
): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE ops.mail_switches SET state = ${to}
    WHERE id = ${id} AND state = ANY (${`{${from.join(",")}}`}::text[]) RETURNING id`);
  return rows.length > 0;
}

export async function findSwitch(tx: Tx, id: string): Promise<SwitchRow | null> {
  const { rows } = await tx.execute<SwitchRow & Record<string, unknown>>(sql`
    SELECT state, login_before AS "loginBefore" FROM ops.mail_switches WHERE id = ${id}`);
  return rows[0] ?? null;
}

/** The operators are told through the server that was just left (the worker's job). */
export async function tellThroughOld(
  tx: Tx,
  switchId: string,
  via: "previous" | "env",
): Promise<void> {
  await tx.execute(sql`
    SELECT graphile_worker.add_job('ops:mail_notice', ${JSON.stringify({ switchId, via })}::json,
      max_attempts := 1)`);
}
