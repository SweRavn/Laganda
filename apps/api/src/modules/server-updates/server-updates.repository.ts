// SPDX-License-Identifier: AGPL-3.0-only
// The tables between the console and the host (migration 0196). The API reads
// them and adds a request; only the host says how it went.

import { sql, type Tx } from "@laganda/db";
import type { HostReleaseSchema, ServerUpdateRequest, z } from "@laganda/shared";

/** A row as the driver gives it: times are text. */
type AsText<T> = {
  [K in keyof T]: Exclude<T[K], Date> | (Date extends T[K] ? string : never);
} & Record<string, unknown>;
const time = (value: string | null) => (value === null ? null : new Date(value));

export interface HostStateRow {
  reportedAt: Date;
  silent: boolean;
  onHold: boolean;
  testCheckedAt: Date | null;
  testAnswers: boolean | null;
  testVersion: string | null;
  testUpdatedAt: Date | null;
  releases: z.infer<typeof HostReleaseSchema>[];
}

export async function hostState(tx: Tx, silentMinutes: number): Promise<HostStateRow | null> {
  const { rows } = await tx.execute<AsText<HostStateRow>>(sql`
    SELECT reported_at AS "reportedAt",
      reported_at < now() - make_interval(mins => ${silentMinutes}) AS silent,
      on_hold AS "onHold", test_checked_at AS "testCheckedAt", test_answers AS "testAnswers",
      test_version AS "testVersion", test_updated_at AS "testUpdatedAt", releases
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

/** Each server's latest update, and the latest that went well. */
export async function lastUpdates(tx: Tx): Promise<UpdateRow[]> {
  const latest = (server: string, only = sql``) => sql`
    (SELECT server, version, result, detail, finished_at AS "finishedAt" FROM ops.server_updates
     WHERE server = ${server} ${only} ORDER BY finished_at DESC LIMIT 1)`;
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

export async function latestRequest(tx: Tx): Promise<ServerUpdateRequest | null> {
  const { rows } = await tx.execute<RequestRow>(sql`
    SELECT ${COLUMNS} FROM ops.requests ORDER BY created_at DESC LIMIT 1`);
  return rows[0] ? toRequest(rows[0]) : null;
}

/** Null when one is open already, also one that was written at the same moment. */
export async function insertRequest(
  tx: Tx,
  version: string,
  urgent: boolean,
): Promise<ServerUpdateRequest | null> {
  const { rows } = await tx.execute<RequestRow>(sql`
    INSERT INTO ops.requests (action, version, urgent) VALUES ('deploy', ${version}, ${urgent})
    ON CONFLICT DO NOTHING RETURNING ${COLUMNS}`);
  return rows[0] ? toRequest(rows[0]) : null;
}
