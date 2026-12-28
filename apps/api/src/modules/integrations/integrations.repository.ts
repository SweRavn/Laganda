// SPDX-License-Identifier: AGPL-3.0-only
// Integrations' queries (P3.15 part D, ADR 0051): a club's connections, how
// far each has come, and the log of the runs. Nothing secret is here but the
// hash of a webhook's token.
import { sql, type Tx } from "@laganda/db";
import type { IntegrationStopReason } from "@laganda/shared";

export interface ConnectionRow {
  id: string;
  clubId: string;
  pluginId: string;
  status: "active" | "paused" | "stopped";
  stopReason: IntegrationStopReason | null;
  remoteSpaces: { ref: string; name: string }[];
  webhook: boolean;
  cursor: string | null;
  fullStartedAt: Date | null;
  fullAt: Date | null;
  nextSyncAt: Date;
  lastStartedAt: Date | null;
  lastSyncAt: Date | null;
  failures: number;
  lastError: string | null;
  errorSince: Date | null;
}

type ConnectionDb = {
  id: string;
  club_id: string;
  plugin_id: string;
  status: ConnectionRow["status"];
  stop_reason: IntegrationStopReason | null;
  remote_spaces: ConnectionRow["remoteSpaces"];
  webhook: boolean;
  cursor: string | null;
  full_started_at: string | null;
  full_at: string | null;
  next_sync_at: string;
  last_started_at: string | null;
  last_sync_at: string | null;
  failures: number;
  last_error: string | null;
  error_since: string | null;
};
const COLUMNS = sql`id, club_id, plugin_id, status, stop_reason, remote_spaces,
  hook_token_hash IS NOT NULL AS webhook, cursor, full_started_at, full_at, next_sync_at,
  last_started_at, last_sync_at, failures, last_error, error_since`;
const at = (value: string | null) => (value === null ? null : new Date(value));
const toConnection = (r: ConnectionDb): ConnectionRow => ({
  id: r.id,
  clubId: r.club_id,
  pluginId: r.plugin_id,
  status: r.status,
  stopReason: r.stop_reason,
  remoteSpaces: r.remote_spaces,
  webhook: r.webhook,
  cursor: r.cursor,
  fullStartedAt: at(r.full_started_at),
  fullAt: at(r.full_at),
  nextSyncAt: new Date(r.next_sync_at),
  lastStartedAt: at(r.last_started_at),
  lastSyncAt: at(r.last_sync_at),
  failures: r.failures,
  lastError: r.last_error,
  errorSince: at(r.error_since),
});
const time = (value: Date) => sql`${value.toISOString()}::timestamptz`;

export async function connections(tx: Tx, clubId: string): Promise<ConnectionRow[]> {
  const { rows } = await tx.execute<ConnectionDb>(sql`
    SELECT ${COLUMNS} FROM public.integration_connections WHERE club_id = ${clubId}
    ORDER BY plugin_id`);
  return rows.map(toConnection);
}

export async function connection(
  tx: Tx,
  clubId: string,
  pluginId: string,
  options: { lock?: boolean } = {},
): Promise<ConnectionRow | null> {
  const { rows } = await tx.execute<ConnectionDb>(sql`
    SELECT ${COLUMNS} FROM public.integration_connections
    WHERE club_id = ${clubId} AND plugin_id = ${pluginId} ${options.lock ? sql`FOR UPDATE` : sql``}`);
  return rows[0] ? toConnection(rows[0]) : null;
}

/** Connected (again): active, from the beginning, due now. */
export async function connect(
  tx: Tx,
  clubId: string,
  pluginId: string,
  values: { remoteSpaces: ConnectionRow["remoteSpaces"]; hookTokenHash: string | null; now: Date },
): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.integration_connections AS c (club_id, plugin_id, status, remote_spaces,
      hook_token_hash, next_sync_at)
    VALUES (${clubId}, ${pluginId}, 'active', ${JSON.stringify(values.remoteSpaces)}::jsonb,
      ${values.hookTokenHash}, ${time(values.now)})
    ON CONFLICT (club_id, plugin_id) DO UPDATE SET status = 'active', stop_reason = NULL,
      remote_spaces = excluded.remote_spaces, hook_token_hash = excluded.hook_token_hash,
      cursor = NULL, full_started_at = NULL, full_at = NULL, next_sync_at = excluded.next_sync_at,
      lease = NULL, lease_until = NULL, failures = 0, last_error = NULL, error_since = NULL,
      last_hook_at = NULL
    RETURNING id`);
  return rows[0]!.id;
}

/** Stops being kept in step; whatever runs now has lost its lease. */
export async function halt(
  tx: Tx,
  id: string,
  status: "paused" | "stopped",
  reason: IntegrationStopReason | null = null,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.integration_connections SET status = ${status}, stop_reason = ${reason},
      lease = NULL, lease_until = NULL WHERE id = ${id}`);
}

