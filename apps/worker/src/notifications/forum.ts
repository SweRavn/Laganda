// SPDX-License-Identifier: AGPL-3.0-only
// Who is told of something in a forum (P3.42 parts B, C1 and C2, ADR 0104): its
// moderators, the operators what is for them, somebody who is asked or let in,
// and those in an invited club who can start a forum themselves. A notice says
// that there is something to read, never which forum it is or who.
// - The Laganda forum: the operators with `forum`.
// - Another: its own moderators, and the operators where the row says so
//   (app.route_forum_report, app.route_forum_decision, app.raise_forum_waiting).
// - Never the one it is about, and an objection not to the one who decided.
import { type OutboxEvent, sql, type Tx } from "@laganda/db";
import { DOMAIN_EVENTS, type NotificationType } from "@laganda/shared";

import type { Notice } from "./fanout.ts";

const notices = (
  to: readonly string[],
  type: NotificationType,
  [subjectType, subjectId]: readonly [string, string],
  dedupeKey: string,
): Notice[] =>
  to.map((recipientPersonId) => ({
    recipientPersonId,
    clubId: null,
    type,
    subjectType,
    subjectId,
    about: [],
    params: {},
    dedupeKey,
  }));

async function operators(tx: Tx, id: string, notTo: readonly string[], key = id) {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT o.person_id FROM public.platform_operators o
    JOIN public.platform_operator_capabilities k ON k.person_id = o.person_id
    WHERE o.valid_to IS NULL AND k.valid_to IS NULL AND k.capability = 'forum'`);
  const to = rows.map((r) => r.person_id).filter((p) => !notTo.includes(p));
  return notices(to, "ops.forum.waiting", ["ops_forum", id], `ops.forum.waiting:${key}`);
}

async function moderatorsOf(tx: Tx, forumId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ people: string[] }>(
    sql`SELECT to_jsonb(app.moderators_of_forum(${forumId}::uuid)) AS people`,
  );
  return rows[0]!.people;
}

/** Of these, the adults whose name may be seen: nobody else is told of a forum. */
async function told(tx: Tx, people: readonly string[]): Promise<string[]> {
  const { rows } = await tx.execute<{ people: string[] }>(
    sql`SELECT to_jsonb(app.forum_told(${`{${people.join(",")}}`}::uuid[])) AS people`,
  );
  return rows[0]!.people;
}

interface Waiting extends Record<string, unknown> {
  forum_id: string | null;
  subject: boolean;
  child: boolean;
  to_operators: boolean;
  by_operator: boolean;
  not_to: (string | null)[];
}

/** A report, or an objection. */
async function waiting(tx: Tx, id: string, kind: "report" | "objection"): Promise<Notice[]> {
  const { rows } = await tx.execute<Waiting>(
    kind === "report"
      ? sql`SELECT r.forum_id, f.kind = 'subject' AS subject, r.ground = 'child' AS child,
          r.to_operators, false AS by_operator, to_jsonb(ARRAY[r.about_person_id]) AS not_to
        FROM public.forum_reports r JOIN public.forums f ON f.id = r.forum_id
        WHERE r.id = ${id}::uuid AND r.closed_at IS NULL`
      : sql`SELECT d.forum_id, coalesce(f.kind = 'subject', false) AS subject, false AS child,
          d.to_operators, d.by_operator, to_jsonb(ARRAY[d.person_id, d.made_by_person_id]) AS not_to
        FROM public.forum_decisions d LEFT JOIN public.forums f ON f.id = d.forum_id
        WHERE d.id = ${id}::uuid`,
  );
  const row = rows[0];
  if (!row) return [];
  const notTo = row.not_to.filter((p) => p !== null);
  const all = row.to_operators ? await operators(tx, id, notTo) : [];
  if (!row.subject || !row.forum_id || row.by_operator) return all;
  const own = (await moderatorsOf(tx, row.forum_id)).filter((p) => !notTo.includes(p));
  const type = row.child ? "forum.child_report" : "forum.waiting";
  return [...all, ...notices(own, type, ["forum_moderation", row.forum_id], `forum.waiting:${id}`)];
}

/** One left is asked to name another; with none, the operators find somebody. */
async function moderatorLeft(tx: Tx, forumId: string, key: string): Promise<Notice[]> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.forums WHERE id = ${forumId}::uuid
      AND opened_at IS NOT NULL AND closed_at IS NULL`);
  if (rows.length === 0) return [];
  const left = await moderatorsOf(tx, forumId);
  if (left.length === 0) return operators(tx, forumId, [], key);
  if (left.length > 1) return [];
  return notices(left, "forum.moderator.needed", ["forum_moderation", forumId], key);
}

