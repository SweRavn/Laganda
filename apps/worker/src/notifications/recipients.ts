// SPDX-License-Identifier: AGPL-3.0-only
// Who hears about what (P1.7): the facts of an activity or event as the
// notices need them, the people they concern, and those notified for them.
// One statement per question, never one per person (no N+1). Reads in the
// worker's system context; club-owned rows after setting the club.

import { getCountryPack, isSupportedCountry } from "@laganda/country-packs";
import { sql, type Tx } from "@laganda/db";
import {
  FILM_LEARNING_AGE,
  type FilmFactsRow,
  filmStanding,
  type GuardianshipRight,
  isFilmHidden,
  matchSystemName,
  NOTICE_HORIZON_DAYS,
} from "@laganda/shared";

import { activityGroupHolders, clubHolders } from "../holders.ts";
import { uuidArray } from "./fanout.ts";

/** Club-owned rows are read in the club (tenant row-level security). */
export const useClub = (tx: Tx, clubId: string) =>
  tx.execute(sql`SELECT set_config('app.club_id', ${clubId}, true)`);

/** Rights a linked person needs per kind of notice (decision 4); full guardians hold them all. */
export const RIGHTS = {
  schedule: ["receive_messages", "view_schedule"],
  answer: ["receive_messages", "sign_up"],
  events: ["receive_messages", "sign_up"],
  messages: ["receive_messages"],
} as const satisfies Record<string, readonly GuardianshipRight[]>;

/**
 * The people themselves and their guardians holding `rights`: recipient →
 * the wards it is about (empty for the person themselves). Recipients
 * without an account are dropped later (createNotices).
 */
export async function withGuardians(
  tx: Tx,
  personIds: readonly string[],
  rights: readonly GuardianshipRight[],
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (personIds.length === 0) return result;
  for (const id of personIds) result.set(id, []);
  const { rows } = await tx.execute<{ guardian_person_id: string; ward_person_id: string }>(sql`
    SELECT g.guardian_person_id, g.ward_person_id FROM public.guardianships g
    WHERE g.ward_person_id = ANY (${uuidArray(personIds)}::uuid[])
      AND g.status = 'active' AND g.valid_to IS NULL
      AND g.rights @> ${`{${rights.join(",")}}`}::text[]`);
  for (const r of rows) {
    result.set(r.guardian_person_id, [
      ...(result.get(r.guardian_person_id) ?? []),
      r.ward_person_id,
    ]);
  }
  return result;
}

export interface ActivityFacts {
  id: string;
  clubId: string;
  seriesId: string | null;
  title: string;
  status: string;
  startsAt: Date;
  endsAt: Date;
  sequence: number;
  responseMode: string;
  respondBy: Date | null;
  place: string | null;
  group: string | null;
  timeZone: string;
}

export async function activityFacts(
  tx: Tx,
  clubId: string,
  activityId: string,
): Promise<ActivityFacts | null> {
  await useClub(tx, clubId);
  const { rows } = await tx.execute<{
    id: string;
    club_id: string;
    series_id: string | null;
    title: string;
    status: string;
    starts_at: string;
    ends_at: string;
    sequence: number;
    response_mode: string;
    respond_by: string | null;
    place: string | null;
    group_name: string | null;
    time_zone: string;
  }>(sql`
    SELECT a.id, a.club_id, a.series_id, a.title, a.status, a.starts_at, a.ends_at, a.sequence,
      a.response_mode, a.respond_by, coalesce(l.name, a.location_text) AS place, c.time_zone,
      (SELECT g.name FROM public.activity_groups ag JOIN public.groups g ON g.id = ag.group_id
       WHERE ag.activity_id = a.id
       -- A section's activity for some of its groups is the section's (ADR 0101).
       ORDER BY ag.reach = 'chosen', g.name LIMIT 1) AS group_name
    FROM public.activities a
    JOIN public.clubs c ON c.id = a.club_id
    LEFT JOIN public.locations l ON l.club_id = a.club_id AND l.id = a.location_id
    WHERE a.id = ${activityId}`);
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    clubId: r.club_id,
    seriesId: r.series_id,
    title: r.title,
    status: r.status,
    startsAt: new Date(r.starts_at),
    endsAt: new Date(r.ends_at),
    sequence: r.sequence,
    responseMode: r.response_mode,
    respondBy: r.respond_by ? new Date(r.respond_by) : null,
    place: r.place,
    group: r.group_name,
    timeZone: r.time_zone,
  };
}

/** Params of a notice about an activity (no names). */
export const activityParams = (a: ActivityFacts) => ({
  title: a.title,
  startsAt: a.startsAt.toISOString(),
  timeZone: a.timeZone,
  group: a.group,
  place: a.place,
  ...(a.respondBy ? { deadline: a.respondBy.toISOString() } : {}),
});

/**
 * The roster's participants (ADR 0035/0036): the groups' players on its
 * start, with a call-up those called up. A guest only when called up (ADR 0101).
 */
