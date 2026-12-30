// SPDX-License-Identifier: AGPL-3.0-only
// The tables of the match calendars (P3.43 part A, ADR 0105): the addresses
// (the system's alone), the teams' links and what became of each match. A
// team's rows are found from the team (group_match_calendars_group_idx), the
// job's from the due index, and the entries from their calendar.

import { sql, type Tx } from "@laganda/db";
import type { MatchEntryState } from "@laganda/shared";

const date = (value: string | null): Date | null => (value ? new Date(value) : null);
const iso = (value: Date | null) => sql`${value?.toISOString() ?? null}::timestamptz`;
const uuids = (ids: readonly string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`;

// --- Addresses (in the system's transactions) ------------------------------------------

export interface SourceRow {
  id: string;
  sealed: string;
  etag: string | null;
  lastModified: string | null;
}

/** The address's row, made when nobody has it. */
export async function sourceOf(
  tx: Tx,
  hash: string,
  source: { id: string; sealed: string; nextFetchAt: Date },
): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    WITH made AS (
      INSERT INTO public.match_calendar_sources (id, address_sealed, address_hash, next_fetch_at)
      VALUES (${source.id}, ${source.sealed}, ${hash}, ${iso(source.nextFetchAt)})
      ON CONFLICT (address_hash) DO NOTHING RETURNING id)
    SELECT id FROM made
    UNION ALL SELECT id FROM public.match_calendar_sources WHERE address_hash = ${hash} LIMIT 1`);
  const found = rows[0]?.id;
  if (found) return found;
  // Made by another at the same moment: visible to the next statement.
  const again = await tx.execute<{ id: string }>(sql`
    SELECT id FROM public.match_calendar_sources WHERE address_hash = ${hash}`);
  return again.rows[0]!.id;
}

/** Those due, taken for as long as the lease lasts: two passes never read the same one. */
export async function claimDue(
  tx: Tx,
  options: { now: Date; limit: number; leaseMs: number },
): Promise<SourceRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    address_sealed: string;
    etag: string | null;
    last_modified: string | null;
  }>(sql`
    UPDATE public.match_calendar_sources s
    SET next_fetch_at = ${iso(new Date(options.now.getTime() + options.leaseMs))}
    WHERE s.id IN (
      SELECT id FROM public.match_calendar_sources
      WHERE followers > 0 AND next_fetch_at <= ${iso(options.now)}
      ORDER BY next_fetch_at LIMIT ${options.limit} FOR UPDATE SKIP LOCKED)
    RETURNING s.id, s.address_sealed, s.etag, s.last_modified`);
  return rows.map((r) => ({
    id: r.id,
    sealed: r.address_sealed,
    etag: r.etag,
    lastModified: r.last_modified,
  }));
}

/** The address behind a team's link, for a leader who asks. */
export async function sourceOfCalendar(
  tx: Tx,
  calendarId: string,
): Promise<{ id: string; sealed: string } | null> {
  const { rows } = await tx.execute<{ id: string; address_sealed: string }>(sql`
    SELECT s.id, s.address_sealed FROM public.group_match_calendars c
    JOIN public.match_calendar_sources s ON s.id = c.source_id WHERE c.id = ${calendarId}`);
  return rows[0] ? { id: rows[0].id, sealed: rows[0].address_sealed } : null;
}

/** Whether one of its teams has a match today or tomorrow, where the club is. */
export async function matchSoon(tx: Tx, sourceId: string, now: Date): Promise<boolean> {
  const { rows } = await tx.execute<{ soon: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM public.group_match_calendars c
      JOIN public.clubs k ON k.id = c.club_id
      JOIN public.match_calendar_entries e ON e.club_id = c.club_id AND e.calendar_id = c.id
        AND e.starts_at >= date_trunc('day', ${iso(now)} AT TIME ZONE k.time_zone)
          AT TIME ZONE k.time_zone
        AND e.starts_at < (date_trunc('day', ${iso(now)} AT TIME ZONE k.time_zone) + interval '2 days')
          AT TIME ZONE k.time_zone
      WHERE c.source_id = ${sourceId} AND e.state = 'linked') AS soon`);
  return rows[0]!.soon;
}

export async function sourceRead(
  tx: Tx,
  sourceId: string,
  values: { at: Date; nextAt: Date; etag: string | null; lastModified: string | null },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.match_calendar_sources
    SET last_fetched_at = ${iso(values.at)}, last_success_at = ${iso(values.at)}, failures = 0,
      last_error = NULL, next_fetch_at = ${iso(values.nextAt)}, etag = ${values.etag},
      last_modified = ${values.lastModified}
    WHERE id = ${sourceId}`);
}

