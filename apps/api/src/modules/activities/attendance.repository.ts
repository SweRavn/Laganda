// SPDX-License-Identifier: AGPL-3.0-only
// Queries on responses and attendance (P1.5, ADR 0035). The roster of an
// activity is who was in its groups on its start (group_memberships valid at
// starts_at, as "My schedule" reads the open ones): members are
// participants, the other functions leaders. IDs only towards people.

import { type SQL, sql, type Tx } from "@laganda/db";
import type {
  ActivityMove,
  AttendanceGridMark,
  AttendanceRole,
  AttendanceStatus,
  GuardiansTold,
  ResponseMode,
  ResponseStatus,
} from "@laganda/shared";

import { clubGivenNameKeys, givenNameSortKey } from "../people/index.ts";

const uuidArray = (ids: readonly string[]) => `{${ids.join(",")}}`;

export interface ResponseRow {
  id: string;
  personId: string;
  status: ResponseStatus;
  note: string | null;
  respondedByPersonId: string;
  respondedAt: Date;
}

export interface MarkRow {
  id: string;
  personId: string;
  status: AttendanceStatus;
  role: AttendanceRole;
  guest: boolean;
  recordedByPersonId: string;
  recordedAt: Date;
  correctedReason: string | null;
  /** What the guardians were told last (P3.33). */
  guardiansTold: GuardiansTold | null;
}

export interface RosterRow {
  personId: string;
  role: AttendanceRole;
  /**
   * A guest (P2.10): a participant only through a guest role of the group,
   * or called up from another group (ad hoc).
   */
  guest: boolean;
}

export interface ResponseCountRow {
  activityId: string;
  roster: number;
  attending: number;
  notAttending: number;
}

export interface RosterOptions {
  /** Also those of the groups who are not called up. */
  wholeGroups?: boolean;
  /**
   * Only the people of these groups and the groups below them: whom a team's
   * leader marks in a section's activity (ADR 0101 decision 8).
   */
  within?: readonly string[] | null;
}

/** The activity's roster: participants (members) and leaders of its groups on its start. */
export function rosterQuery(activityIds: readonly string[], options: RosterOptions = {}): SQL {
  // With a call-up (invitees_only, #19) only the people called up are
  // participants, without one the groups' players: a guest takes part only
  // when called up (ADR 0101); the leaders stay. wholeGroups: everyone who could be called
  // up from the groups, and those called up from elsewhere.
  // Those called up are read once per activity, and only where there is a
  // call-up: OFFSET 0 keeps the planner from moving the lookup into the join,
  // where it ran once per member and session (P3.34: 260 of 303 pages for a
  // month of a team).
  const invited = options.wholeGroups
    ? sql`NULL::uuid[]`
    : sql`CASE WHEN x.invitees_only THEN ARRAY(
        SELECT i.person_id FROM public.activity_invitees i
        WHERE i.club_id = x.club_id AND i.activity_id = x.id) END`;
  const calledUp = options.wholeGroups
    ? sql``
    : sql`AND (NOT gm.participates OR CASE WHEN a.invitees_only
        THEN gm.person_id = ANY (a.invited) ELSE NOT gm.guest END)`;
  const within = options.within
    ? sql`AND gm.group_id = ANY (ARRAY(SELECT ga.group_id FROM public.group_ancestors ga
        WHERE ga.ancestor_id = ANY (${uuidArray(options.within)}::uuid[])))`
    : sql``;
  const fromElsewhere = options.within
    ? sql``
    : sql`UNION ALL
      SELECT i.activity_id, i.person_id, true, false
      FROM public.activities a
      JOIN public.activity_invitees i ON i.club_id = a.club_id AND i.activity_id = a.id
        AND i.guest
      WHERE a.id = ANY (${uuidArray(activityIds)}::uuid[]) AND a.invitees_only`;
  // P2.10: called up from another group (ad hoc guests) are participants of
  // the activity only; a guest role of the group takes part without being a
  // member (permanent guests). `guest`: no ordinary participation.
  return sql`
    SELECT m.activity_id, m.person_id,
      CASE WHEN bool_or(m.part) THEN 'participant' ELSE 'leader' END AS role,
      (bool_or(m.part) AND NOT bool_or(m.member)) AS guest
    FROM (
      SELECT gm.activity_id, gm.person_id, gm.participates AS part,
        gm.participates AND NOT gm.guest AS member
      FROM (
        SELECT x.id, x.starts_at, x.invitees_only, ${invited} AS invited
        FROM public.activities x
        WHERE x.id = ANY (${uuidArray(activityIds)}::uuid[]) OFFSET 0
      ) a
      JOIN app.activity_members gm ON gm.activity_id = a.id
        AND gm.valid_from <= a.starts_at AND (gm.valid_to IS NULL OR gm.valid_to > a.starts_at)
      WHERE true ${calledUp} ${within}
      ${fromElsewhere}
    ) m
    GROUP BY m.activity_id, m.person_id`;
}

export async function roster(
  tx: Tx,
  activityId: string,
  /** `unordered`: for counting; the names of a large section are many to read. */
  options: RosterOptions & { unordered?: boolean } = {},
): Promise<RosterRow[]> {
  const { rows } = await tx.execute<{
    person_id: string;
    role: AttendanceRole;
    guest: boolean;
  }>(sql`
    WITH r AS MATERIALIZED (${rosterQuery([activityId], options)})
    ${
      options.unordered
        ? sql`SELECT r.person_id, r.role, r.guest FROM r`
        : // Put together by person, not joined: the planner takes a roster for a
          // handful, and compared a thousand people with a thousand names.
          sql`SELECT x.person_id, max(x.role) AS role, bool_or(x.guest) AS guest FROM (
              SELECT r.person_id, r.role, r.guest, NULL AS given_key FROM r
              UNION ALL
              SELECT k.person_id, NULL, NULL, k.given_key
              FROM (${clubGivenNameKeys(sql`SELECT r.person_id FROM r`)}) k) x
            GROUP BY x.person_id
            ORDER BY coalesce(max(x.given_key), ''), x.person_id`
    }`);
  return rows.map((r) => ({ personId: r.person_id, role: r.role, guest: r.guest }));
}

