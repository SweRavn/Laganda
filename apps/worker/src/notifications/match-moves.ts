// SPDX-License-Identifier: AGPL-3.0-only
// Who is told of a request to move a match between clubs (P3.42 part D; M1 and
// M7 of docs/dpia-moving-matches.md): those who plan the team's activities, and
// nobody who plays or their guardians. A notice says that there is something
// to look at: never the reason, the words, a name or the other club.

import { type OutboxEvent, sql, type Tx } from "@laganda/db";
import { DOMAIN_EVENTS, type DomainEventType, type NotificationType } from "@laganda/shared";

import type { Notice } from "./fanout.ts";
import { groupPlanners, useClub } from "./recipients.ts";

export const MATCH_MOVE_EVENTS = [
  "match_move.asked",
  "match_move.reminder",
  "match_move.ended",
  "match_move.decided",
  "match_move.answered",
  "match_move.closed",
] as const satisfies readonly DomainEventType[];

/** The asked team, in its own club. Null: archived, or the question is over. */
async function askedTeam(
  tx: Tx,
  { groupId, askId }: { groupId: string; askId: string },
  waiting: boolean,
): Promise<string | null> {
  const { rows } = await tx.execute<{ name: string }>(sql`
    SELECT g.name FROM public.groups g
    WHERE g.id = ${groupId} AND g.archived_at IS NULL
      ${
        waiting
          ? sql`AND EXISTS (SELECT 1 FROM public.match_move_teams t
              JOIN public.match_moves m ON m.club_id = t.club_id AND m.id = t.move_id
              WHERE t.id = ${askId} AND t.removed_at IS NULL AND t.answered_at IS NULL
                AND m.state = 'open' AND m.expires_at > now())`
          : sql``
      }`);
  return rows[0]?.name ?? null;
}

export async function matchMoveNotices(tx: Tx, event: OutboxEvent): Promise<Notice[]> {
  const type = event.type as (typeof MATCH_MOVE_EVENTS)[number];
  if (type === "match_move.answered" || type === "match_move.closed") {
    return toAskers(tx, event, type);
  }
  const p = DOMAIN_EVENTS[type].parse(event.payload);
  const kind = "how" in p && typeof p.how === "string" ? p.how : null;
  await useClub(tx, p.clubId);
  const waiting = type === "match_move.asked" || type === "match_move.reminder";
  const group = await askedTeam(tx, p, waiting);
  if (group === null) return [];
  return (await groupPlanners(tx, p.clubId, p.groupId)).map((recipientPersonId) => ({
    ...{ recipientPersonId, clubId: p.clubId, type, about: [] },
    subjectType: "match_move_ask",
    subjectId: p.askId,
    params: { group, groupId: p.groupId, ...(kind ? { kind } : {}) },
    dedupeKey: `${type}:${p.askId}${kind ? `:${kind}` : ""}`,
  }));
}

async function toAskers(
  tx: Tx,
  event: OutboxEvent,
  type: "match_move.answered" | "match_move.closed",
): Promise<Notice[]> {
  const p = DOMAIN_EVENTS[type].parse(event.payload);
  await useClub(tx, p.clubId);
  const { rows } = await tx.execute<{ activity_id: string; group_id: string; name: string }>(sql`
    SELECT m.activity_id, g.id AS group_id, g.name FROM public.match_moves m
    JOIN public.activity_groups ag ON ag.club_id = m.club_id AND ag.activity_id = m.activity_id
      AND ag.reach <> 'chosen'
    JOIN public.groups g ON g.club_id = ag.club_id AND g.id = ag.group_id AND g.archived_at IS NULL
    WHERE m.club_id = ${p.clubId} AND m.id = ${p.moveId}
      ${type === "match_move.answered" ? sql`AND m.state = 'open'` : sql``}
    ORDER BY g.name, g.id`);
  const told = new Map<string, Notice>();
  const [kind, by] = "how" in p ? [p.how, p.byPersonId] : [null, null];
  const noticeType: NotificationType = kind ? "match_move.ended" : "match_move.answered";
  for (const group of rows) {
    for (const person of await groupPlanners(tx, p.clubId, group.group_id)) {
      if (person === by || told.has(person)) continue;
      told.set(person, {
        ...{ recipientPersonId: person, clubId: p.clubId, type: noticeType, about: [] },
        subjectType: "activity_move",
        subjectId: group.activity_id,
        params: { group: group.name, ...(kind ? { kind } : {}) },
        // Each answer is news; that it is over is told once.
        dedupeKey: `${type}:${p.moveId}:${kind ?? event.idempotencyKey}`,
      });
    }
  }
  return [...told.values()];
}