export async function participants(tx: Tx, activityId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT DISTINCT gm.person_id FROM public.activities a
    JOIN app.activity_members gm ON gm.activity_id = a.id
      AND gm.participates AND gm.valid_from <= a.starts_at
      AND (gm.valid_to IS NULL OR gm.valid_to > a.starts_at)
    WHERE a.id = ${activityId}
      AND ((NOT a.invitees_only AND NOT gm.guest) OR (a.invitees_only AND EXISTS (
        SELECT 1 FROM public.activity_invitees i
        WHERE i.activity_id = a.id AND i.person_id = gm.person_id)))
    UNION
    -- Called up from outside its groups (P2.10).
    SELECT i.person_id FROM public.activities a
    JOIN public.activity_invitees i ON i.activity_id = a.id
    WHERE a.id = ${activityId} AND a.invitees_only AND i.guest`);
  return rows.map((r) => r.person_id);
}

/**
 * Everyone asked to answer (P2.7b): the roster's participants (with a call-up
 * those called up) and its leaders, who answer too.
 */
export async function answerers(tx: Tx, activityId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT DISTINCT gm.person_id FROM public.activities a
    JOIN app.activity_members gm ON gm.activity_id = a.id AND gm.valid_from <= a.starts_at
      AND (gm.valid_to IS NULL OR gm.valid_to > a.starts_at)
    WHERE a.id = ${activityId}
      AND (NOT gm.participates OR (NOT a.invitees_only AND NOT gm.guest)
        OR (a.invitees_only AND EXISTS (
          SELECT 1 FROM public.activity_invitees i
          WHERE i.activity_id = a.id AND i.person_id = gm.person_id)))
    UNION
    SELECT i.person_id FROM public.activities a
    JOIN public.activity_invitees i ON i.activity_id = a.id
    WHERE a.id = ${activityId} AND a.invitees_only AND i.guest`);
  return rows.map((r) => r.person_id);
}

/**
 * Those who see an activity's answers (`activity.responses.read`, P1.15):
 * club-wide planners (`group.activities.manage` through a club role: club
 * managers), owners of its groups or their ancestors, and those holding
 * `group.activities.manage` or `activity.responses.read` in one of its
 * groups (coaches, team managers, other leaders). Of a section's activity
 * for some of its groups, the section's (ADR 0101 decision 8).
 */
export async function leaders(tx: Tx, clubId: string, activityId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    WITH RECURSIVE g AS (
      SELECT ag.group_id AS id FROM public.activity_groups ag
      WHERE ag.activity_id = ${activityId} AND ag.reach <> 'chosen'
      UNION
      SELECT p.parent_group_id FROM public.groups p JOIN g ON p.id = g.id
      WHERE p.parent_group_id IS NOT NULL
    )
    ${clubHolders(clubId, "group.activities.manage")}
    UNION
    SELECT o.person_id FROM public.group_owners o JOIN g ON o.group_id = g.id
    WHERE o.valid_to IS NULL
    UNION
    ${activityGroupHolders(activityId, ["group.activities.manage", "activity.responses.read"])}`);
  return rows.map((r) => r.person_id);
}

/** Those taking part in groups now (`group.participate`), but their guests (ADR 0101). */
export async function groupPlayers(tx: Tx, groupIds: readonly string[]): Promise<string[]> {
  if (groupIds.length === 0) return [];
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT DISTINCT person_id FROM public.group_memberships
    WHERE group_id = ANY (${uuidArray(groupIds)}::uuid[]) AND participates AND NOT guest
      AND valid_to IS NULL`);
  return rows.map((r) => r.person_id);
}

export interface EventFacts {
  id: string;
  clubId: string;
  title: string;
  status: string;
  audience: string;
  /** Sent to some of its groups' players only (P2.7e). */
  inviteesOnly: boolean;
  startsAt: Date;
  closesAt: Date;
  timeZone: string;
}

export async function eventFacts(
  tx: Tx,
  clubId: string,
  eventId: string,
): Promise<EventFacts | null> {
  await useClub(tx, clubId);
  const { rows } = await tx.execute<{
    id: string;
    club_id: string;
    title: string;
    status: string;
    audience: string;
    invitees_only: boolean;
    starts_at: string;
    registration_closes_at: string;
    time_zone: string;
  }>(sql`
    SELECT e.id, e.club_id, e.title, e.status, e.audience, e.invitees_only, e.starts_at,
      e.registration_closes_at, c.time_zone
    FROM public.events e JOIN public.clubs c ON c.id = e.club_id WHERE e.id = ${eventId}`);
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    clubId: r.club_id,
    title: r.title,
    status: r.status,
    audience: r.audience,
    inviteesOnly: r.invitees_only,
    startsAt: new Date(r.starts_at),
    closesAt: new Date(r.registration_closes_at),
    timeZone: r.time_zone,
  };
}

export const eventParams = (e: EventFacts) => ({
  title: e.title,
  startsAt: e.startsAt.toISOString(),
  timeZone: e.timeZone,
  deadline: e.closesAt.toISOString(),
});

/**
 * The audience of an event: its groups' players, the club's active members,
 * or the people it was sent to (P2.7e).
 */