/** Whether each person is on the activity's roster, in any role (leaders answer too, P2.7b). */
export async function onRoster(
  tx: Tx,
  activityId: string,
  personIds: readonly string[],
): Promise<Set<string>> {
  if (personIds.length === 0) return new Set();
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT r.person_id FROM (${rosterQuery([activityId])}) r
    WHERE r.person_id = ANY (${uuidArray(personIds)}::uuid[])`);
  return new Set(rows.map((r) => r.person_id));
}

// --- Responses --------------------------------------------------------------------

const RESPONSE_COLUMNS = sql`id, person_id, status, note, responded_by_person_id, responded_at`;

function toResponse(r: {
  id: string;
  person_id: string;
  status: ResponseStatus;
  note: string | null;
  responded_by_person_id: string;
  responded_at: string | Date;
}): ResponseRow {
  return {
    id: r.id,
    personId: r.person_id,
    status: r.status,
    note: r.note,
    respondedByPersonId: r.responded_by_person_id,
    respondedAt: new Date(r.responded_at),
  };
}

export async function responses(
  tx: Tx,
  activityId: string,
  personIds?: readonly string[],
): Promise<ResponseRow[]> {
  const { rows } = await tx.execute<Parameters<typeof toResponse>[0]>(sql`
    SELECT ${RESPONSE_COLUMNS} FROM public.activity_responses
    WHERE activity_id = ${activityId}
      ${personIds ? sql`AND person_id = ANY (${uuidArray(personIds)}::uuid[])` : sql``}`);
  return rows.map(toResponse);
}

export async function upsertResponse(
  tx: Tx,
  values: {
    clubId: string;
    activityId: string;
    personId: string;
    status: ResponseStatus;
    note: string | null;
    respondedByPersonId: string;
  },
): Promise<ResponseRow> {
  const { rows } = await tx.execute<Parameters<typeof toResponse>[0]>(sql`
    INSERT INTO public.activity_responses (club_id, activity_id, person_id, status, note,
      responded_by_person_id, responded_at)
    VALUES (${values.clubId}, ${values.activityId}, ${values.personId}, ${values.status},
      ${values.note}, ${values.respondedByPersonId}, now())
    ON CONFLICT (activity_id, person_id) DO UPDATE SET status = EXCLUDED.status,
      note = EXCLUDED.note, responded_by_person_id = EXCLUDED.responded_by_person_id,
      responded_at = EXCLUDED.responded_at
    RETURNING ${RESPONSE_COLUMNS}`);
  return toResponse(rows[0]!);
}

export async function deleteResponse(
  tx: Tx,
  activityId: string,
  personId: string,
): Promise<boolean> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    DELETE FROM public.activity_responses WHERE activity_id = ${activityId} AND person_id = ${personId}
    RETURNING id`);
  return rows.length > 0;
}

// --- Call-ups (#19) ---------------------------------------------------------------

/** Who is called up to an activity. */
export async function invitees(tx: Tx, activityId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT person_id FROM public.activity_invitees WHERE activity_id = ${activityId}
    ORDER BY person_id`);
  return rows.map((r) => r.person_id);
}

/** How many are called up to each of these activities. */
export async function inviteeCounts(
  tx: Tx,
  activityIds: readonly string[],
): Promise<Map<string, number>> {
  if (activityIds.length === 0) return new Map();
  const { rows } = await tx.execute<{ activity_id: string; n: number }>(sql`
    SELECT activity_id, count(*)::int AS n FROM public.activity_invitees
    WHERE activity_id = ANY (${uuidArray(activityIds)}::uuid[])
    GROUP BY activity_id`);
  return new Map(rows.map((r) => [r.activity_id, r.n]));
}

export async function addInvitees(
  tx: Tx,
  input: { clubId: string; activityId: string; personIds: readonly string[]; invitedBy: string },
): Promise<void> {
  if (input.personIds.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.activity_invitees (club_id, activity_id, person_id, invited_by_person_id)
    SELECT ${input.clubId}, ${input.activityId}, p, ${input.invitedBy}
    FROM unnest(${uuidArray(input.personIds)}::uuid[]) AS p
    ON CONFLICT (activity_id, person_id) DO NOTHING`);
}

export async function removeInvitees(
  tx: Tx,
  activityId: string,
  personIds: readonly string[],
): Promise<void> {
  if (personIds.length === 0) return;
  await tx.execute(sql`
    DELETE FROM public.activity_invitees
    WHERE activity_id = ${activityId} AND person_id = ANY (${uuidArray(personIds)}::uuid[])`);
}

// --- Call-ups in bulk and their revocations (P2.10) ---------------------------------

/** Who is called up to each of these activities. */
export async function inviteesOf(
  tx: Tx,
  activityIds: readonly string[],
): Promise<Map<string, Set<string>>> {
  const map = new Map<string, Set<string>>(activityIds.map((id) => [id, new Set<string>()]));
  if (activityIds.length === 0) return map;
  const { rows } = await tx.execute<{ activity_id: string; person_id: string }>(sql`
    SELECT activity_id, person_id FROM public.activity_invitees
    WHERE activity_id = ANY (${uuidArray(activityIds)}::uuid[])`);
  for (const r of rows) map.get(r.activity_id)?.add(r.person_id);
  return map;
}

/** The people of an activity's groups on its start, by how they are there. */
export interface GroupPeople {
  /** Who take part without a call-up. */
  players: Set<string>;
  /** Only through a guest role: they take part when called up. */
  guests: Set<string>;
  /** Only as leaders: never called up. */
  leaders: Set<string>;
}

/** The people of these activities' groups (one statement whatever the number). */
export async function groupPeopleOf(
  tx: Tx,
  activityIds: readonly string[],
): Promise<Map<string, GroupPeople>> {
  const map = new Map<string, GroupPeople>(
    activityIds.map((id) => [id, { players: new Set(), guests: new Set(), leaders: new Set() }]),
  );
  if (activityIds.length === 0) return map;
  const { rows } = await tx.execute<{
    activity_id: string;
    person_id: string;
    role: AttendanceRole;
    guest: boolean;
  }>(sql`
    WITH a AS MATERIALIZED (
      SELECT id, starts_at FROM public.activities WHERE id = ANY (${uuidArray(activityIds)}::uuid[])
    ), ag AS MATERIALIZED (
      SELECT activity_id, club_id, group_id, reach FROM public.activity_groups
      WHERE activity_id = ANY (${uuidArray(activityIds)}::uuid[])
    ), gm AS MATERIALIZED (
      -- Each group's memberships once: a series' sessions share their groups.
      SELECT g.group_id, g.reach, m.person_id, m.participates, m.guest, m.valid_from, m.valid_to
      FROM (SELECT DISTINCT club_id, group_id, reach FROM ag) g
      JOIN public.group_ancestors ga ON ga.club_id = g.club_id AND ga.ancestor_id = g.group_id
      JOIN public.group_memberships m ON m.club_id = g.club_id AND m.group_id = ga.group_id
        AND app.activity_reaches(g.reach, ga.depth, m.participates)
    )
    SELECT ag.activity_id, gm.person_id,
      CASE WHEN bool_or(gm.participates) THEN 'participant' ELSE 'leader' END AS role,
      NOT coalesce(bool_or(gm.participates AND NOT gm.guest), false) AS guest
    FROM a
    JOIN ag ON ag.activity_id = a.id
    JOIN gm ON gm.group_id = ag.group_id AND gm.reach = ag.reach AND gm.valid_from <= a.starts_at
      AND (gm.valid_to IS NULL OR gm.valid_to > a.starts_at)
    GROUP BY ag.activity_id, gm.person_id`);
  for (const r of rows) {
    const people = map.get(r.activity_id);
    if (r.role === "leader") people?.leaders.add(r.person_id);
    else people?.[r.guest ? "guests" : "players"].add(r.person_id);
  }
  return map;
}

