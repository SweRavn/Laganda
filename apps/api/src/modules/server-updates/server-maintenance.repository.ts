// SPDX-License-Identifier: AGPL-3.0-only
// The tables between the console and the host (migrations 0196 and 0238), for
// what is not a new version.

import { sql, type Tx } from "@laganda/db";
import {
  HostSystemSchema,
  type MaintenanceAction,
  type MaintenanceRequest,
  type ServerMaintenance,
} from "@laganda/shared";

import { type AsText, hostIsSilent, time } from "./server-updates.repository.ts";

const iso = (value: string | null) => time(value)?.toISOString() ?? null;

export interface HostMachine {
  reportedAt: string;
  silent: boolean;
  turnedOn: boolean;
  hold: ServerMaintenance["hold"];
  weekly: ServerMaintenance["weekly"]["state"];
  weeklyNextAt: string | null;
  busy: ServerMaintenance["host"]["busy"];
  system: ServerMaintenance["system"];
}

export async function hostMachine(tx: Tx, silentMinutes: number): Promise<HostMachine | null> {
  const { rows } = await tx.execute<Omit<HostMachine, "system"> & { system: unknown }>(sql`
    SELECT reported_at AS "reportedAt", ${hostIsSilent(silentMinutes)} AS silent,
      turned_on AS "turnedOn", hold, weekly, weekly_next_at AS "weeklyNextAt", busy, system
    FROM ops.host_machine`);
  const row = rows[0];
  if (!row) return null;
  return {
    ...row,
    reportedAt: new Date(row.reportedAt).toISOString(),
    weeklyNextAt: iso(row.weeklyNextAt),
    // Written by the host's script, which may be older or newer than this API.
    system: HostSystemSchema.safeParse(row.system).data ?? null,
  };
}

const COLUMNS = sql`id, action, version, state, step, refusal, created_at AS "createdAt",
  updated_at AS "updatedAt", finished_at AS "finishedAt"`;
type RequestRow = AsText<MaintenanceRequest>;
const toRequest = (row: RequestRow): MaintenanceRequest => ({
  ...row,
  createdAt: new Date(row.createdAt).toISOString(),
  updatedAt: new Date(row.updatedAt).toISOString(),
  finishedAt: iso(row.finishedAt),
});

/** The open one, whatever it is for; else the latest that is not for a version. */
export async function currentRequest(tx: Tx): Promise<MaintenanceRequest | null> {
  const { rows } = await tx.execute<RequestRow>(sql`
    SELECT ${COLUMNS} FROM ops.requests WHERE finished_at IS NULL OR action <> 'deploy'
    ORDER BY finished_at IS NOT NULL, created_at DESC LIMIT 1`);
  return rows[0] ? toRequest(rows[0]) : null;
}

/** Null when one is open already, also one that was written at the same moment. */
export async function insertWork(
  tx: Tx,
  action: MaintenanceAction,
): Promise<MaintenanceRequest | null> {
  const { rows } = await tx.execute<RequestRow>(sql`
    INSERT INTO ops.requests (action) VALUES (${action})
    ON CONFLICT DO NOTHING RETURNING ${COLUMNS}`);
  return rows[0] ? toRequest(rows[0]) : null;
}

export async function lastRuns(tx: Tx, limit: number): Promise<ServerMaintenance["runs"]> {
  const { rows } = await tx.execute<AsText<ServerMaintenance["runs"][number]>>(sql`
    SELECT kind AS action, version, result, finished_at AS "finishedAt", detail
    FROM ops.server_updates WHERE server = 'this' ORDER BY finished_at DESC LIMIT ${limit}`);
  return rows.map((row) => ({ ...row, finishedAt: new Date(row.finishedAt).toISOString() }));
}
