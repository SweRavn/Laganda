// SPDX-License-Identifier: AGPL-3.0-only
// Forums on other subjects (P3.42 part C1, migration 0227). What changes who
// is in a forum is done by the functions of the migration, which decide for
// themselves whether the caller may and answer in a word. Names come only from
// app.forum_people and app.forum_about; no function here answers with the ID of
// a person but forumModeratorsToAsk, for the club's own list of people.
import { sql, type Tx } from "@laganda/db";
import type {
  ChangeForumInput,
  ClubForumInvitationPage,
  ForumClubsToInvite,
  ForumDecision,
  ForumGround,
  ForumInvitedClubPage,
  ForumModeration,
  ForumSummary,
  OpsSubjectForumPage,
  SubjectForum,
} from "@laganda/shared";

import type { ForumAuthorRow } from "../authorization/index.ts";
import { DECISION, iso, whereItIs } from "./forum.repository.ts";

type Page = { cursor?: string | undefined; limit: number };
/** The first row's only value. */
async function one<T>(tx: Tx, query: ReturnType<typeof sql>): Promise<T> {
  const { rows } = await tx.execute<{ v: T }>(query);
  return rows[0]!.v;
}
/** What a function answered, and the ID of what it made. */
export interface Outcome {
  result: string;
  id: string | null;
}
async function outcome(tx: Tx, query: ReturnType<typeof sql>): Promise<Outcome> {
  const { rows } = await tx.execute<Outcome & Record<string, unknown>>(query);
  return rows[0]!;
}

// --- Finding and reading -----------------------------------------------------------------------

type Club = { id: string; name: string };
/** The clubs the caller can start from; null: there are no such forums for them. */
export const home = (tx: Tx): Promise<Club[] | null> => one(tx, sql`SELECT app.forums_home() AS v`);

export async function find(
  tx: Tx,
  query: { q: string | undefined; alike: boolean } & Page,
): Promise<ForumSummary[]> {
  const { rows } = await tx.execute<{ forum: ForumSummary }>(sql`
    SELECT forum FROM app.find_forums(${query.q ?? null}, ${query.alike},
      ${query.cursor ?? null}::uuid, ${query.limit})`);
  return rows.map((r) => r.forum);
}

export type AboutRow = Omit<
  SubjectForum,
  "moderators" | "shutOut" | "rulesVersion" | "rulesAccepted"
> & { moderators: ForumAuthorRow[] };
export async function about(
  tx: Tx,
  me: string,
  forumId: string,
): Promise<{ forum: AboutRow | null; accepted: number; shutOut: ForumDecision | null }> {
  const { rows } = await tx.execute<{
    forum: AboutRow | null;
    accepted: number;
    shutOut: ForumDecision | null;
  }>(sql`
    SELECT app.forum_about(${forumId}::uuid) AS forum,
      (SELECT coalesce(max(a.version), 0) FROM public.forum_rule_acceptances a
        WHERE a.person_id = ${me}::uuid) AS accepted,
      (SELECT to_jsonb(s) FROM (SELECT ${DECISION}, app.forum_decision_name(d.id) AS "forumName"
        FROM public.forum_decisions d
        WHERE d.person_id = ${me}::uuid AND d.kind = 'shut_out' AND d.ended_at IS NULL
          AND (d.until IS NULL OR d.until > now())
          AND (d.forum_id = ${forumId}::uuid OR d.forum_id IS NULL)
        ORDER BY d.id DESC LIMIT 1) s) AS "shutOut"`);
  const { shutOut, ...row } = rows[0]!;
  return { ...row, shutOut: shutOut && whereItIs(shutOut) };
}

// --- Starting and looking after --------------------------------------------------------------------

export const start = (
  tx: Tx,
  id: string,
  clubId: string,
  forum: Record<string, string | null>,
): Promise<string> =>
  one(
    tx,
    sql`SELECT app.start_forum(${id}::uuid, ${clubId}::uuid, ${JSON.stringify(forum)}::jsonb) AS v`,
  );