/** Tried again in three hours; after two days of that every twelfth hour. */
export async function sourceFailed(
  tx: Tx,
  sourceId: string,
  values: { at: Date; code: string },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.match_calendar_sources
    SET last_fetched_at = ${iso(values.at)}, failures = failures + 1, last_error = ${values.code},
      next_fetch_at = ${iso(values.at)}
        + CASE WHEN failures < 16 THEN interval '3 hours' ELSE interval '12 hours' END
    WHERE id = ${sourceId}`);
}

/** Addresses saved for a link that never came to be. */
export async function clearUnused(tx: Tx, before: Date): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.match_calendar_sources
    WHERE followers = 0 AND created_at < ${iso(before)}`);
}

// --- The teams' links --------------------------------------------------------------------

export interface CalendarRow {
  id: string;
  clubId: string;
  groupId: string;
  host: string;
  teamName: string;
  checkedAt: Date | null;
  askedAt: Date | null;
  failingSince: Date | null;
  notUnderstood: number;
  createdBy: string;
}

type CalendarDb = {
  id: string;
  club_id: string;
  group_id: string;
  host: string;
  team_name: string;
  checked_at: string | null;
  asked_at: string | null;
  failing_since: string | null;
  not_understood: number;
  created_by_person_id: string;
};

const CALENDAR = sql`
  c.id, c.club_id, c.group_id, c.host, c.team_name, c.checked_at::text AS checked_at,
  c.asked_at::text AS asked_at, c.failing_since::text AS failing_since, c.not_understood,
  c.created_by_person_id`;

const calendarRow = (r: CalendarDb): CalendarRow => ({
  id: r.id,
  clubId: r.club_id,
  groupId: r.group_id,
  host: r.host,
  teamName: r.team_name,
  checkedAt: date(r.checked_at),
  askedAt: date(r.asked_at),
  failingSince: date(r.failing_since),
  notUnderstood: r.not_understood,
  createdBy: r.created_by_person_id,
});

export async function calendarsOfGroup(tx: Tx, clubId: string, groupId: string) {
  const { rows } = await tx.execute<CalendarDb>(sql`
    SELECT ${CALENDAR} FROM public.group_match_calendars c
    WHERE c.club_id = ${clubId} AND c.group_id = ${groupId} ORDER BY c.id`);
  return rows.map(calendarRow);
}

/** One link, held until the transaction ends: checks and decisions come one after the other. */
export async function lockCalendar(
  tx: Tx,
  calendarId: string,
  groupId?: string,
): Promise<CalendarRow | null> {
  const { rows } = await tx.execute<CalendarDb>(sql`
    SELECT ${CALENDAR} FROM public.group_match_calendars c
    WHERE c.id = ${calendarId} ${groupId ? sql`AND c.group_id = ${groupId}` : sql``} FOR UPDATE`);
  return rows[0] ? calendarRow(rows[0]) : null;
}

/** The team is locked, so that two links at once do not pass the limit. */
export async function lockGroup(tx: Tx, clubId: string, groupId: string): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`match_calendars:${clubId}:${groupId}`}, 0))`,
  );
}

export async function insertCalendar(
  tx: Tx,
  values: {
    id: string;
    clubId: string;
    groupId: string;
    sourceId: string;
    host: string;
    teamName: string;
    checkedAt: Date;
    notUnderstood: number;
    createdBy: string;
  },
): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    INSERT INTO public.group_match_calendars (id, club_id, group_id, source_id, host, team_name,
      checked_at, not_understood, created_by_person_id)
    VALUES (${values.id}, ${values.clubId}, ${values.groupId}, ${values.sourceId}, ${values.host},
      ${values.teamName}, ${iso(values.checkedAt)}, ${values.notUnderstood}, ${values.createdBy})
    ON CONFLICT (group_id, source_id) DO NOTHING RETURNING id`);
  return rows.length > 0;
}

export async function deleteCalendar(tx: Tx, calendarId: string): Promise<void> {
  await tx.execute(sql`DELETE FROM public.group_match_calendars WHERE id = ${calendarId}`);
}

