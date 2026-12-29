// SPDX-License-Identifier: AGPL-3.0-only
// Sharing workouts with a team's leaders (P3.25 part D, ADR 0082):
// - training:new_leaders (enqueued when a membership or a role changes, once
//   per club and a moment later): publishes `workout_share.new_leader` for
//   everyone who shares with a team that somebody new leads.
// - training:clean_up_sharing (daily): tips 12 months after their last day,
//   reports of comments 12 months after they were closed, and new leaders in
//   every club, for what no event told.
import { type Database, outbox, type OutboxHandler, sql } from "@laganda/db";
import { z } from "@laganda/shared";
import type { Task } from "graphile-worker";

const NEW_LEADERS = "training:new_leaders";
const CLEAN_UP = "training:clean_up_sharing";
/** Many changes at once (an import) are one look. */
const WAIT_SECONDS = 20;

/** People to tell; each new leader is told of once, by app.new_workout_leaders(). */
export const publishNewLeaders = (db: Database, clubId: string | null): Promise<number> =>
  db.withSystem(clubId ? NEW_LEADERS : CLEAN_UP, {}, async (tx) => {
    const { rows } = await tx.execute<{ share_id: string; club_id: string }>(
      sql`SELECT share_id, club_id FROM app.new_workout_leaders(${clubId}::uuid)`,
    );
    for (const { share_id: shareId, club_id } of rows) {
      await outbox.publish(tx, "workout_share.new_leader", { clubId: club_id, shareId });
    }
    return rows.length;
  });

export const cleanUpWorkoutSharing = (db: Database): Promise<number> =>
  db.withSystem(CLEAN_UP, {}, async (tx) => {
    const { rows } = await tx.execute<{ n: number }>(
      sql`SELECT app.clean_up_workout_sharing() AS n`,
    );
    return rows[0]!.n;
  });

const ClubPayload = z.object({ clubId: z.uuid() });

export function newWorkoutLeadersTask(db: Database): Task {
  return async (payload, helpers) => {
    const { clubId } = ClubPayload.parse(payload);
    const told = await publishNewLeaders(db, clubId);
    if (told > 0) helpers.logger.info("new leaders of shared workouts", { clubId, told });
  };
}

export function cleanUpWorkoutSharingTask(db: Database): Task {
  return async (_payload, helpers) => {
    const deleted = await cleanUpWorkoutSharing(db);
    const told = await publishNewLeaders(db, null);
    if (deleted > 0 || told > 0) {
      helpers.logger.info("workout sharing cleaned up", { deleted, told });
    }
  };
}

/** Whoever leads a team may have changed: with a membership, a role, or what a role may do. */
export function workoutSharingHandler(): OutboxHandler {
  return {
    name: "workout-sharing",
    types: ["membership.changed", "role.changed", "role.updated"],
    async handle(event, tx) {
      const { clubId } = ClubPayload.parse(event.payload);
      await tx.execute(sql`
        SELECT graphile_worker.add_job(${NEW_LEADERS}, ${JSON.stringify({ clubId })}::json,
          run_at := now() + make_interval(secs => ${WAIT_SECONDS}),
          job_key := ${`${NEW_LEADERS}:${clubId}`}, max_attempts := 10)`);
    },
  };
}