export interface ForumState {
  entry: string;
  opened: boolean;
  closed: boolean;
  closedByOperator: boolean;
  /** Somebody has written in it. */
  written: boolean;
  /** Its members have a chat (part C2). */
  chat: boolean;
}
/** The caller's own forum, for the change that follows. */
export async function state(tx: Tx, forumId: string): Promise<ForumState | null> {
  const { rows } = await tx.execute<ForumState & Record<string, unknown>>(sql`
    SELECT f.entry, f.opened_at IS NOT NULL AS opened, f.closed_at IS NOT NULL AS closed,
      f.closed_by_operator AS "closedByOperator", f.chat_on AS chat,
      app.forum_written(f.id) AS written
    FROM public.forums f WHERE f.id = ${forumId}::uuid AND f.kind = 'subject'`);
  return rows[0] ?? null;
}
export async function change(tx: Tx, forumId: string, input: ChangeForumInput): Promise<boolean> {
  const set = Object.entries(input).filter(([, value]) => value !== undefined);
  if (set.length === 0) return false;
  const { rows } = await tx.execute(sql`
    UPDATE public.forums SET ${sql.join(
      set.map(([column, value]) => sql`${sql.identifier(column)} = ${value}`),
      sql`, `,
    )} WHERE id = ${forumId}::uuid RETURNING id`);
  return rows.length > 0;
}
export async function close(tx: Tx, forumId: string, reason: string | null): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE public.forums SET closed_at = coalesce(closed_at, now()),
      closed_by_operator = ${reason !== null}, closed_reason = ${reason}
    WHERE id = ${forumId}::uuid AND kind = 'subject'
      AND ${reason === null ? sql`closed_at IS NULL` : sql`NOT closed_by_operator`} RETURNING id`);
  return rows.length > 0;
}
export async function open(tx: Tx, forumId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE public.forums SET closed_at = NULL, closed_by_operator = false, closed_reason = NULL
    WHERE id = ${forumId}::uuid AND kind = 'subject' AND closed_at IS NOT NULL RETURNING id`);
  return rows.length > 0;
}
/** How many that are not closed the caller moderates. */
export const moderatedNow = (tx: Tx): Promise<number> =>
  one(tx, sql`SELECT app.forums_i_moderate() AS v`);
/** False: others have written there. */
export async function remove(tx: Tx, forumId: string): Promise<boolean> {
  const { rows } = await tx.execute(
    sql`DELETE FROM public.forums WHERE id = ${forumId}::uuid AND kind = 'subject' RETURNING id`,
  );
  return rows.length > 0;
}

export async function forumModeratorsToAsk(
  tx: Tx,
  clubId: string,
  q: string | null,
  limit: number,
): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(
    sql`SELECT a AS id FROM app.forum_moderators_to_ask(${clubId}::uuid, ${q}, NULL, ${limit}) a`,
  );
  return rows.map((r) => r.id);
}
export const nameModerator = (
  tx: Tx,
  forumId: string,
  who: { clubId: string; personId: string } | { memberId: string },
): Promise<Outcome> => {
  const club = "clubId" in who ? who : null;
  const memberId = "memberId" in who ? who.memberId : null;
  return outcome(
    tx,
    sql`SELECT result, id FROM app.name_forum_moderator(${forumId}::uuid,
      ${club?.clubId ?? null}::uuid, ${club?.personId ?? null}::uuid, ${memberId}::uuid)`,
  );
};
export const withdrawNaming = (tx: Tx, forumId: string, namingId: string): Promise<boolean> =>
  one(tx, sql`SELECT app.withdraw_forum_naming(${forumId}::uuid, ${namingId}::uuid) AS v`);
export const answerNaming = (tx: Tx, forumId: string, accept: boolean): Promise<string> =>
  one(tx, sql`SELECT app.answer_forum_naming(${forumId}::uuid, ${accept}) AS v`);
export const stepDown = (tx: Tx, forumId: string): Promise<boolean> =>
  one(tx, sql`SELECT app.step_down_from_forum(${forumId}::uuid) AS v`);

// --- Members, requests and invitations ------------------------------------------------------------------

export const join = (tx: Tx, forumId: string, clubId: string): Promise<string> =>
  one(tx, sql`SELECT app.join_forum(${forumId}::uuid, ${clubId}::uuid) AS v`);
/** The caller's own request that waits, for the event. */
export const myRequest = (tx: Tx, me: string, forumId: string): Promise<string> =>
  one(
    tx,
    sql`SELECT id AS v FROM public.forum_requests
      WHERE person_id = ${me}::uuid AND forum_id = ${forumId}::uuid`,
  );
