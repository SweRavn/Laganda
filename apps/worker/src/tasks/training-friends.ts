// SPDX-License-Identifier: AGPL-3.0-only
// Friends in "Min träning" (P3.25 part E, ADR 0082). training:clean_up_friends
// (daily): questions after 14 days, codes after 24 hours, refusals when they no
// longer count, friendships that the ages have ended or that have rested for
// 30 days, and reports of comments 12 months after they were closed. With them
// what friends give each other (P3.38 part C): the texts after 30 days, what
// was taken back after one, and the reports as those of the comments.
import { type Database, sql } from "@laganda/db";
import type { Task } from "graphile-worker";

const CLEAN_UP = "training:clean_up_friends";

export const cleanUpTrainingFriends = (db: Database): Promise<number> =>
  db.withSystem(CLEAN_UP, {}, async (tx) => {
    const { rows } = await tx.execute<{ n: number }>(
      sql`SELECT app.clean_up_training_friends() AS n`,
    );
    return rows[0]!.n;
  });

export function cleanUpTrainingFriendsTask(db: Database): Task {
  return async (_payload, helpers) => {
    const deleted = await cleanUpTrainingFriends(db);
    if (deleted > 0) helpers.logger.info("training friends cleaned up", { deleted });
  };
}