/** The settings changed: the cursor and the webhook belonged to the old ones. */
export async function reset(
  tx: Tx,
  clubId: string,
  pluginId: string,
  reason: IntegrationStopReason,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.integration_connections SET status = 'stopped', stop_reason = ${reason},
      lease = NULL, lease_until = NULL, cursor = NULL, full_started_at = NULL, full_at = NULL,
      hook_token_hash = NULL, last_hook_at = NULL
    WHERE club_id = ${clubId} AND plugin_id = ${pluginId}`);
}

export async function resume(tx: Tx, id: string, now: Date): Promise<void> {
  await tx.execute(sql`
    UPDATE public.integration_connections SET status = 'active', stop_reason = NULL, failures = 0,
      next_sync_at = ${time(now)} WHERE id = ${id}`);
}

/** As soon as the job comes by. */
export async function syncNow(tx: Tx, id: string, now: Date): Promise<void> {
  await tx.execute(sql`
    UPDATE public.integration_connections SET next_sync_at = least(next_sync_at, ${time(now)})
    WHERE id = ${id}`);
}

export async function remove(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`DELETE FROM public.integration_connections WHERE id = ${id}`);
}

/** From the beginning, soon: what is fetched for has changed. */
export async function startOver(tx: Tx, id: string, now: Date): Promise<void> {
  await tx.execute(sql`
    UPDATE public.integration_connections SET cursor = NULL, full_started_at = NULL, full_at = NULL,
      next_sync_at = CASE WHEN failures = 0 THEN ${time(now)} ELSE next_sync_at END,
      lease = NULL, lease_until = NULL WHERE id = ${id}`);
}

/**
 * There is something to send. Not while it is failing (it waits), and never
 * a wait for a run in progress (SKIP LOCKED): it looks for more when it ends.
 */
export async function wake(tx: Tx, ids: readonly string[], now: Date): Promise<void> {
  await tx.execute(sql`
    UPDATE public.integration_connections SET next_sync_at = ${time(now)}
    WHERE id IN (SELECT id FROM public.integration_connections
      WHERE id = ANY (${`{${ids.join(",")}}`}::uuid[]) AND status = 'active' AND failures = 0
        AND next_sync_at > ${time(now)}
      ORDER BY id FOR UPDATE SKIP LOCKED)`);
}

// --- Runs --------------------------------------------------------------------------

/** What is due, across clubs (integration_connections_due_idx). */
export async function due(
  tx: Tx,
  now: Date,
  limit: number,
): Promise<{ id: string; clubId: string; pluginId: string }[]> {
  const { rows } = await tx.execute<{ id: string; club_id: string; plugin_id: string }>(sql`
    SELECT id, club_id, plugin_id FROM public.integration_connections
    WHERE status = 'active' AND next_sync_at <= ${time(now)}
      AND (lease_until IS NULL OR lease_until < ${time(now)})
    ORDER BY next_sync_at, id LIMIT ${limit}`);
  return rows.map((r) => ({ id: r.id, clubId: r.club_id, pluginId: r.plugin_id }));
}

/** One run at a time per connection; null: somebody else has it, or it is no longer due. */
export async function claim(
  tx: Tx,
  id: string,
  values: { lease: string; until: Date; now: Date; next: Date },
): Promise<ConnectionRow | null> {
  const { rows } = await tx.execute<ConnectionDb>(sql`
    UPDATE public.integration_connections c SET lease = ${values.lease},
      lease_until = ${time(values.until)}, last_started_at = ${time(values.now)},
      next_sync_at = ${time(values.next)}
    WHERE id = ${id} AND status = 'active' AND next_sync_at <= ${time(values.now)}
      AND (lease_until IS NULL OR lease_until < ${time(values.now)})
      AND EXISTS (SELECT 1 FROM public.clubs WHERE id = c.club_id AND status <> 'archived')
    RETURNING ${COLUMNS}`);
  return rows[0] ? toConnection(rows[0]) : null;
}

/** Locks the connection if the run still has it. */
export async function holdLease(tx: Tx, id: string, lease: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.integration_connections WHERE id = ${id} AND lease = ${lease} FOR UPDATE`);
  return rows.length > 0;
}