export async function eventAudience(tx: Tx, event: EventFacts): Promise<string[]> {
  if (event.inviteesOnly) {
    const { rows } = await tx.execute<{ person_id: string }>(sql`
      SELECT person_id FROM public.event_invitees WHERE event_id = ${event.id}`);
    return rows.map((r) => r.person_id);
  }
  if (event.audience === "club") {
    const { rows } = await tx.execute<{ person_id: string }>(sql`
      SELECT DISTINCT person_id FROM public.club_memberships
      WHERE club_id = ${event.clubId} AND status = 'active' AND valid_to IS NULL`);
    return rows.map((r) => r.person_id);
  }
  const { rows } = await tx.execute<{ group_id: string }>(sql`
    SELECT group_id FROM public.event_groups WHERE event_id = ${event.id}`);
  return groupPlayers(
    tx,
    rows.map((r) => r.group_id),
  );
}

/** People with an open registration (confirmed, waitlisted, offered). */
export async function registrants(tx: Tx, eventId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT person_id FROM public.event_registrations
    WHERE event_id = ${eventId} AND status IN ('confirmed', 'waitlisted', 'offered')`);
  return rows.map((r) => r.person_id);
}

/** A duty shift's title, start and the club's time zone (P2.6), for its notices. */
export async function dutyShiftFacts(
  tx: Tx,
  shiftId: string,
): Promise<{ title: string; startsAt: string; timeZone: string } | null> {
  const { rows } = await tx.execute<{ title: string; starts_at: Date; time_zone: string }>(sql`
    SELECT t.title, t.starts_at, c.time_zone FROM public.tasks t
    JOIN public.clubs c ON c.id = t.club_id
    WHERE t.id = ${shiftId}::uuid AND t.kind = 'duty_shift'`);
  const r = rows[0];
  return r
    ? { title: r.title, startsAt: new Date(r.starts_at).toISOString(), timeZone: r.time_zone }
    : null;
}

/**
 * A booking request (P3.15) for its notices: the place, the first time (of
 * the bookings the notice is about, else of the request) and who is told.
 * No name, no note.
 */
export async function bookingRequestFacts(
  tx: Tx,
  requestId: string,
  bookingIds: readonly string[] | null = null,
): Promise<{
  status: string;
  confirmed: number;
  renter: string | null;
  requestedBy: string | null;
  params: { place: string; startsAt: string; timeZone: string; total: number };
} | null> {
  const { rows } = await tx.execute<{
    status: string;
    place: string;
    starts_at: Date;
    time_zone: string;
    total: number;
    confirmed: number;
    renter_person_id: string | null;
    requested_by_person_id: string | null;
  }>(sql`
    SELECT r.status, l.name || ' · ' || s.name AS place, c.time_zone, r.renter_person_id,
      r.requested_by_person_id, n.total, n.confirmed, coalesce(n.first, r.first_starts_at) AS starts_at
    FROM public.booking_requests r
    JOIN public.clubs c ON c.id = r.club_id
    JOIN public.booking_places p ON p.id = r.place_id
    JOIN public.locations l ON l.id = p.location_id
    JOIN public.booking_spaces s ON s.id = r.space_id
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS total, (count(*) FILTER (WHERE b.status = 'confirmed'))::int AS confirmed,
        min(b.starts_at) FILTER (WHERE b.id = ANY (${`{${(bookingIds ?? []).join(",")}}`}::uuid[])) AS first
      FROM public.bookings b WHERE b.request_id = r.id) n
    WHERE r.id = ${requestId}::uuid`);
  const r = rows[0];
  return r
    ? {
        status: r.status,
        confirmed: r.confirmed,
        renter: r.renter_person_id,
        requestedBy: r.requested_by_person_id,
        params: {
          place: r.place,
          startsAt: new Date(r.starts_at).toISOString(),
          timeZone: r.time_zone,
          total: r.total,
        },
      }
    : null;
}

/**
 * Those who may publish a post of the public page (P3.11 part B): in the team
 * by a role or as its owner or an owner above it, or in the club, where the
 * team has nobody or the club approves everything. Never the writer.
 */
export async function publicPostApprovers(
  tx: Tx,
  clubId: string,
  postId: string,
): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    WITH RECURSIVE post AS MATERIALIZED (
      SELECT p.group_id, p.author_person_id, c.public_post_approval = 'club' AS club_approves
      FROM public.public_posts p JOIN public.clubs c ON c.id = p.club_id
      WHERE p.id = ${postId}::uuid AND p.club_id = ${clubId}::uuid
        AND p.status NOT IN ('withdrawn', 'draft')),
    line AS (
      SELECT g.id, g.parent_group_id FROM public.groups g JOIN post ON g.id = post.group_id
      WHERE NOT post.club_approves
      UNION SELECT g.id, g.parent_group_id FROM public.groups g JOIN line l ON g.id = l.parent_group_id),
    team AS (
      SELECT gm.person_id FROM public.group_memberships gm
      JOIN public.role_permissions rp ON rp.club_id = gm.club_id AND rp.role_id = gm.role_id
      WHERE gm.group_id IN (SELECT id FROM line) AND gm.valid_to IS NULL
        AND rp.permission = 'group.public_posts.publish'
      UNION SELECT o.person_id FROM public.group_owners o
      WHERE o.group_id IN (SELECT id FROM line) AND o.valid_to IS NULL),
    others AS (
      SELECT t.person_id FROM team t, post
      WHERE t.person_id IS DISTINCT FROM post.author_person_id)
    SELECT person_id FROM others
    UNION
    SELECT h.person_id FROM (${clubHolders(clubId, "club.public_posts.publish")}) h, post
    WHERE h.person_id IS DISTINCT FROM post.author_person_id
      AND NOT EXISTS (SELECT 1 FROM others)`);
  return rows.map((r) => r.person_id);
}

