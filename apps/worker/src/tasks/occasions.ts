// SPDX-License-Identifier: AGPL-3.0-only
// occasions:daily (P3.39 part C, ADR 0101 decisions 11 and 13), every night:
// a group for one occasion is archived 14 days after its last day in the
// club's time zone (its memberships and its leaders' ownerships end, the chat
// can be read and not written in), and questions to a group's leaders that
// nobody has answered in 30 days are removed. Works from the current state,
// so it catches up after downtime.

import { archiveOccasion, audit, type Database, sql } from "@laganda/db";
import { OCCASION_ARCHIVE_DAYS, OCCASION_REQUEST_DAYS } from "@laganda/shared";
import type { Task } from "graphile-worker";

const JOB = "occasions:daily";

export async function runOccasions(db: Database): Promise<{ archived: number; removed: number }> {
  const { rows: clubs } = await db.withSystem(JOB, {}, (tx) =>
    tx.execute<{ id: string }>(sql`SELECT id FROM public.clubs`),
  );
  const result = { archived: 0, removed: 0 };
  for (const { id: clubId } of clubs) {
    const due = await db.withSystem(JOB, { clubId }, async (tx) => {
      const { rows } = await tx.execute<{ groups: string[]; removed: string[] }>(sql`
        WITH gone AS (
          DELETE FROM public.group_occasion_groups
          WHERE club_id = ${clubId} AND status = 'asked'
            AND asked_at <= now() - make_interval(days => ${OCCASION_REQUEST_DAYS})
          RETURNING id)
        SELECT ARRAY(SELECT id FROM gone) AS removed,
          ARRAY(SELECT g.id FROM public.groups g JOIN public.clubs c ON c.id = g.club_id
            WHERE g.club_id = ${clubId} AND g.kind = 'occasion' AND g.archived_at IS NULL
              AND g.last_day + ${OCCASION_ARCHIVE_DAYS}::int <= (now() AT TIME ZONE c.time_zone)::date
            ORDER BY g.last_day, g.id) AS groups`);
      const { groups, removed } = rows[0]!;
      if (removed.length > 0) {
        await audit.recordMany(
          tx,
          removed.map((id) => ({
            action: "group.occasion.withdrawn" as const,
            resourceType: "group_occasion_group",
            resourceId: id,
          })),
        );
      }
      result.removed += removed.length;
      return groups;
    });
    // One transaction each: one that fails does not hold up the others.
    for (const groupId of due) {
      const done = await db.withSystem(JOB, { clubId }, (tx) =>
        archiveOccasion(tx, { clubId, groupId }),
      );
      if (done) result.archived += 1;
    }
  }
  return result;
}

export function occasionsTask(db: Database): Task {
  return async (_payload, helpers) => {
    helpers.logger.info("occasions", { ...(await runOccasions(db)) });
  };
}
