// SPDX-License-Identifier: AGPL-3.0-only
// Moving a match between clubs (P3.42 part D; docs/dpia-moving-matches.md):
// - match_moves:due: requests whose time is over end, and the teams that have
//   not answered are reminded once, half way.
// - match_moves:daily: the leader's words and the names given by a link go 90
//   days after the match, and the request itself after 12 months.
// - The outbox handler queues `match_moves:apply` for the API process (ADR
//   0033), which moves the match in the other teams' calendars.
// The clubs with something to do are found from the indexes; then one club at
// a time. IDs only in logs.

import { type Database, outbox, type OutboxHandler, sql, type Tx } from "@laganda/db";
import { DOMAIN_EVENTS, MATCH_MOVE_LIMITS } from "@laganda/shared";
import type { Task } from "graphile-worker";

const APPLY = "match_moves:apply";
const DUE = "match_moves:due";
const DAILY = "match_moves:daily";

export function matchMovesHandler(): OutboxHandler {
  return {
    name: "match-moves",
    types: ["match_move.agreed"],
    async handle(event, tx) {
      const payload = DOMAIN_EVENTS["match_move.agreed"].parse(event.payload);
      await tx.execute(sql`
        SELECT graphile_worker.add_job(${APPLY}, ${JSON.stringify(payload)}::json,
          job_key := ${`${APPLY}:${payload.moveId}`}, max_attempts := 10)`);
    },
  };
}

/** The clubs whose requests match, in one read across the clubs. */
async function clubsWith(db: Database, job: string, where: ReturnType<typeof sql>) {
  const { rows } = await db.withSystem(job, {}, (tx) =>
    tx.execute<{ club_id: string }>(
      sql`SELECT DISTINCT m.club_id FROM public.match_moves m WHERE ${where}`,
    ),
  );
  return rows.map((r) => r.club_id);
}

async function endAndRemind(tx: Tx, clubId: string) {
  const { rows: ended } = await tx.execute<{ id: string; chosen: boolean }>(sql`
    UPDATE public.match_moves m SET state = 'expired', closed_at = now(), remind_at = NULL
    WHERE m.club_id = ${clubId} AND m.state IN ('open', 'applying') AND m.expires_at <= now()
    RETURNING m.id, m.chosen_time_id IS NOT NULL AS chosen`);
  // One that was agreed on and never moved: the match has begun, and they all know.
  for (const { id: moveId } of ended.filter((m) => !m.chosen)) {
    await tx.execute(sql`SELECT app.tell_match_move_teams(${moveId}, 'expired')`);
    await outbox.publish(
      tx,
      "match_move.closed",
      { clubId, moveId, how: "expired", byPersonId: null },
      { idempotencyKey: `match_move.closed:${moveId}` },
    );
  }
  const { rows: waiting } = await tx.execute<{
    ask_id: string | null;
    other_club_id: string;
    other_group_id: string;
  }>(sql`
    WITH due AS (
      UPDATE public.match_moves m SET remind_at = NULL
      WHERE m.club_id = ${clubId} AND m.state = 'open' AND m.remind_at <= now()
      RETURNING m.id)
    SELECT t.id AS ask_id, t.other_club_id, t.other_group_id
    FROM due JOIN public.match_move_teams t ON t.club_id = ${clubId} AND t.move_id = due.id
    WHERE t.other_group_id IS NOT NULL AND t.removed_at IS NULL AND t.answered_at IS NULL`);
  await outbox.publishMany(
    tx,
    "match_move.reminder",
    waiting.map((t) => ({
      clubId: t.other_club_id,
      groupId: t.other_group_id,
      askId: t.ask_id!,
    })),
  );
  return { ended: ended.length, reminded: waiting.length };
}

export async function matchMovesDue(db: Database) {
  const done = { ended: 0, reminded: 0 };
  const due = sql`m.state IN ('open', 'applying') AND least(m.expires_at, m.remind_at) <= now()`;
  for (const clubId of await clubsWith(db, DUE, due)) {
    const club = await db.withSystem(DUE, { clubId }, (tx) => endAndRemind(tx, clubId));
    done.ended += club.ended;
    done.reminded += club.reminded;
  }
  return done;
}

export async function matchMovesDaily(db: Database) {
  const done = { cleared: 0, deleted: 0 };
  const clear = sql`m.cleared_at IS NULL
    AND m.match_ends_at < now() - make_interval(days => ${MATCH_MOVE_LIMITS.wordsDays})`;
  const old = sql`m.match_ends_at < now() - make_interval(months => ${MATCH_MOVE_LIMITS.keepMonths})`;
  const clubs = new Set([
    ...(await clubsWith(db, DAILY, old)),
    ...(await clubsWith(db, DAILY, clear)),
  ]);
  for (const clubId of clubs) {
    await db.withSystem(DAILY, { clubId }, async (tx) => {
      const deleted = await tx.execute(
        sql`DELETE FROM public.match_moves m WHERE m.club_id = ${clubId} AND ${old}`,
      );
      done.deleted += deleted.rowCount ?? 0;
      const { rows } = await tx.execute<{ id: string }>(sql`
        UPDATE public.match_moves m SET cleared_at = now(), words_sealed = NULL
        WHERE m.club_id = ${clubId} AND ${clear} RETURNING m.id`);
      done.cleared += rows.length;
      if (rows.length === 0) return;
      await tx.execute(sql`
        UPDATE public.match_move_teams t SET answered_name_sealed = NULL, answered_role_sealed = NULL
        WHERE t.club_id = ${clubId} AND t.answered_name_sealed IS NOT NULL
          AND t.move_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(
            rows.map((r) => r.id),
          )}::jsonb)::uuid)`);
    });
  }
  return done;
}

export function matchMovesDueTask(db: Database): Task {
  return async (_payload, helpers) => {
    const done = await matchMovesDue(db);
    helpers.logger.info("requests to move matches", { ...done });
  };
}

export function matchMovesDailyTask(db: Database): Task {
  return async (_payload, helpers) => {
    const done = await matchMovesDaily(db);
    helpers.logger.info("requests to move matches past their time", { ...done });
  };
}