/**
 * Held while a call-up of these groups is worked out and written, before any
 * activity is locked: a membership that changes at the same time waits or is
 * waited for (app.callups_follow_member takes the same lock, shared).
 */
export async function lockCallUps(tx: Tx, groupIds: readonly string[]): Promise<void> {
  if (groupIds.length === 0) return;
  await tx.execute(sql`
    SELECT pg_advisory_xact_lock(hashtextextended('callups:' || g.id::text, 0))
    FROM (SELECT DISTINCT id FROM unnest(${uuidArray(groupIds)}::uuid[]) AS x(id) ORDER BY id) g`);
}

/** The groups of an activity or a series, for `lockCallUps`. */
export async function groupIdsOf(
  tx: Tx,
  of: { activityId: string } | { seriesId: string },
): Promise<string[]> {
  const { rows } = await tx.execute<{ group_id: string }>(
    "activityId" in of
      ? sql`SELECT group_id FROM public.activity_groups WHERE activity_id = ${of.activityId}`
      : sql`SELECT group_id FROM public.activity_series_groups WHERE series_id = ${of.seriesId}`,
  );
  return rows.map((r) => r.group_id);
}

export async function addInviteePairs(
  tx: Tx,
  clubId: string,
  pairs: readonly { activityId: string; personId: string }[],
  invitedBy: string,
): Promise<void> {
  if (pairs.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.activity_invitees (club_id, activity_id, person_id, invited_by_person_id)
    SELECT ${clubId}::uuid, p."activityId", p."personId", ${invitedBy}::uuid
    FROM jsonb_to_recordset(${JSON.stringify(pairs)}::jsonb) AS p("activityId" uuid, "personId" uuid)
    ON CONFLICT (activity_id, person_id) DO NOTHING`);
}

export async function removeInviteePairs(
  tx: Tx,
  pairs: readonly { activityId: string; personId: string }[],
): Promise<void> {
  if (pairs.length === 0) return;
  await tx.execute(sql`
    DELETE FROM public.activity_invitees i
    USING jsonb_to_recordset(${JSON.stringify(pairs)}::jsonb) AS p("activityId" uuid, "personId" uuid)
    WHERE i.activity_id = p."activityId" AND i.person_id = p."personId"`);
}

/** Records revocations (one reason for all; a newer one replaces an older). */
export async function addRevocations(
  tx: Tx,
  clubId: string,
  pairs: readonly { activityId: string; personId: string }[],
  reason: string,
  revokedBy: string | null,
): Promise<void> {
  if (pairs.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.activity_callup_revocations (club_id, activity_id, person_id, reason,
      revoked_by_person_id, revoked_at)
    SELECT ${clubId}::uuid, p."activityId", p."personId", ${reason}, ${revokedBy}::uuid, now()
    FROM jsonb_to_recordset(${JSON.stringify(pairs)}::jsonb) AS p("activityId" uuid, "personId" uuid)
    ON CONFLICT (activity_id, person_id) DO UPDATE SET reason = EXCLUDED.reason,
      revoked_by_person_id = EXCLUDED.revoked_by_person_id, revoked_at = EXCLUDED.revoked_at`);
}

/** A person called up again: their revocation goes. */
export async function removeRevocations(
  tx: Tx,
  pairs: readonly { activityId: string; personId: string }[],
): Promise<void> {
  if (pairs.length === 0) return;
  await tx.execute(sql`
    DELETE FROM public.activity_callup_revocations v
    USING jsonb_to_recordset(${JSON.stringify(pairs)}::jsonb) AS p("activityId" uuid, "personId" uuid)
    WHERE v.activity_id = p."activityId" AND v.person_id = p."personId"`);
}

export interface RevocationRow {
  activityId: string;
  personId: string;
  reason: string;
  revokedByPersonId: string | null;
  revokedAt: Date;
}

/**
 * Revocations of these activities (all, or of these people: the person's own
 * view reads through own_read across clubs).
 */
export async function revocations(
  tx: Tx,
  activityIds: readonly string[],
  personIds: readonly string[] | null = null,
): Promise<RevocationRow[]> {
  if (activityIds.length === 0 || personIds?.length === 0) return [];
  const { rows } = await tx.execute<{
    activity_id: string;
    person_id: string;
    reason: string;
    revoked_by_person_id: string | null;
    revoked_at: string | Date;
  }>(sql`
    SELECT activity_id, person_id, reason, revoked_by_person_id, revoked_at
    FROM public.activity_callup_revocations
    WHERE activity_id = ANY (${uuidArray(activityIds)}::uuid[])
      ${personIds ? sql`AND person_id = ANY (${uuidArray(personIds)}::uuid[])` : sql``}
    ORDER BY revoked_at, person_id`);
  return rows.map((r) => ({
    activityId: r.activity_id,
    personId: r.person_id,
    reason: r.reason,
    revokedByPersonId: r.revoked_by_person_id,
    revokedAt: new Date(r.revoked_at),
  }));
}

/**
 * What an activity's own page asks besides its facts, in one statement: these
 * people's call-ups taken back, and whether another time is asked about
 * (`ActivityHook.moveSql`).
 */