export const leave = (tx: Tx, forumId: string): Promise<boolean> =>
  one(tx, sql`SELECT app.leave_forum(${forumId}::uuid) AS v`);

/** So many at most are counted of what waits. */
const COUNTED = 100;
type ModerationRow = Omit<ForumModeration, "asked"> & {
  asked: { id: string; at: string; person: ForumAuthorRow | null }[];
};
export async function moderation(
  tx: Tx,
  me: string,
  forumId: string,
): Promise<ModerationRow | null> {
  const { rows } = await tx.execute<ModerationRow & Record<string, unknown>>(sql`
    WITH open AS (SELECT r.urgent FROM public.forum_reports r
      WHERE r.forum_id = ${forumId}::uuid AND r.closed_at IS NULL
        AND r.about_person_id IS DISTINCT FROM ${me}::uuid ORDER BY r.urgent DESC, r.id LIMIT ${COUNTED}),
    asked AS (SELECT n.id, n.created_at FROM public.forum_namings n
      WHERE n.forum_id = ${forumId}::uuid ORDER BY n.id LIMIT 20)
    SELECT (SELECT count(*)::int FROM open) AS reports,
      (SELECT count(*)::int FROM open WHERE urgent) AS "urgentReports",
      (SELECT count(*)::int FROM (SELECT 1 FROM public.forum_decisions d
        WHERE d.forum_id = ${forumId}::uuid AND d.objected_at IS NOT NULL AND d.answered_at IS NULL
          AND d.person_id IS DISTINCT FROM ${me}::uuid LIMIT ${COUNTED}) n) AS objections,
      (SELECT count(*)::int FROM (SELECT 1 FROM public.forum_requests q
        WHERE q.forum_id = ${forumId}::uuid AND q.refused_at IS NULL LIMIT ${COUNTED}) n) AS requests,
      f.members, f.moderators,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'at', ${iso(sql`a.created_at`)},
          'person', p.author) ORDER BY a.id), '[]')
        FROM asked a LEFT JOIN app.forum_people(ARRAY(SELECT id FROM asked)) p ON p.id = a.id) AS asked,
      app.forum_only_mine(f.id) AS "canDelete"
    FROM public.forums f WHERE f.id = ${forumId}::uuid`);
  return rows[0] ?? null;
}

export interface MemberRow {
  id: string;
  moderator: boolean;
  since: string;
  person: ForumAuthorRow | null;
}
/** The moderators' list, and an operator's where there is no moderator. */
export async function members(tx: Tx, forumId: string, page: Page): Promise<MemberRow[]> {
  const { rows } = await tx.execute<MemberRow & Record<string, unknown>>(sql`
    WITH page AS MATERIALIZED (SELECT m.id, m.moderator, m.created_at FROM public.forum_members m
      WHERE m.forum_id = ${forumId}::uuid AND NOT m.concealed
        ${page.cursor ? sql`AND m.id > ${page.cursor}::uuid` : sql``}
      ORDER BY m.id LIMIT ${page.limit})
    SELECT page.id, page.moderator, ${iso(sql`page.created_at`)} AS since, p.author AS person
    FROM page LEFT JOIN app.forum_people(ARRAY(SELECT id FROM page)) p ON p.id = page.id
    ORDER BY page.id`);
  return rows;
}
export async function requests(
  tx: Tx,
  forumId: string,
  page: Page,
): Promise<{ id: string; at: string; person: ForumAuthorRow | null }[]> {
  const { rows } = await tx.execute<{ id: string; at: string; person: ForumAuthorRow | null }>(sql`
    WITH page AS MATERIALIZED (SELECT r.id, r.created_at FROM public.forum_requests r
      WHERE r.forum_id = ${forumId}::uuid AND r.refused_at IS NULL
        ${page.cursor ? sql`AND r.id > ${page.cursor}::uuid` : sql``}
      ORDER BY r.id LIMIT ${page.limit})
    SELECT page.id, ${iso(sql`page.created_at`)} AS at, p.author AS person
    FROM page LEFT JOIN app.forum_people(ARRAY(SELECT id FROM page)) p ON p.id = page.id
    ORDER BY page.id`);
  return rows;
}
export const answerRequest = (
  tx: Tx,
  forumId: string,
  requestId: string,
  letIn: boolean,
): Promise<Outcome> =>
  outcome(
    tx,
    sql`SELECT result, id FROM app.answer_forum_request(${forumId}::uuid, ${requestId}::uuid, ${letIn})`,
  );
