// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes that leaders give (P3.38 part B, ADR 0100), daily:
// one to a team goes after 12 months; one for one person after 30 days without
// an answer, on the writer's last day, and when either has left the group.
// Whoever has added one keeps their copy. Reports 12 months after they closed.
import { type Database, sql } from "@laganda/db";
import type { Task } from "graphile-worker";

const CLEAN_UP = "training:clean_up_given";

export interface GivenProgrammesCleanup {
  programmes: number;
  reports: number;
}

export const cleanUpGivenProgrammes = (db: Database): Promise<GivenProgrammesCleanup> =>
  db.withSystem(CLEAN_UP, {}, async (tx) => {
    const { rows } = await tx.execute<{ programmes: number; reports: number }>(
      sql`SELECT programmes, reports FROM app.clean_up_given_programmes()`,
    );
    return rows[0]!;
  });

export function cleanUpGivenProgrammesTask(db: Database): Task {
  return async (_payload, helpers) => {
    const { programmes, reports } = await cleanUpGivenProgrammes(db);
    if (programmes > 0 || reports > 0) {
      helpers.logger.info("given programmes cleaned up", { programmes, reports });
    }
  };
}
