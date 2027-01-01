// SPDX-License-Identifier: AGPL-3.0-only
// The tables between the console and the host (migration 0196). The API reads
// them and adds a request; only the host says how it went.

import { sql, type Tx } from "@laganda/db";
import type {
  HostReleaseSchema,
  ServerApproval,
  ServerUpdateApproval,
  ServerUpdateRequest,
  z,
} from "@laganda/shared";

/** A row as the driver gives it: times are text. */
export type AsText<T> = {
  [K in keyof T]: Exclude<T[K], Date> | (Date extends T[K] ? string : never);
} & Record<string, unknown>;
export const time = (value: string | null) => (value === null ? null : new Date(value));

/**
 * The host has not said anything for so long, in a row that has reported_at.
 * While it carries out a request it says how far it is instead, for up to two
 * hours.
 */
export const hostIsSilent = (minutes: number) => sql`
  (reported_at < now() - make_interval(mins => ${minutes}) AND NOT EXISTS (
    SELECT 1 FROM ops.requests r WHERE r.finished_at IS NULL AND r.state = 'running'
      AND r.updated_at > now() - interval '2 hours'))`;

export interface HostStateRow {
  reportedAt: Date;
  silent: boolean;
  onHold: boolean;
  testCheckedAt: Date | null;
  testAnswers: boolean | null;
  testVersion: string | null;
  testUpdatedAt: Date | null;
  releases: z.infer<typeof HostReleaseSchema>[];
  approval: ServerApproval | null;
}

export async function hostState(tx: Tx, silentMinutes: number): Promise<HostStateRow | null> {
  const { rows } = await tx.execute<AsText<HostStateRow>>(sql`
    SELECT reported_at AS "reportedAt",
      ${hostIsSilent(silentMinutes)} AS silent,
      on_hold AS "onHold", test_checked_at AS "testCheckedAt", test_answers AS "testAnswers",
      test_version AS "testVersion", test_updated_at AS "testUpdatedAt", releases, approval
    FROM ops.host_state`);
  const row = rows[0];
  if (!row) return null;
  return {
    ...row,
    reportedAt: new Date(row.reportedAt),
    testCheckedAt: time(row.testCheckedAt),
    testUpdatedAt: time(row.testUpdatedAt),
  };
}

export interface UpdateRow {
  server: "this" | "test";
  version: string;
  result: "ok" | "rolled_back" | "failed";
  detail: string | null;
  finishedAt: Date;
}

/** Each server's latest update of the version, and the latest that went well. */
export async function lastUpdates(tx: Tx): Promise<UpdateRow[]> {
  const latest = (server: string, only = sql``) => sql`
    (SELECT server, version, result, detail, finished_at AS "finishedAt" FROM ops.server_updates
     WHERE server = ${server} AND kind = 'deploy' ${only} ORDER BY finished_at DESC LIMIT 1)`;
  const ok = sql`AND result = 'ok'`;
  const { rows } = await tx.execute<AsText<UpdateRow>>(sql`
    ${latest("this")} UNION ALL ${latest("this", ok)}
    UNION ALL ${latest("test")} UNION ALL ${latest("test", ok)}`);
  return rows.map((row) => ({ ...row, finishedAt: new Date(row.finishedAt) }));
}

const COLUMNS = sql`id, version, urgent, state, step, refusal, created_at AS "createdAt",
  finished_at AS "finishedAt"`;

type RequestRow = AsText<ServerUpdateRequest>;
const toRequest = (row: RequestRow): ServerUpdateRequest => ({
  ...row,
  createdAt: new Date(row.createdAt).toISOString(),
  finishedAt: time(row.finishedAt)?.toISOString() ?? null,
});

/** The latest for a version; another kind of work (part E2) has its own view. */
export async function latestRequest(tx: Tx): Promise<ServerUpdateRequest | null> {
  const { rows } = await tx.execute<RequestRow>(sql`
    SELECT ${COLUMNS} FROM ops.requests WHERE action = 'deploy' ORDER BY created_at DESC LIMIT 1`);
  return rows[0] ? toRequest(rows[0]) : null;
}

/** Null when one is open already, of any kind, also one that was written at the same moment. */
export async function insertRequest(
  tx: Tx,
  version: string,
  urgent: boolean,
  approval: ServerUpdateApproval | null,
): Promise<ServerUpdateRequest | null> {
  const { rows } = await tx.execute<RequestRow>(sql`
    INSERT INTO ops.requests (action, version, urgent, approval)
    VALUES ('deploy', ${version}, ${urgent}, ${approval && JSON.stringify(approval)}::jsonb)
    ON CONFLICT DO NOTHING RETURNING ${COLUMNS}`);
  return rows[0] ? toRequest(rows[0]) : null;
}