export const takeAway = (
  tx: Tx,
  forumId: string,
  memberId: string,
  decision: { id: string; ground: ForumGround; reason: string },
): Promise<string> =>
  one(
    tx,
    sql`SELECT app.take_away_from_forum(${forumId}::uuid, ${memberId}::uuid, ${decision.id}::uuid,
      ${decision.ground}, ${decision.reason}) AS v`,
  );

export async function invitedClubs(
  tx: Tx,
  forumId: string,
  page: Page,
): Promise<ForumInvitedClubPage["items"]> {
  const { rows } = await tx.execute<ForumInvitedClubPage["items"][number]>(sql`
    SELECT id, name, ${iso(sql`invited_at`)} AS at, declined
    FROM app.forum_invited_clubs(${forumId}::uuid, ${page.cursor ?? null}::uuid, ${page.limit})`);
  return rows;
}
export async function clubsToInvite(
  tx: Tx,
  forumId: string,
  q: string,
  limit: number,
): Promise<ForumClubsToInvite["items"]> {
  const { rows } = await tx.execute<ForumClubsToInvite["items"][number]>(sql`
    SELECT id, name, town, state FROM app.forum_clubs_to_invite(${forumId}::uuid, ${q}, ${limit})`);
  return rows;
}
export const invite = (tx: Tx, forumId: string, clubId: string): Promise<Outcome> =>
  outcome(
    tx,
    sql`SELECT result, id FROM app.invite_club_to_forum(${forumId}::uuid, ${clubId}::uuid)`,
  );
export async function clubInvitations(
  tx: Tx,
  clubId: string,
  page: Page,
): Promise<ClubForumInvitationPage["items"]> {
  const { rows } = await tx.execute<ClubForumInvitationPage["items"][number]>(sql`
    SELECT id, ${iso(sql`invited_at`)} AS at, forum
    FROM app.club_forum_invitations(${clubId}::uuid, ${page.cursor ?? null}::uuid, ${page.limit})`);
  return rows;
}
export const decline = (tx: Tx, clubId: string, invitationId: string): Promise<boolean> =>
  one(tx, sql`SELECT app.decline_forum_invitation(${clubId}::uuid, ${invitationId}::uuid) AS v`);

// --- Whoever runs the service --------------------------------------------------------------------------

export async function setSubjects(tx: Tx, on: boolean): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    UPDATE public.forums SET subjects_on = ${on} WHERE kind = 'product' AND subjects_on <> ${on}
    RETURNING id`);
  return rows[0]?.id ?? null;
}
const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);
export async function allForums(
  tx: Tx,
  query: { q: string | undefined; unmoderated: boolean } & Page,
): Promise<OpsSubjectForumPage["items"]> {
  const { q, unmoderated, cursor, limit } = query;
  const { rows } = await tx.execute<OpsSubjectForumPage["items"][number]>(sql`
    SELECT f.id, f.name, f.description, f.activity, f.district, f.entry, f.members, f.moderators,
      ${iso(sql`f.created_at`)} AS "createdAt", f.closed_reason AS "closedReason",
      CASE WHEN f.closed_by_operator THEN 'closed_by_operator' WHEN f.closed_at IS NOT NULL THEN 'closed'
        WHEN f.opened_at IS NULL THEN 'waiting' WHEN f.moderators = 0 THEN 'unmoderated' ELSE 'open' END AS state
    FROM public.forums f
    WHERE f.kind = 'subject'
      ${q ? sql`AND lower(f.name) LIKE ${`%${escapeLike(q.toLowerCase())}%`}` : sql``}
      ${unmoderated ? sql`AND f.moderators = 0 AND f.opened_at IS NOT NULL AND f.closed_at IS NULL` : sql``}
      ${cursor ? sql`AND f.id < ${cursor}::uuid` : sql``}
    ORDER BY f.id DESC LIMIT ${limit}`);
  return rows;
}