export async function pageExtras(
  tx: Tx,
  activityId: string,
  personIds: readonly string[],
  move: SQL | null,
): Promise<{ revocations: RevocationRow[]; move: ActivityMove | null }> {
  if (!move) return { revocations: await revocations(tx, [activityId], personIds), move: null };
  const { rows } = await tx.execute<{
    revocations: (Omit<RevocationRow, "revokedAt"> & { revokedAt: string })[] | null;
    move: ActivityMove | null;
  }>(sql`
    SELECT ${move} AS move, (SELECT jsonb_agg(jsonb_build_object('activityId', activity_id,
        'personId', person_id, 'reason', reason, 'revokedByPersonId', revoked_by_person_id,
        'revokedAt', revoked_at) ORDER BY revoked_at, person_id)
      FROM public.activity_callup_revocations
      WHERE activity_id = ${activityId} AND person_id = ANY (${uuidArray(personIds)}::uuid[]))
      AS revocations`);
  const row = rows[0]!;
  const iso = (value: string) => new Date(value).toISOString();
  return {
    revocations: (row.revocations ?? []).map((r) => ({ ...r, revokedAt: new Date(r.revokedAt) })),
    move: row.move && {
      ...row.move,
      agreed: row.move.agreed && {
        startsAt: iso(row.move.agreed.startsAt),
        endsAt: iso(row.move.agreed.endsAt),
      },
    },
  };
}

/** Sets how these activities' call-ups are made (one statement). */
export async function setCallUpMode(
  tx: Tx,
  activityIds: readonly string[],
  mode: { inviteesOnly: boolean; followsGroups: boolean },
): Promise<void> {
  if (activityIds.length === 0) return;
  await tx.execute(sql`
    UPDATE public.activities SET invitees_only = ${mode.inviteesOnly},
      callup_follows_groups = ${mode.followsGroups}
    WHERE id = ANY (${uuidArray(activityIds)}::uuid[])`);
}

// --- A series' call-up and its sessions' overrides (P2.10) ---------------------------------

/** Who is on a series' standing call-up, and who of its players is left out of it. */
export async function seriesInvitees(
  tx: Tx,
  seriesId: string,
): Promise<{ listed: Set<string>; leftOut: Set<string> }> {
  const { rows } = await tx.execute<{ person_id: string; left_out: boolean }>(sql`
    SELECT person_id, left_out FROM public.activity_series_invitees WHERE series_id = ${seriesId}`);
  return {
    listed: new Set(rows.filter((r) => !r.left_out).map((r) => r.person_id)),
    leftOut: new Set(rows.filter((r) => r.left_out).map((r) => r.person_id)),
  };
}

export async function replaceSeriesInvitees(
  tx: Tx,
  clubId: string,
  seriesId: string,
  people: { listed: ReadonlySet<string>; leftOut: ReadonlySet<string> },
  addedBy: string | null,
): Promise<void> {
  const personIds = [...people.listed, ...people.leftOut];
  await tx.execute(sql`
    DELETE FROM public.activity_series_invitees
    WHERE series_id = ${seriesId} AND NOT (person_id = ANY (${uuidArray(personIds)}::uuid[]))`);
  if (personIds.length > 0) {
    await tx.execute(sql`
      INSERT INTO public.activity_series_invitees AS si
        (club_id, series_id, person_id, left_out, added_by_person_id)
      SELECT ${clubId}::uuid, ${seriesId}::uuid, p,
        p = ANY (${uuidArray([...people.leftOut])}::uuid[]), ${addedBy}::uuid
      FROM unnest(${uuidArray(personIds)}::uuid[]) AS p
      ON CONFLICT (series_id, person_id) DO UPDATE SET left_out = EXCLUDED.left_out,
        added_by_person_id = EXCLUDED.added_by_person_id
      WHERE si.left_out <> EXCLUDED.left_out`);
  }
}

export type OverrideKind = "added" | "removed";

/** The overrides of these sessions: activity → person → kind. */
export async function overridesOf(
  tx: Tx,
  activityIds: readonly string[],
): Promise<Map<string, Map<string, OverrideKind>>> {
  const map = new Map<string, Map<string, OverrideKind>>(
    activityIds.map((id) => [id, new Map<string, OverrideKind>()]),
  );
  if (activityIds.length === 0) return map;
  const { rows } = await tx.execute<{
    activity_id: string;
    person_id: string;
    kind: OverrideKind;
  }>(sql`
    SELECT activity_id, person_id, kind FROM public.activity_invitee_overrides
    WHERE activity_id = ANY (${uuidArray(activityIds)}::uuid[])`);
  for (const r of rows) map.get(r.activity_id)?.set(r.person_id, r.kind);
  return map;
}