export async function postReach(tx: Tx, postId: string): Promise<string | null> {
  const { rows } = await tx.execute<{ reach: string }>(sql`
    SELECT coalesce(wanted_reach, reach) AS reach FROM public.public_posts
    WHERE id = ${postId}::uuid AND status NOT IN ('withdrawn', 'draft')`);
  return rows[0]?.reach ?? null;
}

/** Those who publish by a role in one of `led`, or as an owner of one of `groups`. */
const publishersIn = (groups: ReturnType<typeof sql>, led = groups) => sql`
  SELECT gm.person_id FROM public.group_memberships gm
  JOIN public.role_permissions rp ON rp.club_id = gm.club_id AND rp.role_id = gm.role_id
  WHERE gm.group_id IN (${led}) AND gm.valid_to IS NULL
    AND rp.permission = 'group.public_posts.publish'
  UNION SELECT o.person_id FROM public.group_owners o
  WHERE o.group_id IN (${groups}) AND o.valid_to IS NULL`;

/**
 * Those who answer for a post inside the club (P3.29, ADR 0094): the team's
 * publishers, or the section's where the club wants them to read it first;
 * the club's where there is nobody. A report is told to the club's as well,
 * so that it never ends with whom it is about. Never the writer.
 */
export async function insidePostApprovers(
  tx: Tx,
  clubId: string,
  postId: string,
  reported: boolean,
): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    WITH RECURSIVE post AS MATERIALIZED (
      SELECT p.group_id, p.author_person_id, c.approve_inside_posts AND NOT ${reported}::boolean AS higher,
        coalesce(p.section_group_id, app.post_section(p.group_id)) AS section_id
      FROM public.public_posts p JOIN public.clubs c ON c.id = p.club_id
      WHERE p.id = ${postId}::uuid AND p.club_id = ${clubId}::uuid
        AND p.status NOT IN ('withdrawn', 'draft')),
    line AS (
      SELECT g.id, g.parent_group_id, true AS led FROM public.groups g JOIN post
        ON g.id = CASE WHEN post.higher THEN post.section_id ELSE post.group_id END
      UNION SELECT g.id, g.parent_group_id, g.kind = 'section' FROM public.groups g JOIN line l ON g.id = l.parent_group_id),
    others AS (
      SELECT t.person_id FROM (${publishersIn(sql`SELECT id FROM line`, sql`SELECT id FROM line WHERE led`)}) t, post
      WHERE t.person_id IS DISTINCT FROM post.author_person_id)
    SELECT person_id FROM others
    UNION
    SELECT h.person_id FROM (${clubHolders(clubId, "club.public_posts.publish")}) h, post
    WHERE h.person_id IS DISTINCT FROM post.author_person_id
      AND (${reported}::boolean OR NOT EXISTS (SELECT 1 FROM others))`);
  return rows.map((r) => r.person_id);
}

/**
 * Who hears of a new post inside the club: those who asked and still read it,
 * and the group's leaders when somebody under age wrote it for the group.
 */
export async function insidePostReaders(
  tx: Tx,
  clubId: string,
  postId: string,
): Promise<{ followers: string[]; leaders: string[] }> {
  const { rows } = await tx.execute<{ person_id: string; leader: boolean }>(sql`
    WITH post AS MATERIALIZED (
      SELECT p.group_id, p.reach, p.section_group_id, p.author_person_id,
        p.reach = 'group' AND p.author_person_id IS NOT NULL
          AND coalesce(a.birth_date > (now() AT TIME ZONE c.time_zone)::date
            - make_interval(years => app.adult_age(c.country)), true) AS by_child
      FROM public.public_posts p JOIN public.clubs c ON c.id = p.club_id
      LEFT JOIN public.people a ON a.id = p.author_person_id
      WHERE p.id = ${postId}::uuid AND p.club_id = ${clubId}::uuid AND p.status = 'published')
    SELECT f.person_id, false AS leader FROM post JOIN public.post_follows f
      ON f.group_id = post.group_id AND f.notify AND f.club_id = ${clubId}::uuid
    WHERE f.person_id IS DISTINCT FROM post.author_person_id
      -- What is for everyone is read inside the club as what is for the club.
      AND app.may_read_post(app.post_reader_of(${clubId}::uuid, f.person_id), post.group_id,
        CASE WHEN post.reach = 'public' THEN 'club' ELSE post.reach END, post.section_group_id)
    UNION ALL
    SELECT l.person_id, true FROM post CROSS JOIN LATERAL (
      ${publishersIn(sql`SELECT post.group_id`)}) l
    WHERE post.by_child AND l.person_id IS DISTINCT FROM post.author_person_id`);
  const ids = (leader: boolean) => rows.filter((r) => r.leader === leader).map((r) => r.person_id);
  return { followers: ids(false), leaders: ids(true) };
}

/** Who is shown in a post now, with the guardians of those below the publication age. */
export async function publicPostPeople(tx: Tx, clubId: string, postId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    WITH named AS (
      SELECT m.person_id FROM public.public_post_mentions m
      JOIN public.public_posts p ON p.id = m.post_id AND p.status = 'published'
        AND p.body LIKE '%' || m.token || '%'
      WHERE m.post_id = ${postId}::uuid AND m.club_id = ${clubId}::uuid),
    shown AS (
      SELECT a.person_id FROM app.publishable_people(${clubId}::uuid, 'name_publication',
        ARRAY(SELECT person_id FROM named)) a
      UNION
      SELECT x.person_id FROM app.public_post_pictures(${clubId}::uuid, ARRAY[${postId}::uuid]) k
      JOIN public.public_picture_people x ON x.picture_id = k.picture_id)
    SELECT person_id FROM shown
    UNION
    SELECT g.guardian_person_id FROM shown s
    JOIN public.people p ON p.id = s.person_id
    JOIN public.clubs c ON c.id = ${clubId}::uuid
    CROSS JOIN LATERAL app.publication_ages(c.country) ages
    JOIN public.guardianships g ON g.ward_person_id = s.person_id AND g.status = 'active'
      AND g.valid_to IS NULL AND g.kind IN ('parent', 'legal_guardian')
    WHERE coalesce(p.birth_date > (now() AT TIME ZONE c.time_zone)::date
      - make_interval(years => ages.publication_age), true)`);
  return rows.map((r) => r.person_id);
}