/** The person who is asked to moderate, or who was let in. */
async function oneself(
  tx: Tx,
  id: string,
  type: "forum.moderator.asked" | "forum.let_in",
): Promise<Notice[]> {
  const table = type === "forum.let_in" ? sql`public.forum_members` : sql`public.forum_namings`;
  const { rows } = await tx.execute<{ forum_id: string; person_id: string }>(
    sql`SELECT forum_id, person_id FROM ${table} WHERE id = ${id}::uuid`,
  );
  const row = rows[0];
  if (!row) return [];
  return notices(await told(tx, [row.person_id]), type, ["forum", row.forum_id], `${type}:${id}`);
}

/** Those in the club who hold `club.forums.start`, by a role in it or in one of its groups. */
async function invited(tx: Tx, invitationId: string): Promise<Notice[]> {
  const { rows } = await tx.execute<{ forum_id: string; club_id: string }>(sql`
    SELECT forum_id, invited_club_id AS club_id FROM public.forum_invitations
    WHERE id = ${invitationId}::uuid AND declined_at IS NULL`);
  const row = rows[0];
  if (!row) return [];
  await tx.execute(sql`SELECT set_config('app.club_id', ${row.club_id}, true)`);
  const { rows: holders } = await tx.execute<{ person_id: string }>(sql`
    WITH holding AS (SELECT rp.role_id FROM public.role_permissions rp
      WHERE rp.club_id = ${row.club_id}::uuid AND rp.permission = 'club.forums.start')
    SELECT r.person_id FROM public.club_role_assignments r
      WHERE r.club_id = ${row.club_id}::uuid AND r.valid_to IS NULL
        AND r.role_id IN (SELECT role_id FROM holding)
    UNION
    SELECT gm.person_id FROM public.group_memberships gm
      JOIN public.groups g ON g.club_id = gm.club_id AND g.id = gm.group_id AND g.kind <> 'occasion'
      WHERE gm.club_id = ${row.club_id}::uuid AND gm.valid_to IS NULL
        AND gm.role_id IN (SELECT role_id FROM holding)`);
  const to = await told(
    tx,
    holders.map((h) => h.person_id),
  );
  return notices(to, "forum.invited", ["forum", row.forum_id], `forum.invited:${invitationId}`);
}

export async function forumNotices(tx: Tx, event: OutboxEvent): Promise<Notice[]> {
  const { payload, idempotencyKey } = event;
  switch (event.type) {
    case "forum.report.written":
      return waiting(tx, DOMAIN_EVENTS[event.type].parse(payload).reportId, "report");
    case "forum.decision.objected":
      return waiting(tx, DOMAIN_EVENTS[event.type].parse(payload).decisionId, "objection");
    case "forum.waiting.raised":
      return operators(tx, DOMAIN_EVENTS[event.type].parse(payload).forumId, [], idempotencyKey);
    case "forum.moderator.left":
      return moderatorLeft(tx, DOMAIN_EVENTS[event.type].parse(payload).forumId, idempotencyKey);
    case "forum.moderator.asked":
      return oneself(tx, DOMAIN_EVENTS[event.type].parse(payload).namingId, event.type);
    case "forum.member.let_in":
      return oneself(tx, DOMAIN_EVENTS[event.type].parse(payload).memberId, "forum.let_in");
    case "forum.club.invited":
      return invited(tx, DOMAIN_EVENTS[event.type].parse(payload).invitationId);
    case "forum.chat.written": {
      // Those who have asked to be told and have not been since they last
      // read: app.tell_forum_chat marks them in this transaction.
      const { postId } = DOMAIN_EVENTS[event.type].parse(payload);
      const { rows } = await tx.execute<{ person_id: string; forum_id: string }>(
        sql`SELECT person_id, forum_id FROM app.tell_forum_chat(${postId}::uuid)`,
      );
      return rows.flatMap((r) =>
        notices([r.person_id], "forum.chat.written", ["forum_chat", r.forum_id], idempotencyKey),
      );
    }
    case "forum.request.written": {
      const { requestId } = DOMAIN_EVENTS[event.type].parse(payload);
      const { rows } = await tx.execute<{ forum_id: string }>(sql`
        SELECT forum_id FROM public.forum_requests
        WHERE id = ${requestId}::uuid AND refused_at IS NULL`);
      const forumId = rows[0]?.forum_id;
      if (!forumId) return [];
      const to = await moderatorsOf(tx, forumId);
      return notices(
        to,
        "forum.waiting",
        ["forum_moderation", forumId],
        `forum.waiting:${requestId}`,
      );
    }
    default:
      return [];
  }
}