/** Replaces these activities' exceptions; those that stay the same keep who made them. */
export async function replaceOverrides(
  tx: Tx,
  clubId: string,
  exceptions: ReadonlyMap<string, ReadonlyMap<string, OverrideKind>>,
  by: string | null,
): Promise<void> {
  if (exceptions.size === 0) return;
  const rows = [...exceptions].flatMap(([activityId, people]) =>
    [...people].map(([personId, kind]) => ({ activityId, personId, kind })),
  );
  await tx.execute(sql`
    DELETE FROM public.activity_invitee_overrides o
    WHERE o.activity_id = ANY (${uuidArray([...exceptions.keys()])}::uuid[])
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
          AS p("activityId" uuid, "personId" uuid)
        WHERE p."activityId" = o.activity_id AND p."personId" = o.person_id)`);
  if (rows.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.activity_invitee_overrides AS o
      (club_id, activity_id, person_id, kind, set_by_person_id)
    SELECT ${clubId}::uuid, p."activityId", p."personId", p.kind, ${by}::uuid
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
      AS p("activityId" uuid, "personId" uuid, kind text)
    ON CONFLICT (activity_id, person_id) DO UPDATE SET kind = EXCLUDED.kind,
      set_by_person_id = EXCLUDED.set_by_person_id
    WHERE o.kind <> EXCLUDED.kind`);
}

/** Whether these activities belong to an event (ADR 0038: their call-up is the event's). */
export async function eventSessions(tx: Tx, activityIds: readonly string[]): Promise<Set<string>> {
  if (activityIds.length === 0) return new Set();
  // Read-only: the events module owns event_activities (as the schedule's query).
  const { rows } = await tx.execute<{ activity_id: string }>(sql`
    SELECT activity_id FROM public.event_activities
    WHERE activity_id = ANY (${uuidArray(activityIds)}::uuid[])`);
  return new Set(rows.map((r) => r.activity_id));
}

/**
 * Counts per activity among its roster's participants: one grouped statement
 * for a page of a calendar (never one per activity).
 */
export async function responseCounts(
  tx: Tx,
  activityIds: readonly string[],
  options: RosterOptions = {},
): Promise<Map<string, ResponseCountRow>> {
  if (activityIds.length === 0) return new Map();
  const { rows } = await tx.execute<{
    activity_id: string;
    roster: number;
    attending: number;
    not_attending: number;
  }>(sql`
    SELECT x.activity_id, count(*)::int AS roster,
      count(*) FILTER (WHERE x.status = 'attending')::int AS attending,
      count(*) FILTER (WHERE x.status = 'not_attending')::int AS not_attending
    FROM (
      -- Put together by person as in roster(): a join looked up a thousand answers one by one.
      SELECT y.activity_id, y.person_id, max(y.status) AS status FROM (
        SELECT r.activity_id, r.person_id, r.role, NULL AS status
        FROM (${rosterQuery(activityIds, options)}) r
        UNION ALL
        SELECT ar.activity_id, ar.person_id, NULL, ar.status FROM public.activity_responses ar
        WHERE ar.activity_id = ANY (${uuidArray(activityIds)}::uuid[])
      ) y
      GROUP BY y.activity_id, y.person_id
      HAVING max(y.role) = 'participant'
    ) x
    GROUP BY x.activity_id`);
  return new Map(
    rows.map((r) => [
      r.activity_id,
      {
        activityId: r.activity_id,
        roster: r.roster,
        attending: r.attending,
        notAttending: r.not_attending,
      },
    ]),
  );
}

/**
 * The leaders' list: the roster with their answers (participants and, since
 * P2.7b, leaders, each with their role), given name first (keyset).
 */
export async function responseList(
  tx: Tx,
  activityId: string,
  page: { status: ResponseStatus | "none" | null; cursor: string | null; limit: number },
  options: RosterOptions = {},
): Promise<(RosterRow & { response: ResponseRow | null })[]> {
  const { rows } = await tx.execute<{
    id: string | null;
    person_id: string;
    role: AttendanceRole;
    guest: boolean;
    status: ResponseStatus | null;
    note: string | null;
    responded_by_person_id: string | null;
    responded_at: string | null;
  }>(sql`
    WITH r AS MATERIALIZED (${rosterQuery([activityId], options)})
    SELECT * FROM (
      -- Put together by person as in roster(): at most one row of each kind.
      SELECT y.person_id, max(y.role) AS role, bool_or(y.guest) AS guest,
        coalesce(max(y.given_key), '') AS sort_key, max(y.id) AS id, max(y.status) AS status,
        max(y.note) AS note, max(y.responded_by) AS responded_by_person_id,
        max(y.responded_at) AS responded_at
      FROM (
        SELECT r.person_id, r.role, r.guest, NULL AS given_key, NULL AS id, NULL AS status,
          NULL AS note, NULL AS responded_by, NULL::timestamptz AS responded_at
        FROM r
        UNION ALL
        SELECT k.person_id, NULL, NULL, k.given_key, NULL, NULL, NULL, NULL, NULL
        FROM (${clubGivenNameKeys(sql`SELECT r.person_id FROM r`)}) k
        UNION ALL
        SELECT ar.person_id, NULL, NULL, NULL, ar.id::text, ar.status, ar.note,
          ar.responded_by_person_id::text, ar.responded_at
        FROM public.activity_responses ar WHERE ar.activity_id = ${activityId}::uuid
      ) y
      GROUP BY y.person_id
      -- An answer of somebody who is no longer on the roster is not listed.
      HAVING max(y.role) IS NOT NULL
        ${page.status === "none" ? sql`AND max(y.id) IS NULL` : page.status ? sql`AND max(y.status) = ${page.status}` : sql``}
    ) x
    ${
      page.cursor
        ? sql`WHERE (x.sort_key, x.person_id) > (coalesce((SELECT rk.given_key
            FROM (${clubGivenNameKeys(sql`SELECT ${page.cursor}::uuid`)}) rk), ''), ${page.cursor}::uuid)`
        : sql``
    }
    ORDER BY x.sort_key, x.person_id
    LIMIT ${page.limit}`);
  return rows.map((r) => ({
    personId: r.person_id,
    role: r.role,
    guest: r.guest,
    response:
      r.id && r.status && r.responded_by_person_id && r.responded_at
        ? toResponse({
            id: r.id,
            person_id: r.person_id,
            status: r.status,
            note: r.note,
            responded_by_person_id: r.responded_by_person_id,
            responded_at: r.responded_at,
          })
        : null,
  }));
}

/** Activities among these that have answers or attendance (they are cancelled, never deleted). */
export async function withRecords(tx: Tx, activityIds: readonly string[]): Promise<Set<string>> {
  if (activityIds.length === 0) return new Set();
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT a.id FROM unnest(${uuidArray(activityIds)}::uuid[]) a(id)
    WHERE EXISTS (SELECT 1 FROM public.activity_responses r WHERE r.activity_id = a.id)
       OR EXISTS (SELECT 1 FROM public.attendance_records m WHERE m.activity_id = a.id)`);
  return new Set(rows.map((r) => r.id));
}

/** The answers of these people to these activities (My schedule; row-level security: mine and my wards'). */
export async function answersOf(
  tx: Tx,
  activityIds: readonly string[],
  personIds: readonly string[],
): Promise<Map<string, Map<string, ResponseStatus>>> {
  const map = new Map<string, Map<string, ResponseStatus>>();
  if (activityIds.length === 0 || personIds.length === 0) return map;
  const { rows } = await tx.execute<{
    activity_id: string;
    person_id: string;
    status: ResponseStatus;
  }>(sql`
    SELECT activity_id, person_id, status FROM public.activity_responses
    WHERE person_id = ANY (${uuidArray(personIds)}::uuid[])
      AND activity_id = ANY (${uuidArray(activityIds)}::uuid[])`);
  for (const r of rows) {
    const byPerson = map.get(r.activity_id) ?? new Map<string, ResponseStatus>();
    byPerson.set(r.person_id, r.status);
    map.set(r.activity_id, byPerson);
  }
  return map;
}

// --- Attendance -------------------------------------------------------------------

const MARK_COLUMNS = sql`id, person_id, status, role, guest, recorded_by_person_id, recorded_at, corrected_reason, guardians_told`;

function toMark(r: {
  id: string;
  person_id: string;
  status: AttendanceStatus;
  role: AttendanceRole;
  guest: boolean;
  recorded_by_person_id: string;
  recorded_at: string | Date;
  corrected_reason: string | null;
  guardians_told: GuardiansTold | null;
}): MarkRow {
  return {
    id: r.id,
    personId: r.person_id,
    status: r.status,
    role: r.role,
    guest: r.guest,
    recordedByPersonId: r.recorded_by_person_id,
    recordedAt: new Date(r.recorded_at),
    correctedReason: r.corrected_reason,
    guardiansTold: r.guardians_told,
  };
}

