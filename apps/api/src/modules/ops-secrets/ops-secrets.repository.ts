// SPDX-License-Identifier: AGPL-3.0-only
// The installation's secrets (ops.installation_secrets: which, when, by whom;
// ops.secret_values: what was typed in, sealed) and the mail server's trials;
// how it is changed is in @laganda/db (`mailServer`), which the host's service
// shares. Nothing here returns an opened value.
import { sql, type Tx } from "@laganda/db";
import {
  HOST_SILENT_MINUTES,
  MAIL_SECRET,
  MAIL_SWITCH_WAITS_MINUTES,
  type OpsMail,
  type SecretSource,
  type StoredSecret,
} from "@laganda/shared";

export interface SecretRow {
  id: string;
  name: string;
  source: SecretSource;
  changedAt: string;
  /** As the operators' own page calls them. */
  changedBy: string | null;
}

export type Slot = "current" | "previous" | "trial";

export async function secrets(tx: Tx): Promise<SecretRow[]> {
  const { rows } = await tx.execute<SecretRow & Record<string, unknown>>(sql`
    SELECT s.id, s.name, s.source, s.changed_at AS "changedAt",
      (SELECT coalesce(o.label, app.operator_name(o.person_id)) FROM public.platform_operators o
       WHERE o.person_id = s.changed_by_person_id
       ORDER BY o.valid_to DESC NULLS FIRST LIMIT 1) AS "changedBy"
    FROM ops.installation_secrets s`);
  return rows.map((r) => ({ ...r, changedAt: new Date(r.changedAt).toISOString() }));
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

export interface MailStatus {
  trial: TrialRow | null;
  previousUntil: string | null;
  change: OpsMail["change"];
  /** The host's update service has been heard of lately. */
  hostAnswers: boolean;
}

/** The mail server's page: the last trial, the last change, and until when the earlier settings are there. */
export async function mailStatus(tx: Tx): Promise<MailStatus> {
  const { rows } = await tx.execute<MailStatus & Record<string, unknown>>(sql`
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
      (SELECT CASE
          WHEN s.state IN ('changed', 'done') THEN NULL
          WHEN s.state = 'undone' THEN jsonb_build_object('state', 'failed', 'failure', s.failure)
          WHEN s.state = 'waiting'
            AND s.created_at < now() - make_interval(mins => ${MAIL_SWITCH_WAITS_MINUTES})
            THEN jsonb_build_object('state', 'failed', 'failure', 'expired')
          ELSE jsonb_build_object('state', s.state, 'failure', s.failure) END
        FROM ops.mail_switches s ORDER BY s.id DESC LIMIT 1) AS change,
      EXISTS (SELECT 1 FROM ops.host_state h
        WHERE h.reported_at > now() - make_interval(mins => ${HOST_SILENT_MINUTES})) AS "hostAnswers"`);
  const row = rows[0]!;
  const iso = (at: string) => new Date(at).toISOString();
  return {
    ...row,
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