export interface Progress {
  cursor: string | null;
  fullStartedAt: Date | null;
  fullAt: Date | null;
}

export async function saveProgress(tx: Tx, id: string, p: Progress): Promise<void> {
  await tx.execute(sql`
    UPDATE public.integration_connections SET cursor = ${p.cursor},
      full_started_at = ${p.fullStartedAt ? time(p.fullStartedAt) : null},
      full_at = ${p.fullAt ? time(p.fullAt) : null}
    WHERE id = ${id}`);
}

/** It went well. `planned`: unless something woke it since, `next` is when it runs again. */
export async function finishWell(
  tx: Tx,
  id: string,
  values: { now: Date; planned: Date; next: Date },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.integration_connections SET lease = NULL, lease_until = NULL, failures = 0,
      last_error = NULL, error_since = NULL, last_sync_at = ${time(values.now)},
      next_sync_at = CASE WHEN next_sync_at = ${time(values.planned)} THEN ${time(values.next)}
        ELSE next_sync_at END
    WHERE id = ${id}`);
}

/** Nothing was done, and is not for a while. */
export async function postpone(tx: Tx, id: string, next: Date): Promise<void> {
  await tx.execute(sql`
    UPDATE public.integration_connections SET lease = NULL, lease_until = NULL,
      next_sync_at = ${time(next)} WHERE id = ${id}`);
}

export async function finishBadly(
  tx: Tx,
  id: string,
  values: { now: Date; next: Date; failures: number; error: string },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.integration_connections SET lease = NULL, lease_until = NULL,
      failures = ${values.failures}, last_error = ${values.error},
      error_since = coalesce(error_since, ${time(values.now)}), next_sync_at = ${time(values.next)}
    WHERE id = ${id}`);
}

export async function insertRun(
  tx: Tx,
  run: {
    clubId: string;
    connectionId: string;
    startedAt: Date;
    endedAt: Date;
    outcome: string;
    complete: boolean;
    received: number;
    sent: number;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.integration_runs (club_id, connection_id, started_at, ended_at, outcome,
      complete, received, sent)
    VALUES (${run.clubId}, ${run.connectionId}, ${time(run.startedAt)}, ${time(run.endedAt)},
      ${run.outcome}, ${run.complete}, ${run.received}, ${run.sent})`);
}

export async function latestRuns(
  tx: Tx,
  connectionId: string,
  limit: number,
): Promise<{ startedAt: Date; outcome: string; received: number; sent: number }[]> {
  const { rows } = await tx.execute<{
    started_at: string;
    outcome: string;
    received: number;
    sent: number;
  }>(sql`
    SELECT started_at, outcome, received, sent FROM public.integration_runs
    WHERE connection_id = ${connectionId} ORDER BY id DESC LIMIT ${limit}`);
  return rows.map((r) => ({
    startedAt: new Date(r.started_at),
    outcome: r.outcome,
    received: r.received,
    sent: r.sent,
  }));
}

// --- Webhooks ------------------------------------------------------------------------

/** The connection of a webhook's address, across clubs (integration_connections_hook_unique). */
export async function byHookToken(
  tx: Tx,
  hash: string,
): Promise<{ id: string; clubId: string; pluginId: string } | null> {
  const { rows } = await tx.execute<{ id: string; club_id: string; plugin_id: string }>(sql`
    SELECT id, club_id, plugin_id FROM public.integration_connections
    WHERE hook_token_hash = ${hash} AND status = 'active'`);
  const r = rows[0];
  return r ? { id: r.id, clubId: r.club_id, pluginId: r.plugin_id } : null;
}

/**
 * A webhook that has proved itself: the next run is now, but at most one
 * `every` ms, and not while it is failing. Each is newer than the one before,
 * so the same one sent again does nothing.
 */
export async function hinted(
  tx: Tx,
  id: string,
  values: { sentAt: Date; now: Date; every: number },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.integration_connections SET last_hook_at = ${time(values.sentAt)},
      next_sync_at = CASE WHEN failures > 0 THEN next_sync_at ELSE least(next_sync_at,
        greatest(${time(values.now)}, last_started_at + make_interval(secs => ${values.every / 1000}))) END
    WHERE id = ${id} AND status = 'active'
      AND (last_hook_at IS NULL OR last_hook_at < ${time(values.sentAt)})`);
}