/**
 * Who is told about a question on personal data (P3.31, ADR 0091): those who
 * answer it now, and after its last day (`late`) the club managers besides;
 * never the asker, whom it is about or their guardians. In the club's scope.
 */
export async function privacyCasePeople(
  tx: Tx,
  clubId: string,
  caseId: string,
  late: boolean,
): Promise<{ outside: boolean; handlers: string[]; others: string[] }> {
  const { rows } = await tx.execute<{ outside: boolean; handlers: string[]; managers: string[] }>(
    sql`
    SELECT c.asker_kind = 'outsider' AS outside,
      app.privacy_case_handlers(c.handled_by, c.asked_by_person_id, c.subject_person_id,
        d.contacts, d.managers, d.chairs) AS handlers,
      app.privacy_case_handlers('managers', c.asked_by_person_id, c.subject_person_id,
        d.contacts, d.managers, d.chairs) AS managers
    FROM public.privacy_cases c, app.privacy_case_duty(${clubId}::uuid) d
    WHERE c.club_id = ${clubId}::uuid AND c.id = ${caseId}::uuid AND c.state = 'waiting'`,
  );
  const row = rows[0];
  if (!row) return { outside: false, handlers: [], others: [] };
  return {
    outside: row.outside,
    handlers: row.handlers,
    others: late ? row.managers.filter((id) => !row.handlers.includes(id)) : [],
  };
}

/** Who asked, while they may read the answer: about a child only while they act for them. */
export async function privacyCaseAsker(
  tx: Tx,
  clubId: string,
  caseId: string,
): Promise<string | null> {
  const { rows } = await tx.execute<{ asker: string }>(sql`
    SELECT c.asked_by_person_id AS asker FROM public.privacy_cases c
    WHERE c.club_id = ${clubId}::uuid AND c.id = ${caseId}::uuid
      AND c.asked_by_person_id IS NOT NULL
      AND (c.subject_person_id = c.asked_by_person_id OR EXISTS (
        SELECT 1 FROM public.guardianships g
        WHERE g.guardian_person_id = c.asked_by_person_id AND g.ward_person_id = c.subject_person_id
          AND g.kind IN ('parent', 'legal_guardian') AND g.status = 'active'))`);
  return rows[0]?.asker ?? null;
}

/**
 * Assessments (P3.31 part B): whoever advises, or decides when nobody does;
 * then those who decide; last whoever advises and wrote it. Never the one who
 * did it. Asked for: those who decide and advise. In the club's scope.
 */
export async function assessmentPeople(
  tx: Tx,
  clubId: string,
  assessmentId: string,
  step: "asked" | "written" | "advised" | "decided",
): Promise<string[]> {
  const { rows } = await tx.execute<{
    writer: string | null;
    adviser: string | null;
    decider: string | null;
    advisers: string[];
    deciders: string[];
  }>(sql`
    SELECT a.written_by_person_id AS writer, a.advised_by_person_id AS adviser,
      a.decided_by_person_id AS decider,
      ARRAY(${clubHolders(clubId, "club.privacy.assessments.advise")}) AS advisers,
      ARRAY(${clubHolders(clubId, "club.privacy.assessments.decide")}) AS deciders
    FROM public.privacy_assessments a
    WHERE a.club_id = ${clubId}::uuid AND a.id = ${assessmentId}::uuid`);
  const row = rows[0];
  if (!row) return [];
  const { advisers, deciders, writer } = row;
  const [people, doer] = {
    asked: [[...advisers, ...deciders], null] as const,
    written: [advisers.length > 0 ? advisers : deciders, writer] as const,
    advised: [deciders, row.adviser] as const,
    decided: [[...advisers, ...(writer ? [writer] : [])], row.decider] as const,
  }[step];
  return [...new Set(people)].filter((id) => id !== doer);
}