export async function marks(tx: Tx, activityId: string): Promise<MarkRow[]> {
  const { rows } = await tx.execute<Parameters<typeof toMark>[0]>(sql`
    SELECT ${MARK_COLUMNS} FROM public.attendance_records WHERE activity_id = ${activityId}`);
  return rows.map(toMark);
}

/** Inserts or replaces marks in one statement. */
export async function upsertMarks(
  tx: Tx,
  clubId: string,
  activityId: string,
  rows: readonly {
    personId: string;
    status: AttendanceStatus;
    role: AttendanceRole;
    guest: boolean;
    recordedByPersonId: string;
    recordedAt: Date;
    correctedReason: string | null;
  }[],
): Promise<void> {
  if (rows.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.attendance_records (club_id, activity_id, person_id, status, role, guest,
      recorded_by_person_id, recorded_at, corrected_reason)
    SELECT ${clubId}, ${activityId}, v.person_id, v.status, v.role, v.guest,
      v.recorded_by_person_id, v.recorded_at, v.corrected_reason
    FROM jsonb_to_recordset(${JSON.stringify(
      rows.map((r) => ({
        person_id: r.personId,
        status: r.status,
        role: r.role,
        guest: r.guest,
        recorded_by_person_id: r.recordedByPersonId,
        recorded_at: r.recordedAt.toISOString(),
        corrected_reason: r.correctedReason,
      })),
    )}::jsonb) AS v(person_id uuid, status text, role text, guest boolean,
      recorded_by_person_id uuid, recorded_at timestamptz, corrected_reason text)
    ON CONFLICT (activity_id, person_id) DO UPDATE SET status = EXCLUDED.status,
      role = EXCLUDED.role, guest = EXCLUDED.guest,
      recorded_by_person_id = EXCLUDED.recorded_by_person_id,
      recorded_at = EXCLUDED.recorded_at, corrected_reason = EXCLUDED.corrected_reason`);
}

// --- "Done": telling the parents (P3.33) --------------------------------------------

/** Who hears about a child: a guardian, only the person who asks, or nobody. */
export type Reached = "guardian" | "self" | "none";

/** The children among these people of the club, with who hears about them (never someone of age). */
export async function childrenAndGuardians(
  tx: Tx,
  personIds: readonly string[],
  exceptPersonId: string,
): Promise<Map<string, Reached>> {
  if (personIds.length === 0) return new Map();
  const { rows } = await tx.execute<{ person_id: string; reached: Reached }>(sql`
    SELECT person_id, reached
    FROM app.children_and_guardians(${uuidArray(personIds)}::uuid[], ${exceptPersonId}::uuid)`);
  return new Map(rows.map((r) => [r.person_id, r.reached]));
}

/** Keeps that the guardians of these people have been told what the marks say now. */
export async function setGuardiansTold(
  tx: Tx,
  clubId: string,
  activityId: string,
  personIds: readonly string[],
  at: Date,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.attendance_records
    SET guardians_told = status, guardians_told_at = ${at.toISOString()}::timestamptz
    WHERE club_id = ${clubId} AND activity_id = ${activityId}
      AND person_id = ANY (${uuidArray(personIds)}::uuid[]) AND status IN ('absent', 'present')`);
}

