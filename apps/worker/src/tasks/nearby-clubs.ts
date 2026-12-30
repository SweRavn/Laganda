// SPDX-License-Identifier: AGPL-3.0-only
// `clubs:nearby` (daily, P3.42 part A, ADR 0104): what the search for clubs
// nearby reads about each club, its activities and its place, is worked out
// again and written where it differs. What the club itself changes (the
// switch, its place, its name) follows at once by a trigger; a new group or
// where the activities are, by this job, so that creating one costs nothing.
// One transaction per club: a club that fails does not stop the others.
import { type Database, sql } from "@laganda/db";
import type { Task } from "graphile-worker";

const JOB = "clubs:nearby";

export function nearbyClubsTask(db: Database): Task {
  return async (_payload, helpers) => {
    const { rows: clubs } = await db.withSystem(JOB, {}, (tx) =>
      tx.execute<{ id: string }>(sql`SELECT id FROM public.clubs`),
    );
    let written = 0;
    const failed: unknown[] = [];
    for (const { id: clubId } of clubs) {
      try {
        written += await db.withSystem(JOB, { clubId }, async (tx) => {
          const { rows } = await tx.execute<{ n: number }>(
            sql`SELECT app.refresh_nearby_club(${clubId}::uuid) AS n`,
          );
          return rows[0]?.n ?? 0;
        });
      } catch (error) {
        helpers.logger.error("clubs nearby: a club failed", { clubId });
        failed.push(error);
      }
    }
    if (written > 0) helpers.logger.info("clubs nearby refreshed", { written });
    if (failed.length > 0) throw new AggregateError(failed, "clubs nearby: some clubs failed");
  };
}