/**
 * A personal data breach (P3.31 part C): the contacts and the club managers,
 * else the chair; never whoever recorded it. Reminders only while it is open
 * and nothing is decided about the authority.
 */
export async function breachPeople(
  tx: Tx,
  clubId: string,
  breachId: string,
  reminder: boolean,
): Promise<string[]> {
  const { rows } = await tx.execute<{
    recorder: string | null;
    people: string[];
    chairs: string[];
  }>(sql`
    SELECT b.recorded_by_person_id AS recorder, d.contacts || d.managers AS people, d.chairs
    FROM public.privacy_breaches b, app.privacy_case_duty(${clubId}::uuid) d
    WHERE b.club_id = ${clubId}::uuid AND b.id = ${breachId}::uuid AND b.state = 'open'
      ${reminder ? sql`AND b.authority_status = 'undecided'` : sql``}`);
  const row = rows[0];
  if (!row) return [];
  const people = [...new Set(row.people.length > 0 ? row.people : row.chairs)];
  return reminder ? people : people.filter((id) => id !== row.recorder);
}

/**
 * Those who plan a group's activities (`group.activities.manage`), and so
 * answer for it (P3.39 part C): the owners of the group or of one above it,
 * and those who hold it there or in the section above; if there are none,
 * those who hold it in the whole club.
 */
export async function groupPlanners(tx: Tx, clubId: string, groupId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    WITH up AS MATERIALIZED (
      SELECT ga.ancestor_id AS id, ga.depth, g.kind FROM public.group_ancestors ga
      JOIN public.groups g ON g.id = ga.ancestor_id
      WHERE ga.club_id = ${clubId} AND ga.group_id = ${groupId}
    ), own AS MATERIALIZED (
      SELECT o.person_id FROM public.group_owners o JOIN up ON o.group_id = up.id
      WHERE o.valid_to IS NULL
      UNION
      SELECT gm.person_id FROM up
      JOIN public.group_memberships gm ON gm.club_id = ${clubId} AND gm.group_id = up.id
        AND gm.valid_to IS NULL AND (up.depth = 0 OR up.kind = 'section')
      JOIN public.role_permissions rp ON rp.club_id = gm.club_id AND rp.role_id = gm.role_id
        AND rp.permission = 'group.activities.manage'
    )
    SELECT person_id FROM own
    UNION
    SELECT h.person_id FROM (${clubHolders(clubId, "group.activities.manage")}) h
    WHERE NOT EXISTS (SELECT 1 FROM own)`);
  return rows.map((r) => r.person_id);
}

/** Those who lead one of the groups (`group.lead` there or in the section above), as of now. */
export async function groupLeaders(
  tx: Tx,
  clubId: string,
  groupIds: readonly string[],
): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT DISTINCT gm.person_id FROM public.group_ancestors ga
    JOIN public.groups g ON g.club_id = ga.club_id AND g.id = ga.ancestor_id
      AND (ga.depth = 0 OR g.kind = 'section')
    JOIN public.group_memberships gm ON gm.club_id = ga.club_id AND gm.group_id = ga.ancestor_id
      AND gm.valid_to IS NULL
    JOIN public.role_permissions rp ON rp.club_id = gm.club_id AND rp.role_id = gm.role_id
      AND rp.permission = 'group.lead'
    WHERE ga.club_id = ${clubId} AND ga.group_id = ANY (${uuidArray(groupIds)}::uuid[])`);
  return rows.map((r) => r.person_id);
}

/** A team's calendar link (P3.43): whose it is, and what its matches come from. Null: taken away. */
export async function matchCalendar(
  tx: Tx,
  clubId: string,
  calendarId: string,
): Promise<{ groupId: string; groupName: string; name: string } | null> {
  await useClub(tx, clubId);
  const { rows } = await tx.execute<{ group_id: string; group_name: string; host: string }>(sql`
    SELECT c.group_id, g.name AS group_name, c.host FROM public.group_match_calendars c
    JOIN public.groups g ON g.club_id = c.club_id AND g.id = c.group_id
    WHERE c.club_id = ${clubId} AND c.id = ${calendarId}`);
  const row = rows[0];
  return row
    ? { groupId: row.group_id, groupName: row.group_name, name: matchSystemName(row.host) }
    : null;
}

/**
 * How many of these activities each person hears of as somebody concerned: the
 * participants and their guardians, of those within the notices' horizon.
 */