/** How many people hear of a change to this activity: its participants and their guardians. */
export async function scheduleRecipientCount(tx: Tx, activityId: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT app.count_schedule_recipients(ARRAY(
      SELECT r.person_id FROM (${rosterQuery([activityId])}) r WHERE r.role = 'participant')) AS n`);
  return rows[0]!.n;
}

// --- Group summaries --------------------------------------------------------------

export interface SessionRow {
  activityId: string;
  title: string;
  kind: string;
  startsAt: Date;
  endsAt: Date;
  responseMode: ResponseMode;
}

/** The group's sessions held in a range (not cancelled, started), from the calendar's index. */
export function groupSessionsQuery(groupId: string, range: { from: Date; to: Date }): SQL {
  return sql`
    SELECT se.activity_id, se.title, se.kind, se.starts_at, se.ends_at, se.response_mode
    FROM public.schedule_entries se
    WHERE se.group_id = ${groupId} AND se.starts_at >= ${range.from}
      AND se.starts_at < least(${range.to}::timestamptz, now()) AND se.status = 'scheduled'
    ORDER BY se.starts_at, se.activity_id`;
}

export async function groupSessions(
  tx: Tx,
  groupId: string,
  range: { from: Date; to: Date },
): Promise<SessionRow[]> {
  const { rows } = await tx.execute<{
    activity_id: string;
    title: string;
    kind: string;
    starts_at: string;
    ends_at: string;
    response_mode: ResponseMode;
  }>(groupSessionsQuery(groupId, range));
  return rows.map((r) => ({
    activityId: r.activity_id,
    title: r.title,
    kind: r.kind,
    startsAt: new Date(r.starts_at),
    endsAt: new Date(r.ends_at),
    responseMode: r.response_mode,
  }));
}

/** Somebody whose marks are counted since a day, in these groups (null: every group of theirs). */
export interface AttendanceAsk {
  personId: string;
  groupIds: readonly string[] | null;
  since: string;
}

/**
 * Each ask's marks in the groups' sessions that were held (as in the group's
 * summary), and the groups the person is in now, else was in since the day.
 * From each person's own index (attendance_records_person_idx).
 */
export async function marksOfPeople(
  tx: Tx,
  asks: readonly AttendanceAsk[],
  timeZone: string,
): Promise<{ n: number; present: number; absent: number; excused: number; groupIds: string[] }[]> {
  if (asks.length === 0) return [];
  const { rows } = await tx.execute<{
    n: number;
    present: number;
    absent: number;
    excused: number;
    group_ids: string[];
  }>(sql`
    SELECT a.n, t.present, t.absent, t.excused,
      CASE WHEN cardinality(g.now_in) > 0 THEN g.now_in ELSE g.all_in END AS group_ids
    FROM (SELECT x.n, x."personId" AS person_id, x."groupIds" AS group_ids,
        x.since::timestamp AT TIME ZONE ${timeZone} AS since
      FROM jsonb_to_recordset(${JSON.stringify(asks.map((a, n) => ({ n, ...a })))}::jsonb)
        AS x(n integer, "personId" uuid, "groupIds" uuid[], since date)) a
    CROSS JOIN LATERAL (
      SELECT coalesce(array_agg(DISTINCT gm.group_id), '{}') AS all_in,
        coalesce(array_agg(DISTINCT gm.group_id) FILTER (WHERE gm.valid_to IS NULL), '{}') AS now_in
      FROM public.group_memberships gm
      WHERE gm.club_id = app.current_club_id() AND gm.person_id = a.person_id
        AND gm.participates AND NOT gm.guest AND (gm.valid_to IS NULL OR gm.valid_to > a.since)
        AND (a.group_ids IS NULL OR gm.group_id = ANY (a.group_ids))
      OFFSET 0) g
    CROSS JOIN LATERAL (
      SELECT count(*) FILTER (WHERE r.status = 'present')::int AS present,
        count(*) FILTER (WHERE r.status = 'absent')::int AS absent,
        count(*) FILTER (WHERE r.status = 'excused')::int AS excused
      FROM public.attendance_records r
      WHERE r.club_id = app.current_club_id() AND r.person_id = a.person_id
        AND EXISTS (SELECT 1 FROM public.schedule_entries se
          WHERE se.activity_id = r.activity_id AND se.group_id = ANY (g.all_in)
            AND se.starts_at >= a.since AND se.starts_at < now() AND se.status = 'scheduled')
      OFFSET 0) t
    ORDER BY a.n`);
  return rows.map(({ group_ids, ...r }) => ({ ...r, groupIds: group_ids }));
}

/** Who was marked present in these sessions (for the counts and the grant rules). */
export async function presentIn(
  tx: Tx,
  clubId: string,
  activityIds: readonly string[],
): Promise<{ activityId: string; personId: string; role: AttendanceRole }[]> {
  if (activityIds.length === 0) return [];
  const { rows } = await tx.execute<{
    activity_id: string;
    person_id: string;
    role: AttendanceRole;
  }>(sql`
    SELECT activity_id, person_id, role FROM public.attendance_records
    WHERE club_id = ${clubId} AND activity_id = ANY (${uuidArray(activityIds)}::uuid[])
      AND status = 'present'`);
  return rows.map((r) => ({ activityId: r.activity_id, personId: r.person_id, role: r.role }));
}

/**
 * Sessions among these with any mark, and who on the roster has none in
 * those still open for it (`openIds`: the locked ones cost nothing).
 */
export async function recordedSessions(
  tx: Tx,
  clubId: string,
  activityIds: readonly string[],
  openIds: readonly string[],
): Promise<Map<string, { recorded: boolean; unmarked: string[] }>> {
  if (activityIds.length === 0) return new Map();
  const { rows } = await tx.execute<{
    activity_id: string;
    recorded: boolean;
    unmarked: string[] | null;
  }>(sql`
    WITH marks AS MATERIALIZED (
      SELECT activity_id, person_id FROM public.attendance_records
      WHERE club_id = ${clubId} AND activity_id = ANY (${uuidArray(activityIds)}::uuid[])
    )
    SELECT s.id AS activity_id, s.id IN (SELECT activity_id FROM marks) AS recorded, u.unmarked
    FROM unnest(${uuidArray(activityIds)}::uuid[]) AS s(id)
    LEFT JOIN (
      SELECT r.activity_id, array_agg(r.person_id) AS unmarked
      FROM (${rosterQuery(openIds)}) r
      WHERE (r.activity_id, r.person_id) NOT IN (SELECT activity_id, person_id FROM marks)
      GROUP BY r.activity_id
    ) u ON u.activity_id = s.id`);
  return new Map(
    rows.map((r) => [r.activity_id, { recorded: r.recorded, unmarked: r.unmarked ?? [] }]),
  );
}

export interface MemberSummaryRow {
  personId: string;
  sessions: number;
  present: number;
  absent: number;
  excused: number;
  /** In the group as a guest only, or (with `guestsLast`) not in it at all. */
  guest: boolean;
  /** Their marks by session, in the sessions asked for (`marksIn`). */
  marks?: Record<string, AttendanceStatus>;
}

/** `marksIn`: the grid's sessions; the marks are read here anyway, for the counts. */
interface MemberSummaryOptions {
  guestsLast?: boolean;
  marksIn?: readonly string[];
}

/**
 * The marks of these sessions, read session by session: a session's marks lie
 * together, while a person's are spread over the table. `OFFSET 0` keeps the
 * planner from reading all of the club's marks through the person's index.
 */
const marksOfSessions = (clubId: string, sessions: SQL): SQL => sql`
  SELECT ar.* FROM ${sessions} AS at_session
  CROSS JOIN LATERAL (
    SELECT r.activity_id, r.person_id, r.status, r.role, r.guest
    FROM public.attendance_records r
    WHERE r.club_id = ${clubId} AND r.activity_id = at_session.activity_id
    OFFSET 0
  ) ar`;

/**
 * Per member of the group during the range (keyset by person): the held
 * sessions while they were a member and their marks in them. One statement.
 * `guestsLast` (the grid, P3.40): the guests come after the others, and with
 * them those from outside the group who were called up to its sessions or came.
 */
export function memberSummaryQuery(
  clubId: string,
  groupId: string,
  range: { from: Date; to: Date },
  page: { cursor: string | null; limit: number },
  options: MemberSummaryOptions = {},
): SQL {
  const members = options.guestsLast
    ? sql`g AS (
      SELECT x.person_id, bool_and(x.guest) AS guest,
        array_agg(x.period) FILTER (WHERE x.period IS NOT NULL) AS periods,
        ${givenNameSortKey(sql`x.person_id`)} AS sort_key
      FROM (
        SELECT gm.person_id, gm.guest, tstzrange(gm.valid_from, gm.valid_to) AS period
        FROM public.group_memberships gm
        WHERE gm.club_id = ${clubId} AND gm.group_id = ${groupId} AND gm.participates
          AND gm.valid_from < ${range.to} AND (gm.valid_to IS NULL OR gm.valid_to > ${range.from})
        UNION ALL
        SELECT marks.person_id, true, NULL FROM marks
        WHERE marks.guest AND marks.role = 'participant'
        UNION ALL
        SELECT i.person_id, true, NULL FROM public.activity_invitees i
        WHERE i.club_id = ${clubId} AND i.activity_id IN (SELECT s.activity_id FROM s) AND i.guest
      ) x
      GROUP BY x.person_id
    ),
    m AS (
      SELECT * FROM g
      ${
        page.cursor
          ? sql`WHERE (g.guest, g.sort_key, g.person_id) > (
              SELECT c.guest, c.sort_key, c.person_id FROM g c WHERE c.person_id = ${page.cursor}::uuid)`
          : sql``
      }
      ORDER BY g.guest, g.sort_key, g.person_id
      LIMIT ${page.limit}
    )`
    : sql`g AS (
      SELECT gm.person_id, bool_and(gm.guest) AS guest,
        array_agg(tstzrange(gm.valid_from, gm.valid_to)) AS periods,
        ${givenNameSortKey(sql`gm.person_id`)} AS sort_key
      FROM public.group_memberships gm
      WHERE gm.club_id = ${clubId} AND gm.group_id = ${groupId} AND gm.participates
        AND gm.valid_from < ${range.to} AND (gm.valid_to IS NULL OR gm.valid_to > ${range.from})
      GROUP BY gm.person_id
    ),
    m AS (
      SELECT * FROM g
      ${
        page.cursor
          ? sql`WHERE (g.sort_key, g.person_id) > (${givenNameSortKey(sql`${page.cursor}::uuid`)}, ${page.cursor}::uuid)`
          : sql``
      }
      ORDER BY g.sort_key, g.person_id
      LIMIT ${page.limit}
    )`;
  return sql`
    WITH s AS (${groupSessionsQuery(groupId, range)}),
    marks AS MATERIALIZED (${marksOfSessions(clubId, sql`s`)}),
    ${members}
    SELECT m.person_id, m.guest,
      -- A guest's sessions are those they were called up to or came to (ADR 0101).
      (SELECT count(*)::int FROM s WHERE EXISTS (
        SELECT 1 FROM unnest(m.periods) p WHERE p @> s.starts_at)
        AND (NOT m.guest OR EXISTS (
            SELECT 1 FROM public.activity_invitees i
            WHERE i.activity_id = s.activity_id AND i.person_id = m.person_id)
          OR EXISTS (
            SELECT 1 FROM public.attendance_records x
            WHERE x.activity_id = s.activity_id AND x.person_id = m.person_id))) AS sessions,
      coalesce(tally.present, 0) AS present,
      coalesce(tally.absent, 0) AS absent,
      coalesce(tally.excused, 0) AS excused
      ${options.marksIn ? sql`, coalesce(tally.marks, '{}') AS marks` : sql``}
    FROM m
    LEFT JOIN (
      SELECT marks.person_id,
        count(*) FILTER (WHERE marks.status = 'present')::int AS present,
        count(*) FILTER (WHERE marks.status = 'absent')::int AS absent,
        count(*) FILTER (WHERE marks.status = 'excused')::int AS excused
        ${
          options.marksIn
            ? sql`, jsonb_object_agg(marks.activity_id, marks.status) FILTER (
                WHERE marks.activity_id = ANY (${uuidArray(options.marksIn)}::uuid[])) AS marks`
            : sql``
        }
      FROM marks GROUP BY marks.person_id
    ) tally ON tally.person_id = m.person_id
    ORDER BY ${options.guestsLast ? sql`m.guest, ` : sql``}m.sort_key, m.person_id`;
}

export async function memberSummary(
  tx: Tx,
  clubId: string,
  groupId: string,
  range: { from: Date; to: Date },
  page: { cursor: string | null; limit: number },
  options: MemberSummaryOptions = {},
): Promise<MemberSummaryRow[]> {
  const { rows } = await tx.execute<{
    person_id: string;
    guest: boolean;
    sessions: number;
    present: number;
    absent: number;
    excused: number;
    marks?: Record<string, AttendanceStatus>;
  }>(memberSummaryQuery(clubId, groupId, range, page, options));
  return rows.map((r) => ({
    personId: r.person_id,
    sessions: r.sessions,
    present: r.present,
    absent: r.absent,
    excused: r.excused,
    guest: r.guest,
    ...(r.marks ? { marks: r.marks } : {}),
  }));
}

/** Which of these people were on the list of these sessions (the grid's `unmarked`, P3.40). */
export function gridRosterQuery(activityIds: readonly string[], personIds: readonly string[]): SQL {
  return sql`
    SELECT r.activity_id, array_agg(r.person_id) AS people FROM (${rosterQuery(activityIds)}) r
    WHERE r.role = 'participant' AND r.person_id = ANY (${uuidArray(personIds)}::uuid[])
    GROUP BY r.activity_id`;
}

/**
 * The cells of the attendance grid (P3.40): for each of these people their
 * mark in each of these sessions, in the sessions' order; `unmarked` where
 * they were on its list without one, null where they were not. The marks come
 * with the people (`memberSummary`, `marksIn`): only the sessions where
 * somebody has none are asked for their lists, in one statement.
 */
export async function gridMarks(
  tx: Tx,
  activityIds: readonly string[],
  people: readonly MemberSummaryRow[],
): Promise<Map<string, (AttendanceGridMark | null)[]>> {
  const unknown = activityIds.filter((id) => people.some((p) => !p.marks?.[id]));
  const lists = new Map<string, Set<string>>();
  if (unknown.length > 0) {
    const { rows } = await tx.execute<{ activity_id: string; people: string[] }>(
      gridRosterQuery(
        unknown,
        people.filter((p) => unknown.some((id) => !p.marks?.[id])).map((p) => p.personId),
      ),
    );
    for (const r of rows) lists.set(r.activity_id, new Set(r.people));
  }
  return new Map(
    people.map(({ personId, marks }) => [
      personId,
      activityIds.map((id) => marks?.[id] ?? (lists.get(id)?.has(personId) ? "unmarked" : null)),
    ]),
  );
}

/** The people of these groups now (P2.7e; ADR 0101: players, guests and leaders apart). */
export async function peopleOfGroups(tx: Tx, groupIds: readonly string[]): Promise<GroupPeople> {
  const people: GroupPeople = { players: new Set(), guests: new Set(), leaders: new Set() };
  if (groupIds.length === 0) return people;
  const { rows } = await tx.execute<{ person_id: string; part: boolean; player: boolean }>(sql`
    SELECT gm.person_id, bool_or(gm.participates) AS part,
      bool_or(gm.participates AND NOT gm.guest) AS player
    FROM public.group_memberships gm
    WHERE gm.group_id = ANY (${uuidArray(groupIds)}::uuid[])
      AND gm.valid_from <= now() AND (gm.valid_to IS NULL OR gm.valid_to > now())
    GROUP BY gm.person_id`);
  for (const r of rows) {
    people[r.player ? "players" : r.part ? "guests" : "leaders"].add(r.person_id);
  }
  return people;
}