export async function calendarChecked(
  tx: Tx,
  calendarId: string,
  values: { at: Date; notUnderstood: number },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.group_match_calendars
    SET checked_at = ${iso(values.at)}, not_understood = ${values.notUnderstood},
      failing_since = NULL, failing_told_at = NULL, last_error = NULL
    WHERE id = ${calendarId}`);
}

/** Nothing new since the last time (304), for every team that follows the address. */
export async function allChecked(tx: Tx, sourceId: string, at: Date): Promise<void> {
  await tx.execute(sql`
    UPDATE public.group_match_calendars
    SET checked_at = ${iso(at)}, failing_since = NULL, failing_told_at = NULL, last_error = NULL
    WHERE source_id = ${sourceId}`);
}

export async function asked(tx: Tx, calendarId: string, at: Date): Promise<void> {
  await tx.execute(sql`
    UPDATE public.group_match_calendars SET asked_at = ${iso(at)} WHERE id = ${calendarId}`);
}

/**
 * A check failed, for one link or for all that follow an address. Returns
 * those whose leaders are to be told now: failing since `tellBefore`, once.
 */
export async function calendarsFailed(
  tx: Tx,
  of: { sourceId: string } | { calendarId: string },
  values: { at: Date; code: string; tellBefore: Date },
): Promise<{ id: string; clubId: string }[]> {
  const which = "sourceId" in of ? sql`c.source_id = ${of.sourceId}` : sql`c.id = ${of.calendarId}`;
  const { rows } = await tx.execute<{ id: string; club_id: string; tell: boolean }>(sql`
    WITH before AS (
      SELECT c.id, coalesce(c.failing_since, ${iso(values.at)}) <= ${iso(values.tellBefore)}
        AND c.failing_told_at IS NULL AS tell
      FROM public.group_match_calendars c WHERE ${which} FOR UPDATE)
    UPDATE public.group_match_calendars c
    SET failing_since = coalesce(c.failing_since, ${iso(values.at)}), last_error = ${values.code},
      failing_told_at = CASE WHEN b.tell THEN ${iso(values.at)} ELSE c.failing_told_at END
    FROM before b WHERE c.id = b.id
    RETURNING c.id, c.club_id, b.tell`);
  return rows.filter((r) => r.tell).map((r) => ({ id: r.id, clubId: r.club_id }));
}

/** The teams that follow an address and are in use, club by club. */
export async function followersOf(
  tx: Tx,
  sourceId: string,
): Promise<{ id: string; clubId: string }[]> {
  const { rows } = await tx.execute<{ id: string; club_id: string }>(sql`
    SELECT c.id, c.club_id FROM public.group_match_calendars c
    JOIN public.clubs k ON k.id = c.club_id AND k.status = 'active'
    WHERE c.source_id = ${sourceId} ORDER BY c.club_id, c.id`);
  return rows.map((r) => ({ id: r.id, clubId: r.club_id }));
}

export interface ClubCalendarRow extends CalendarRow {
  groupName: string;
  coming: number;
}

/** The club's teams with a link, by ID (keyset). */
export async function calendarsOfClub(
  tx: Tx,
  clubId: string,
  page: { cursor: string | null; limit: number; now: Date },
): Promise<ClubCalendarRow[]> {
  const { rows } = await tx.execute<CalendarDb & { group_name: string; coming: number }>(sql`
    SELECT ${CALENDAR}, g.name AS group_name,
      (SELECT count(*)::int FROM public.match_calendar_entries e
       WHERE e.club_id = c.club_id AND e.calendar_id = c.id AND e.state = 'linked'
         AND e.starts_at > ${iso(page.now)}) AS coming
    FROM public.group_match_calendars c
    JOIN public.groups g ON g.club_id = c.club_id AND g.id = c.group_id
    WHERE c.club_id = ${clubId} ${page.cursor ? sql`AND c.id > ${page.cursor}` : sql``}
    ORDER BY c.id LIMIT ${page.limit}`);
  return rows.map((r) => ({ ...calendarRow(r), groupName: r.group_name, coming: r.coming }));
}

// --- The matches --------------------------------------------------------------------------

export interface EntryValues {
  key: string;
  link: string | null;
  home: string;
  away: string;
  startsAt: Date;
  endsAt: Date;
  place: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface EntryRow extends EntryValues {
  id: string;
  calendarId: string;
  state: MatchEntryState;
  waitingFor: "same_day" | "begun" | null;
  activityId: string | null;
  missingSince: Date | null;
  keptAt: Date | null;
  movedAt: Date | null;
  previousStartsAt: Date | null;
  previousPlace: string | null;
}

type EntryDb = {
  id: string;
  calendar_id: string;
  uid_hash: string;
  link: string | null;
  state: MatchEntryState;
  waiting_for: "same_day" | "begun" | null;
  activity_id: string | null;
  home: string;
  away: string;
  starts_at: string;
  ends_at: string;
  place: string | null;
  latitude: number | null;
  longitude: number | null;
  missing_since: string | null;
  kept_at: string | null;
  moved_at: string | null;
  previous_starts_at: string | null;
  previous_place: string | null;
};

const ENTRY = sql`
  e.id, e.calendar_id, e.uid_hash, e.link, e.state, e.waiting_for, e.activity_id, e.home, e.away,
  e.starts_at::text AS starts_at, e.ends_at::text AS ends_at, e.place, e.latitude, e.longitude,
  e.missing_since::text AS missing_since, e.kept_at::text AS kept_at, e.moved_at::text AS moved_at,
  e.previous_starts_at::text AS previous_starts_at, e.previous_place`;

const entryRow = (r: EntryDb): EntryRow => ({
  id: r.id,
  calendarId: r.calendar_id,
  key: r.uid_hash,
  link: r.link,
  state: r.state,
  waitingFor: r.waiting_for,
  activityId: r.activity_id,
  home: r.home,
  away: r.away,
  startsAt: new Date(r.starts_at),
  endsAt: new Date(r.ends_at),
  place: r.place,
  latitude: r.latitude,
  longitude: r.longitude,
  missingSince: date(r.missing_since),
  keptAt: date(r.kept_at),
  movedAt: date(r.moved_at),
  previousStartsAt: date(r.previous_starts_at),
  previousPlace: r.previous_place,
});

export async function entriesOf(tx: Tx, clubId: string, calendarId: string): Promise<EntryRow[]> {
  const { rows } = await tx.execute<EntryDb>(sql`
    SELECT ${ENTRY} FROM public.match_calendar_entries e
    WHERE e.club_id = ${clubId} AND e.calendar_id = ${calendarId} ORDER BY e.starts_at, e.id`);
  return rows.map(entryRow);
}

/** What has not ended of these links' matches, the first ones first. */
export async function comingEntries(
  tx: Tx,
  clubId: string,
  calendarIds: readonly string[],
  now: Date,
  limit: number,
): Promise<EntryRow[]> {
  if (calendarIds.length === 0) return [];
  const { rows } = await tx.execute<EntryDb>(sql`
    SELECT ${ENTRY} FROM public.match_calendar_entries e
    WHERE e.club_id = ${clubId} AND e.calendar_id = ANY (${uuids(calendarIds)})
      AND e.ends_at > ${iso(now)}
    ORDER BY e.starts_at, e.id LIMIT ${limit}`);
  return rows.map(entryRow);
}

export async function lockEntry(
  tx: Tx,
  calendarId: string,
  entryId: string,
): Promise<EntryRow | null> {
  const { rows } = await tx.execute<EntryDb>(sql`
    SELECT ${ENTRY} FROM public.match_calendar_entries e
    WHERE e.id = ${entryId} AND e.calendar_id = ${calendarId} FOR UPDATE`);
  return rows[0] ? entryRow(rows[0]) : null;
}

/** An activity's entry, with the host its calendar is shown as. */
export async function entryOfActivity(
  tx: Tx,
  activityId: string,
): Promise<(EntryRow & { groupId: string; host: string }) | null> {
  const { rows } = await tx.execute<EntryDb & { group_id: string; host: string }>(sql`
    SELECT ${ENTRY}, c.group_id, c.host FROM public.match_calendar_entries e
    JOIN public.group_match_calendars c ON c.id = e.calendar_id
    WHERE e.activity_id = ${activityId}`);
  const r = rows[0];
  return r ? { ...entryRow(r), groupId: r.group_id, host: r.host } : null;
}

export interface KnownElsewhere {
  key: string;
  link: string | null;
}

/**
 * Matches that the team has from another of its links, and entries that the
 * team's own matches (joint ones too) follow already.
 */
export async function knownElsewhere(
  tx: Tx,
  of: {
    clubId: string;
    groupId: string;
    calendarId: string | null;
    activityIds: readonly string[];
  },
): Promise<KnownElsewhere[]> {
  const { rows } = await tx.execute<{ uid_hash: string; link: string | null }>(sql`
    SELECT e.uid_hash, e.link FROM public.group_match_calendars c
    JOIN public.match_calendar_entries e ON e.club_id = c.club_id AND e.calendar_id = c.id
    WHERE c.club_id = ${of.clubId} AND c.group_id = ${of.groupId}
      AND c.id IS DISTINCT FROM ${of.calendarId}::uuid
    UNION ALL
    SELECT e.uid_hash, e.link FROM public.match_calendar_entries e
    WHERE e.activity_id = ANY (${uuids(of.activityIds)})
      AND e.calendar_id IS DISTINCT FROM ${of.calendarId}::uuid`);
  return rows.map((r) => ({ key: r.uid_hash, link: r.link }));
}

/** The linked ones among these activities. */
export async function linkedAmong(tx: Tx, activityIds: readonly string[]): Promise<Set<string>> {
  if (activityIds.length === 0) return new Set();
  const { rows } = await tx.execute<{ activity_id: string }>(sql`
    SELECT activity_id FROM public.match_calendar_entries
    WHERE activity_id = ANY (${uuids(activityIds)})`);
  return new Set(rows.map((r) => r.activity_id));
}

export interface NewEntry extends EntryValues {
  state: MatchEntryState;
  waitingFor: "same_day" | "begun" | null;
  activityId: string | null;
}

/** New matches in one statement, however many; returns their IDs by key. */
export async function insertEntries(
  tx: Tx,
  clubId: string,
  calendarId: string,
  entries: readonly NewEntry[],
): Promise<Map<string, string>> {
  if (entries.length === 0) return new Map();
  const { rows } = await tx.execute<{ id: string; uid_hash: string }>(sql`
    INSERT INTO public.match_calendar_entries (club_id, calendar_id, uid_hash, link, state,
      waiting_for, activity_id, home, away, starts_at, ends_at, place, latitude, longitude)
    SELECT ${clubId}::uuid, ${calendarId}::uuid, r.key, r.link, r.state, r."waitingFor",
      r."activityId", r.home, r.away, r."startsAt", r."endsAt", r.place, r.latitude, r.longitude
    FROM jsonb_to_recordset(${JSON.stringify(entries)}::jsonb) AS r(key text, link text, state text,
      "waitingFor" text, "activityId" uuid, home text, away text, "startsAt" timestamptz,
      "endsAt" timestamptz, place text, latitude double precision, longitude double precision)
    RETURNING id, uid_hash`);
  return new Map(rows.map((r) => [r.uid_hash, r.id]));
}

/** An entry as it is now, all of it. */
export async function saveEntry(tx: Tx, e: EntryRow): Promise<void> {
  await tx.execute(sql`
    UPDATE public.match_calendar_entries SET uid_hash = ${e.key}, link = ${e.link},
      state = ${e.state}, waiting_for = ${e.waitingFor}, activity_id = ${e.activityId}::uuid,
      home = ${e.home}, away = ${e.away}, starts_at = ${iso(e.startsAt)}, ends_at = ${iso(e.endsAt)},
      place = ${e.place}, latitude = ${e.latitude}, longitude = ${e.longitude},
      missing_since = ${iso(e.missingSince)}, kept_at = ${iso(e.keptAt)}, moved_at = ${iso(e.movedAt)},
      previous_starts_at = ${iso(e.previousStartsAt)}, previous_place = ${e.previousPlace}
    WHERE id = ${e.id}`);
}

export async function deleteEntries(tx: Tx, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx.execute(sql`DELETE FROM public.match_calendar_entries WHERE id = ANY (${uuids(ids)})`);
}

/** Gone from the calendar since now. Cancelled ones raise no question. */
export async function markMissing(
  tx: Tx,
  ids: readonly string[],
  at: Date,
  settled: boolean,
): Promise<void> {
  if (ids.length === 0) return;
  await tx.execute(sql`
    UPDATE public.match_calendar_entries
    SET missing_since = ${iso(at)}, kept_at = ${iso(settled ? at : null)}
    WHERE id = ANY (${uuids(ids)})`);
}

/** Activities that are about to be deleted: their matches stay out. */
export async function letGo(tx: Tx, activityIds: readonly string[]): Promise<void> {
  await tx.execute(sql`
    UPDATE public.match_calendar_entries
    SET state = 'left_out', activity_id = NULL, missing_since = NULL, kept_at = NULL
    WHERE activity_id = ANY (${uuids(activityIds)})`);
}