export async function toldOfActivities(
  tx: Tx,
  clubId: string,
  activityIds: readonly string[],
  at: Date,
): Promise<Map<string, number>> {
  await useClub(tx, clubId);
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT id FROM public.activities
    WHERE club_id = ${clubId} AND id = ANY (${uuidArray(activityIds)}::uuid[])
      AND status = 'scheduled' AND starts_at > ${at.toISOString()}::timestamptz
      AND starts_at <= ${new Date(at.getTime() + NOTICE_HORIZON_DAYS * 86_400_000).toISOString()}::timestamptz`);
  const told = new Map<string, number>();
  for (const { id } of rows) {
    const people = await withGuardians(tx, await participants(tx, id), RIGHTS.schedule);
    for (const person of people.keys()) told.set(person, (told.get(person) ?? 0) + 1);
  }
  return told;
}

/**
 * Who is told of a new film (P4.1): the leaders, and those who took part and
 * are in the group now, once the film is shown to them. By the same rules as
 * the API (packages/shared, film.ts). Null: there is nothing to tell.
 */
export async function filmAudience(
  tx: Tx,
  clubId: string,
  filmId: string,
): Promise<{ activityId: string; kind: string; people: string[] } | null> {
  const { rows } = await tx.execute<{
    activity_id: string;
    made_by: string | null;
    cleared: string[];
    facts: FilmFactsRow | null;
  }>(sql`
    SELECT f.activity_id, f.made_by_person_id AS made_by,
      ARRAY(SELECT c.person_id FROM public.film_clearances c WHERE c.film_id = f.id) AS cleared,
      app.film_facts(f.club_id, f.activity_id) AS facts
    FROM public.films f WHERE f.club_id = ${clubId} AND f.id = ${filmId} AND f.state = 'ready'`);
  const film = rows[0];
  if (!film?.facts) return null;
  const { facts } = film;
  const standing = filmStanding(
    facts,
    isSupportedCountry(facts.country)
      ? getCountryPack(facts.country).film.learningAge
      : FILM_LEARNING_AGE,
  );
  if (!standing.on) return null;
  const people = new Set(
    await groupLeaders(
      tx,
      clubId,
      standing.groups.map((g) => g.id),
    ),
  );
  if (!isFilmHidden(standing, new Set(film.cleared))) {
    for (const p of facts.people) if (p.tookPart && p.member && !p.guest) people.add(p.personId);
  }
  if (film.made_by) people.delete(film.made_by);
  return { activityId: film.activity_id, kind: facts.kind, people: [...people] };
}

/**
 * Those who use "Min träning", and the parents and legal guardians of the ones
 * under 18: recipient → the wards it is about (P3.25 part D). The same people
 * as app.training_people(); a relative or a contact person reads nothing there,
 * and is told nothing.
 */
export async function trainingPeople(
  tx: Tx,
  personIds: readonly string[],
): Promise<Map<string, string[]>> {
  const people = new Map<string, string[]>(personIds.map((id) => [id, []]));
  const { rows } = await tx.execute<{ guardian: string; ward: string }>(sql`
    SELECT g.guardian_person_id AS guardian, g.ward_person_id AS ward
    FROM public.guardianships g JOIN public.people p ON p.id = g.ward_person_id
    WHERE g.ward_person_id = ANY (${uuidArray(personIds)}::uuid[])
      AND g.kind IN ('parent', 'legal_guardian') AND g.status = 'active' AND g.valid_to IS NULL
      AND extract(year FROM age((now() AT TIME ZONE 'UTC')::date::timestamp,
        p.birth_date::timestamp)) < app.adult_age(NULL)`);
  for (const { guardian, ward } of rows) {
    people.set(guardian, [...(people.get(guardian) ?? []), ward]);
  }
  return people;
}

/**
 * Who reads a plan for one person's development now (P3.41), as
 * app.development_plan_audience() has it. A guardian is told about the ward;
 * one who is a leader of the team too, as a guardian.
 */
export async function developmentPlanReaders(
  tx: Tx,
  planIds: readonly string[],
): Promise<{ recipient: string; about: string[]; leader: boolean }[]> {
  const { rows } = await tx.execute<{
    recipient: string;
    ward: string | null;
    leader: boolean;
  }>(sql`
    SELECT a.person_id AS recipient,
      max(p.person_id::text) FILTER (WHERE a.reads_as = 'guardian') AS ward,
      bool_and(a.reads_as = 'leader') AS leader
    FROM public.development_plans p
    CROSS JOIN LATERAL app.development_plan_audience(p.id) a
    WHERE p.id = ANY (${uuidArray(planIds)}::uuid[]) GROUP BY a.person_id`);
  return rows.map((r) => ({
    recipient: r.recipient,
    about: r.ward ? [r.ward] : [],
    leader: r.leader,
  }));
}

/** Who reads the conversation of a plan now, but for those who have read this message. */
export async function developmentConversationToTell(
  tx: Tx,
  planId: string,
  messageId: string,
): Promise<{ recipient: string; about: string[]; leader: boolean; lastRead: string | null }[]> {
  const { rows } = await tx.execute<{ person_id: string; last: string | null }>(sql`
    SELECT r.person_id, d.last_read_message_id AS last
    FROM public.development_plans p
    JOIN public.chat_messages m ON m.id = ${messageId}::uuid AND m.chat_id = p.chat_id
      AND m.hidden_at IS NULL
    CROSS JOIN LATERAL app.development_conversation_readers(p.id) r
    LEFT JOIN public.development_plan_reads d ON d.plan_id = p.id AND d.person_id = r.person_id
    WHERE p.id = ${planId}::uuid AND r.readable_from <= m.created_at
      AND (d.last_read_message_id IS NULL OR d.last_read_message_id < m.id)`);
  const last = new Map(rows.map((r) => [r.person_id, r.last]));
  return (await developmentPlanReaders(tx, [planId])).flatMap((r) =>
    last.has(r.recipient) ? [{ ...r, lastRead: last.get(r.recipient)! }] : [],
  );
}

/** Whose yes a plan still waits for: the person's from 13, a guardian's under 16; nobody's without a birth date. */
export async function waitingDevelopmentPlan(
  tx: Tx,
  planId: string,
): Promise<{ recipient: string; about: string[] }[]> {
  const { rows } = await tx.execute<{ recipient: string; ward: string | null }>(sql`
    SELECT a.person_id AS recipient,
      CASE WHEN a.reads_as = 'guardian' THEN p.person_id END AS ward
    FROM public.development_plans p JOIN public.people pe ON pe.id = p.person_id
    CROSS JOIN LATERAL app.development_plan_audience(p.id) a
    CROSS JOIN LATERAL (SELECT extract(year FROM age(
      (now() AT TIME ZONE 'UTC')::date::timestamp, pe.birth_date::timestamp)) AS years) y
    WHERE p.id = ${planId} AND p.status = 'open' AND (
      (a.reads_as = 'person' AND y.years >= 13 AND p.person_yes_at IS NULL)
      OR (a.reads_as = 'guardian' AND y.years < 16 AND p.guardian_yes_at IS NULL))`);
  return rows.map((r) => ({ recipient: r.recipient, about: r.ward ? [r.ward] : [] }));
}

/**
 * An open offer's person, from 13, and the guardians of somebody under 18. When
 * the birth date is missing the guardians, or the person when there are none.
 */
export async function offeredDevelopmentPlan(
  tx: Tx,
  offerId: string,
): Promise<Map<string, string[]>> {
  const { rows } = await tx.execute<{
    person_id: string;
    child: boolean;
    unknown_age: string[] | null;
  }>(sql`
    SELECT o.person_id, coalesce(extract(year FROM age((now() AT TIME ZONE 'UTC')::date::timestamp,
      p.birth_date::timestamp)) < 13, true) AS child,
      CASE WHEN p.birth_date IS NULL THEN ARRAY(SELECT g.guardian_person_id FROM public.guardianships g
        WHERE g.ward_person_id = p.id AND g.kind IN ('parent', 'legal_guardian')
          AND g.status = 'active' AND g.valid_to IS NULL) END AS unknown_age
    FROM public.development_plan_offers o JOIN public.people p ON p.id = o.person_id
    WHERE o.id = ${offerId} AND o.declined_at IS NULL`);
  const people = await trainingPeople(
    tx,
    rows.map((r) => r.person_id),
  );
  // A guardian decides for a child under 13, and asks it.
  for (const { person_id, child, unknown_age } of rows) {
    if (child && unknown_age?.length !== 0) people.delete(person_id);
    for (const guardian of unknown_age ?? []) people.set(guardian, [person_id]);
  }
  return people;
}

/**
 * Whom a comment about a workout is for: the person and a child's guardians
 * when a leader or a guardian wrote it (guardians are told of what every
 * adult writes to a child); the leaders who wrote there and still lead the
 * team when it is an answer. Never the author. Null: it is gone.
 */
export async function workoutComment(
  tx: Tx,
  commentId: string,
): Promise<{
  workoutId: string;
  groupId: string;
  people: Map<string, string[]>;
  leaders: string[];
} | null> {
  const { rows } = await tx.execute<{
    workout_id: string;
    group_id: string;
    person_id: string;
    author: string;
    written_as: string;
    leaders: string[];
  }>(sql`
    SELECT c.workout_id, c.group_id, c.person_id, c.author_person_id AS author, c.written_as,
      ARRAY(SELECT DISTINCT o.author_person_id FROM public.workout_comments o
        WHERE o.workout_id = c.workout_id AND o.group_id = c.group_id AND o.written_as = 'leader'
          AND o.author_person_id <> c.author_person_id
          AND o.author_person_id = ANY (app.team_leaders(c.group_id))) AS leaders
    FROM public.workout_comments c WHERE c.id = ${commentId}`);
  const comment = rows[0];
  if (!comment) return null;
  const { workout_id: workoutId, group_id: groupId, author } = comment;
  const people =
    comment.written_as === "person"
      ? new Map<string, string[]>()
      : await trainingPeople(tx, [comment.person_id]);
  people.delete(author);
  return {
    workoutId,
    groupId,
    people,
    leaders: comment.written_as === "leader" ? [] : comment.leaders,
  };
}

/** Everybody who is an operator now, whatever they may do. */
export async function activeOperators(tx: Tx): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(
    sql`SELECT DISTINCT o.person_id FROM public.platform_operators o WHERE o.valid_to IS NULL`,
  );
  return rows.map((r) => r.person_id);
}
