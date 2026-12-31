// SPDX-License-Identifier: AGPL-3.0-only
// Facility booking's queries (P3.15 part A, ADR 0079). The module owns the
// booking_* tables and bookings; it reads (never writes) the names of
// places, groups and the club's time zone. People by ID only.
import { type SQL, sql, type Tx } from "@laganda/db";
import {
  type BookingHours,
  type BookingPurpose,
  type BookingRenterKind,
  type BookingRequestStatus,
  type BookingSpace,
  type BookingStatus,
  type BookingTakenBy,
} from "@laganda/shared";

const array = (values: readonly (string | number)[]) => `{${values.join(",")}}`;

// --- Places --------------------------------------------------------------------

export interface PlaceSettings {
  active: boolean;
  unitCount: number;
  slotMinutes: number;
  maxDaysAhead: number;
  minHoursBefore: number;
  bufferMinutes: number;
  freeCancelDays: number;
  directFor: string;
  directWeekdays: number[];
  membersMayRent: boolean;
}

export interface PlaceRow extends PlaceSettings {
  id: string;
  locationId: string;
  name: string;
  /** Turned on, and its location is in use. */
  open: boolean;
  timeZone: string;
  country: string;
  /** Those that can be booked, in order. */
  spaces: PlaceSpace[];
  hours: BookingHours;
  /** The connection whose system decides about the place (part D); null: the club does. */
  connectionId: string | null;
}

/** `externalRef`: which space of the outside system it is (part D). */
export type PlaceSpace = BookingSpace & { externalRef: string | null };

type PlaceDb = {
  id: string;
  location_id: string;
  name: string;
  active: boolean;
  archived: boolean;
  time_zone: string;
  country: string;
  unit_count: number;
  slot_minutes: number;
  max_days_ahead: number;
  min_hours_before: number;
  buffer_minutes: number;
  free_cancel_days: number;
  direct_for: string;
  direct_weekdays: number[];
  members_may_rent: boolean;
  connection_id: string | null;
  spaces: PlaceSpace[];
  weekly: BookingHours["weekly"];
  dates: BookingHours["dates"];
};

const toPlace = (r: PlaceDb): PlaceRow => ({
  id: r.id,
  locationId: r.location_id,
  name: r.name,
  active: r.active,
  open: r.active && !r.archived,
  timeZone: r.time_zone,
  country: r.country,
  unitCount: r.unit_count,
  slotMinutes: r.slot_minutes,
  maxDaysAhead: r.max_days_ahead,
  minHoursBefore: r.min_hours_before,
  bufferMinutes: r.buffer_minutes,
  freeCancelDays: r.free_cancel_days,
  directFor: r.direct_for,
  directWeekdays: r.direct_weekdays,
  membersMayRent: r.members_may_rent,
  spaces: r.spaces,
  hours: { weekly: r.weekly, dates: r.dates },
  connectionId: r.connection_id,
});

/** Places with their spaces and hours, one statement. */
export async function places(tx: Tx, clubId: string, where: SQL): Promise<PlaceRow[]> {
  const { rows } = await tx.execute<PlaceDb>(sql`
    SELECT p.id, p.location_id, l.name, p.active, l.archived_at IS NOT NULL AS archived,
      c.time_zone, c.country, p.unit_count, p.slot_minutes, p.max_days_ahead, p.min_hours_before,
      p.buffer_minutes, p.free_cancel_days, p.direct_for, to_jsonb(p.direct_weekdays) AS direct_weekdays,
      p.members_may_rent, p.connection_id,
      coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'units', s.units,
          'externalRef', s.external_ref) ORDER BY s.sort_order, s.id)
        FROM public.booking_spaces s WHERE s.place_id = p.id AND s.archived_at IS NULL), '[]') AS spaces,
      coalesce((SELECT jsonb_agg(jsonb_build_object('weekday', h.weekday,
          'opens', left(h.opens::text, 5), 'closes', left(h.closes::text, 5)) ORDER BY h.weekday)
        FROM public.booking_hours h WHERE h.place_id = p.id AND h.weekday IS NOT NULL
          AND h.opens IS NOT NULL), '[]') AS weekly,
      coalesce((SELECT jsonb_agg(jsonb_build_object('date', h.on_date,
          'opens', left(h.opens::text, 5), 'closes', left(h.closes::text, 5)) ORDER BY h.on_date)
        FROM public.booking_hours h WHERE h.place_id = p.id AND h.on_date IS NOT NULL), '[]') AS dates
    FROM public.booking_places p
    JOIN public.locations l ON l.id = p.location_id
    JOIN public.clubs c ON c.id = p.club_id
    WHERE p.club_id = ${clubId} AND ${where}
    ORDER BY lower(l.name), p.id LIMIT 200`);
  return rows.map(toPlace);
}

export const openPlaces = (tx: Tx, clubId: string) =>
  places(tx, clubId, sql`p.active AND l.archived_at IS NULL`);
export const placeById = async (tx: Tx, clubId: string, id: string) =>
  (await places(tx, clubId, sql`p.id = ${id}`))[0] ?? null;
export const placeOfLocation = async (tx: Tx, clubId: string, locationId: string) =>
  (await places(tx, clubId, sql`p.location_id = ${locationId}`))[0] ?? null;
/** The bookable places at these locations, turned off ones too. */
export const placesOfLocations = (tx: Tx, clubId: string, locationIds: readonly string[]) =>
  places(tx, clubId, sql`p.location_id = ANY (${array(locationIds)}::uuid[])`);
export const placeOfSpace = async (tx: Tx, clubId: string, spaceId: string) =>
  (
    await places(
      tx,
      clubId,
      sql`p.id = (SELECT s.place_id FROM public.booking_spaces s
        WHERE s.id = ${spaceId} AND s.archived_at IS NULL)`,
    )
  )[0] ?? null;

/**
 * One writer of a place's bookings at a time: whoever comes second waits and
 * then sees what the first booked. The exclusion constraint holds without it.
 */
export async function lockPlace(
  tx: Tx,
  clubId: string,
  by: { id: string } | { spaceId: string },
): Promise<void> {
  await tx.execute(sql`
    SELECT id FROM public.booking_places WHERE club_id = ${clubId} AND id = ${
      "id" in by
        ? sql`${by.id}::uuid`
        : sql`(SELECT place_id FROM public.booking_spaces WHERE id = ${by.spaceId}::uuid)`
    } FOR NO KEY UPDATE`);
}

/** Whom the caller plans activities for: every group, or these and those under the owned ones. */
export type BookableGroups = "all" | { groupIds: readonly string[]; ownedIds: readonly string[] };

/** The groups in use the caller books for, by name (names only). */
export async function bookableGroups(
  tx: Tx,
  clubId: string,
  which: BookableGroups,
): Promise<{ id: string; name: string }[]> {
  if (which !== "all" && which.groupIds.length + which.ownedIds.length === 0) return [];
  const { rows } = await tx.execute<{ id: string; name: string }>(sql`
    SELECT g.id, g.name FROM public.groups g
    WHERE g.club_id = ${clubId} AND g.archived_at IS NULL AND ${
      which === "all"
        ? sql`true`
        : sql`(g.id = ANY (${array([...which.groupIds, ...which.ownedIds])}::uuid[])
            OR EXISTS (SELECT 1 FROM public.group_ancestors a WHERE a.group_id = g.id
              AND a.ancestor_id = ANY (${array(which.ownedIds)}::uuid[])))`
    }
    ORDER BY lower(g.name), g.id LIMIT 200`);
  return rows;
}

/** Whether a group is the club's and not archived. */
export async function groupInUse(tx: Tx, clubId: string, id: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.groups WHERE id = ${id} AND club_id = ${clubId} AND archived_at IS NULL`);
  return rows.length > 0;
}

export async function insertPlace(
  tx: Tx,
  clubId: string,
  id: string,
  locationId: string,
  s: PlaceSettings,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.booking_places (id, club_id, location_id, active, unit_count, slot_minutes,
      max_days_ahead, min_hours_before, buffer_minutes, free_cancel_days, direct_for,
      direct_weekdays, members_may_rent)
    VALUES (${id}, ${clubId}, ${locationId}, ${s.active}, ${s.unitCount}, ${s.slotMinutes},
      ${s.maxDaysAhead}, ${s.minHoursBefore}, ${s.bufferMinutes}, ${s.freeCancelDays},
      ${s.directFor}, ${array(s.directWeekdays)}::smallint[], ${s.membersMayRent})`);
}

export async function updatePlace(tx: Tx, id: string, s: PlaceSettings): Promise<void> {
  await tx.execute(sql`
    UPDATE public.booking_places SET active = ${s.active}, unit_count = ${s.unitCount},
      slot_minutes = ${s.slotMinutes}, max_days_ahead = ${s.maxDaysAhead},
      min_hours_before = ${s.minHoursBefore}, buffer_minutes = ${s.bufferMinutes},
      free_cancel_days = ${s.freeCancelDays}, direct_for = ${s.directFor},
      direct_weekdays = ${array(s.directWeekdays)}::smallint[],
      members_may_rent = ${s.membersMayRent}
    WHERE id = ${id}`);
}

export async function archiveSpaces(tx: Tx, ids: readonly string[]): Promise<void> {
  await tx.execute(sql`
    UPDATE public.booking_spaces SET archived_at = now() WHERE id = ANY (${array(ids)}::uuid[])`);
}

export interface SpaceWrite {
  id: string;
  name: string;
  units: number[];
  sortOrder: number;
}

export async function insertSpaces(
  tx: Tx,
  clubId: string,
  placeId: string,
  spaces: readonly SpaceWrite[],
): Promise<void> {
  if (spaces.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.booking_spaces (id, club_id, place_id, name, units, sort_order)
    SELECT x.id, ${clubId}, ${placeId}, x.name, ARRAY(SELECT jsonb_array_elements_text(x.units)::smallint),
      x."sortOrder"
    FROM jsonb_to_recordset(${JSON.stringify(spaces)}::jsonb)
      AS x(id uuid, name text, units jsonb, "sortOrder" integer)`);
}

/** Changes the spaces that differ. */
export async function updateSpaces(tx: Tx, spaces: readonly SpaceWrite[]): Promise<void> {
  if (spaces.length === 0) return;
  await tx.execute(sql`
    UPDATE public.booking_spaces s SET name = x.name, sort_order = x."sortOrder",
      units = ARRAY(SELECT jsonb_array_elements_text(x.units)::smallint)
    FROM jsonb_to_recordset(${JSON.stringify(spaces)}::jsonb)
      AS x(id uuid, name text, units jsonb, "sortOrder" integer)
    WHERE s.id = x.id AND (s.name, s.sort_order, to_jsonb(s.units)) IS DISTINCT FROM
      (x.name, x."sortOrder", x.units)`);
}

/** The opening hours as given; rows that are the same are left alone. */
export async function replaceHours(
  tx: Tx,
  clubId: string,
  placeId: string,
  hours: BookingHours,
): Promise<void> {
  const rows = JSON.stringify([
    ...hours.weekly.map((h) => ({ ...h, date: null })),
    ...hours.dates.map((h) => ({ ...h, weekday: null })),
  ]);
  const wanted = sql`jsonb_to_recordset(${rows}::jsonb) AS x(weekday smallint, date date, opens time, closes time)`;
  const same = sql`h.weekday IS NOT DISTINCT FROM x.weekday AND h.on_date IS NOT DISTINCT FROM x.date
    AND h.opens IS NOT DISTINCT FROM x.opens AND h.closes IS NOT DISTINCT FROM x.closes`;
  await tx.execute(sql`
    DELETE FROM public.booking_hours h WHERE h.place_id = ${placeId}
      AND NOT EXISTS (SELECT 1 FROM ${wanted} WHERE ${same})`);
  await tx.execute(sql`
    INSERT INTO public.booking_hours (club_id, place_id, weekday, on_date, opens, closes)
    SELECT ${clubId}, ${placeId}, x.weekday, x.date, x.opens, x.closes FROM ${wanted}
    WHERE NOT EXISTS (SELECT 1 FROM public.booking_hours h WHERE h.place_id = ${placeId} AND ${same})`);
}

/** Coming times booked or asked for per space of a place, counted to 100 each. */
export async function upcomingBySpace(
  tx: Tx,
  placeId: string,
  now: Date,
): Promise<Map<string, number>> {
  const { rows } = await tx.execute<{ id: string; n: number }>(sql`
    SELECT s.id, (SELECT count(*)::int FROM (
        SELECT 1 FROM public.bookings b WHERE b.space_id = s.id AND b.starts_at > ${now.toISOString()}::timestamptz
          AND b.status IN ('requested', 'confirmed') LIMIT 100) x) AS n
    FROM public.booking_spaces s WHERE s.place_id = ${placeId} AND s.archived_at IS NULL`);
  return new Map(rows.map((r) => [r.id, r.n]));
}

/** Those of the activities that have a booking or have asked for one. */
export async function bookedActivities(tx: Tx, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { rows } = await tx.execute<{ activity_id: string }>(sql`
    SELECT activity_id FROM public.bookings
    WHERE activity_id = ANY (${array(ids)}::uuid[]) AND status IN ('requested', 'confirmed')`);
  return new Set(rows.map((r) => r.activity_id));
}

/** Requests of the club that wait, counted to 100. */
export async function waitingCount(tx: Tx, clubId: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM (SELECT 1 FROM public.booking_requests
      WHERE club_id = ${clubId} AND status = 'requested' LIMIT 100) x`);
  return rows[0]!.n;
}

// --- The calendar --------------------------------------------------------------

export interface CalendarRow {
  id: string;
  /** Null: not the club's (part D). */
  requestId: string | null;
  activityId: string | null;
  space: BookingSpace;
  startsAt: Date;
  endsAt: Date;
  status: BookingStatus;
  purpose: BookingPurpose;
  takenBy: BookingTakenBy;
  requestedByPersonId: string | null;
  renterPersonId: string | null;
}

type TakenByDb = {
  /** `external`: no request, an outside system says so (part D). */
  renter_kind: BookingRenterKind | "external";
  group_id: string | null;
  group_name: string | null;
};
const takenBy = (r: TakenByDb): BookingTakenBy => ({
  kind: r.renter_kind,
  groupId: r.group_id,
  groupName: r.group_name,
});

/**
 * A place's bookings in a range, by bookings_place_idx (a booking lasts at
 * most a week), and what an outside system says is busy (part D, by
 * bookings_external_idx), apart from what the club's own already covers.
 */
export async function calendar(
  tx: Tx,
  placeId: string,
  range: { from: Date; to: Date },
): Promise<CalendarRow[]> {
  const within = sql`b.starts_at < ${range.to.toISOString()}::timestamptz
    AND b.starts_at > ${range.from.toISOString()}::timestamptz - interval '7 days'
    AND b.ends_at > ${range.from.toISOString()}::timestamptz`;
  const { rows } = await tx.execute<
    TakenByDb & {
      id: string;
      request_id: string | null;
      activity_id: string | null;
      space: BookingSpace;
      starts_at: string;
      ends_at: string;
      status: BookingStatus;
      purpose: BookingPurpose;
      requested_by_person_id: string | null;
      renter_person_id: string | null;
    }
  >(sql`
    SELECT b.id, b.request_id, b.activity_id, b.starts_at, b.ends_at,
      CASE WHEN b.status = 'external' THEN 'confirmed' ELSE b.status END AS status,
      jsonb_build_object('id', s.id, 'name', s.name, 'units', s.units) AS space,
      coalesce(r.purpose, 'other') AS purpose, coalesce(r.renter_kind, 'external') AS renter_kind,
      r.group_id, g.name AS group_name, r.requested_by_person_id, r.renter_person_id
    FROM (
      SELECT * FROM public.bookings b
      WHERE b.place_id = ${placeId} AND b.status IN ('requested', 'confirmed') AND ${within}
      UNION ALL
      SELECT * FROM public.bookings b
      WHERE b.place_id = ${placeId} AND b.status = 'external' AND ${within}
        AND EXISTS (SELECT 1 FROM public.booking_occupancies o WHERE o.booking_id = b.id)) b
    LEFT JOIN public.booking_requests r ON r.id = b.request_id
    JOIN public.booking_spaces s ON s.id = b.space_id
    LEFT JOIN public.groups g ON g.id = r.group_id
    ORDER BY b.starts_at, s.sort_order, b.id`);
  return rows.map((r) => ({
    id: r.id,
    requestId: r.request_id,
    activityId: r.activity_id,
    space: r.space,
    startsAt: new Date(r.starts_at),
    endsAt: new Date(r.ends_at),
    status: r.status,
    purpose: r.purpose,
    takenBy: takenBy(r),
    requestedByPersonId: r.requested_by_person_id,
    renterPersonId: r.renter_person_id,
  }));
}

// --- Free and taken ---------------------------------------------------------------

export interface CollisionRow {
  /** The index of the time that is taken. */
  index: number;
  /** The activity that has the time, if one does. */
  activityId: string | null;
  startsAt: Date;
  endsAt: Date;
  spaceName: string;
  takenBy: BookingTakenBy;
}

/** At most this many bookings are named per time that is taken. */
const COLLISIONS_SHOWN = 10;
/** A booking is at most a week (bookings_times), and its buffer a few hours on each side. */
const OCCUPANCY_DAYS = 8;
const latestEnd = (end: Date) => new Date(end.getTime() + OCCUPANCY_DAYS * 86_400_000);

export interface WantedTime {
  placeId: string;
  units: readonly number[];
  startsAt: Date;
  endsAt: Date;
}

/**
 * What is booked at each of the times on any of its units: per time and unit
 * the bookings that end from its start to the longest one can after its end
 * (OCCUPANCY_DAYS), by index. The cost follows the times asked for, not the
 * place's bookings.
 */
export async function collisions(tx: Tx, wanted: readonly WantedTime[]): Promise<CollisionRow[]> {
  if (wanted.length === 0) return [];
  const { rows } = await tx.execute<
    TakenByDb & {
      n: number;
      activity_id: string | null;
      starts_at: string;
      ends_at: string;
      space_name: string;
    }
  >(sql`
    SELECT t.n, b.activity_id, b.starts_at, b.ends_at, s.name AS space_name,
      coalesce(r.renter_kind, 'external') AS renter_kind, r.group_id, g.name AS group_name
    FROM jsonb_to_recordset(${JSON.stringify(
      wanted.map((w, n) => ({
        n,
        place: w.placeId,
        units: w.units,
        s: w.startsAt,
        e: w.endsAt,
        latest: latestEnd(w.endsAt),
      })),
    )}::jsonb) AS t(n integer, place uuid, units smallint[], s timestamptz, e timestamptz,
      latest timestamptz)
    CROSS JOIN LATERAL (
      SELECT DISTINCT taken.booking_id FROM (
        -- With every bound a plain column: arithmetic here would not be an
        -- index condition under row-level security. All the units in one scan,
        -- which reads a page that several of them are on only once. Bookings of
        -- a unit never overlap, so there are few rows however many are booked.
        SELECT o.booking_id FROM public.booking_occupancies o
        WHERE o.place_id = t.place AND o.unit = ANY (t.units)
          AND o.ends_at > t.s AND o.starts_at < t.e
          AND o.ends_at < t.latest
        LIMIT ${COLLISIONS_SHOWN} * cardinality(t.units)) taken
      LIMIT ${COLLISIONS_SHOWN}) o
    JOIN public.bookings b ON b.id = o.booking_id
    LEFT JOIN public.booking_requests r ON r.id = b.request_id
    JOIN public.booking_spaces s ON s.id = b.space_id
    LEFT JOIN public.groups g ON g.id = r.group_id
    ORDER BY t.n, b.starts_at, b.id`);
  return rows.map((r) => ({
    index: r.n,
    activityId: r.activity_id,
    startsAt: new Date(r.starts_at),
    endsAt: new Date(r.ends_at),
    spaceName: r.space_name,
    takenBy: takenBy(r),
  }));
}

/** Every unit that is taken during a day, buffers included. */
export async function busy(
  tx: Tx,
  placeId: string,
  unitCount: number,
  range: { from: Date; to: Date },
  /** Activities that are being moved: their bookings are not in the way. */
  ownActivities: readonly string[] = [],
): Promise<{ unit: number; startsAt: Date; endsAt: Date }[]> {
  const { rows } = await tx.execute<{ unit: number; s: string; e: string }>(sql`
    SELECT unit, starts_at AS s, ends_at AS e FROM public.booking_occupancies
    WHERE place_id = ${placeId}
      AND unit = ANY (${array(Array.from({ length: unitCount }, (_, i) => i + 1))}::smallint[])
      AND ends_at > ${range.from.toISOString()}::timestamptz
      AND starts_at < ${range.to.toISOString()}::timestamptz
      AND ends_at < ${latestEnd(range.to).toISOString()}::timestamptz
      ${
        ownActivities.length > 0
          ? sql`AND booking_id NOT IN (SELECT id FROM public.bookings
              WHERE activity_id = ANY (${array(ownActivities)}::uuid[]))`
          : sql``
      }`);
  return rows.map((r) => ({ unit: r.unit, startsAt: new Date(r.s), endsAt: new Date(r.e) }));
}

/**
 * Books times: their units are taken. The exclusion constraint refuses one
 * that overlaps a confirmed booking (booking_occupancies_free).
 */
export async function confirm(
  tx: Tx,
  bookingIds: readonly string[],
  bufferMinutes: number,
): Promise<void> {
  const ids = array(bookingIds);
  await tx.execute(sql`
    UPDATE public.bookings SET status = 'confirmed' WHERE id = ANY (${ids}::uuid[])`);
  await occupy(tx, bookingIds, bufferMinutes);
}

/** Takes the units of confirmed bookings; `booking_occupancies_free` as for confirm. */
export async function occupy(
  tx: Tx,
  bookingIds: readonly string[],
  bufferMinutes: number,
): Promise<void> {
  const ids = array(bookingIds);
  await tx.execute(sql`
    INSERT INTO public.booking_occupancies (club_id, booking_id, place_id, unit, during)
    SELECT b.club_id, b.id, b.place_id, u.unit,
      tstzrange(b.starts_at - make_interval(mins => ${bufferMinutes}),
        b.ends_at + make_interval(mins => ${bufferMinutes}))
    FROM public.bookings b JOIN public.booking_spaces s ON s.id = b.space_id
    CROSS JOIN LATERAL unnest(s.units) AS u(unit)
    WHERE b.id = ANY (${ids}::uuid[])`);
}

/** The times that were not booked when the request was decided. */
export async function declineRest(tx: Tx, requestId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.bookings SET status = 'declined'
    WHERE request_id = ${requestId} AND status = 'requested'`);
}

export async function cancelBookings(
  tx: Tx,
  rows: readonly { id: string; late: boolean }[],
  by: string | null,
): Promise<void> {
  const ids = array(rows.map((r) => r.id));
  const late = array(rows.filter((r) => r.late).map((r) => r.id));
  await tx.execute(sql`
    UPDATE public.bookings SET status = 'cancelled', cancelled_at = now(),
      cancelled_by_person_id = ${by}, cancelled_late = id = ANY (${late}::uuid[])
    WHERE id = ANY (${ids}::uuid[])`);
  await tx.execute(sql`
    DELETE FROM public.booking_occupancies WHERE booking_id = ANY (${ids}::uuid[])`);
}

// --- Requests ---------------------------------------------------------------------

/**
 * Whether something else has a unit of the space during the waiting booking
 * `b`. Times of one unit never overlap, so the next to end is in the way or
 * nothing is; the second when the first is its activity's own, which gives way.
 */
const takenNow = (b: SQL, units: SQL) => sql`EXISTS (
  SELECT 1 FROM unnest(${units}) AS u(unit) CROSS JOIN LATERAL (
    SELECT o.booking_id, o.starts_at FROM public.booking_occupancies o
    WHERE o.place_id = ${b}.place_id AND o.unit = u.unit AND o.ends_at > ${b}.starts_at
    ORDER BY o.ends_at LIMIT 2) next
  JOIN public.bookings x ON x.id = next.booking_id
  WHERE next.starts_at < ${b}.ends_at
    AND (${b}.activity_id IS NULL OR x.activity_id IS DISTINCT FROM ${b}.activity_id))`;

export interface RequestRow {
  id: string;
  clubId: string;
  timeZone: string;
  placeId: string;
  placeName: string;
  spaceId: string;
  spaceName: string;
  units: number[];
  takenBy: BookingTakenBy;
  renterPersonId: string | null;
  requestedByPersonId: string | null;
  purpose: BookingPurpose;
  note: string | null;
  reason: string | null;
  status: BookingRequestStatus;
  firstStartsAt: Date;
  lastEndsAt: Date;
  times: number;
  confirmed: number;
  /** While it waits: its times that something else has now (null from requestById). */
  taken: number | null;
  createdAt: Date;
  decidedAt: Date | null;
}

type RequestDb = TakenByDb & {
  id: string;
  club_id: string;
  time_zone: string;
  place_id: string;
  place_name: string;
  space_id: string;
  space_name: string;
  units: number[];
  renter_person_id: string | null;
  requested_by_person_id: string | null;
  purpose: BookingPurpose;
  note: string | null;
  reason: string | null;
  status: BookingRequestStatus;
  first_starts_at: string;
  last_ends_at: string;
  times: number;
  confirmed: number;
  taken: number | null;
  created_at: string;
  decided_at: string | null;
};

const toRequest = (r: RequestDb): RequestRow => ({
  id: r.id,
  clubId: r.club_id,
  timeZone: r.time_zone,
  placeId: r.place_id,
  placeName: r.place_name,
  spaceId: r.space_id,
  spaceName: r.space_name,
  units: r.units,
  takenBy: takenBy(r),
  renterPersonId: r.renter_person_id,
  requestedByPersonId: r.requested_by_person_id,
  purpose: r.purpose,
  note: r.note,
  reason: r.reason,
  status: r.status,
  firstStartsAt: new Date(r.first_starts_at),
  lastEndsAt: new Date(r.last_ends_at),
  times: r.times,
  confirmed: r.confirmed,
  taken: r.taken,
  createdAt: new Date(r.created_at),
  decidedAt: r.decided_at === null ? null : new Date(r.decided_at),
});

/** Requests, newest first (keyset by ID); `taken` is not counted for who reads the times too. */
export async function requests(
  tx: Tx,
  where: SQL,
  page: { cursor?: string | undefined; limit: number },
  { withTaken = true } = {},
): Promise<RequestRow[]> {
  const { rows } = await tx.execute<RequestDb>(sql`
    SELECT r.id, r.club_id, c.time_zone, r.place_id, l.name AS place_name, r.space_id,
      s.name AS space_name, to_jsonb(s.units) AS units, r.renter_kind, r.group_id,
      g.name AS group_name, r.renter_person_id, r.requested_by_person_id, r.purpose, r.note,
      r.reason, r.status, r.first_starts_at, r.last_ends_at, n.times, n.confirmed, n.taken, r.created_at,
      r.decided_at
    FROM (SELECT * FROM public.booking_requests r
      WHERE ${where} AND ${page.cursor ? sql`r.id < ${page.cursor}` : sql`true`}
      ORDER BY r.id DESC LIMIT ${page.limit}) r
    JOIN public.clubs c ON c.id = r.club_id
    JOIN public.booking_places p ON p.id = r.place_id
    JOIN public.locations l ON l.id = p.location_id
    JOIN public.booking_spaces s ON s.id = r.space_id
    LEFT JOIN public.groups g ON g.id = r.group_id
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS times,
        (count(*) FILTER (WHERE b.status = 'confirmed'))::int AS confirmed,
        CASE WHEN r.status = 'requested' AND ${withTaken ? sql`true` : sql`false`} THEN
          (count(*) FILTER (WHERE b.status = 'requested' AND ${takenNow(sql`b`, sql`s.units`)}))::int
        END AS taken
      FROM public.bookings b WHERE b.request_id = r.id) n
    ORDER BY r.id DESC`);
  return rows.map(toRequest);
}

export const requestById = async (tx: Tx, clubId: string, id: string) =>
  (
    await requests(
      tx,
      sql`r.id = ${id} AND r.club_id = ${clubId}`,
      { limit: 1 },
      {
        withTaken: false,
      },
    )
  )[0] ?? null;

export interface LockedRequest {
  id: string;
  placeId: string;
  spaceId: string;
  renterKind: BookingRenterKind;
  requestedByPersonId: string | null;
  status: BookingRequestStatus;
  firstStartsAt: Date;
  /** The outside system that decides about the place (part D). */
  connectionId: string | null;
}

/**
 * The request by its ID, locked: one decision, cancellation or expiry at a
 * time. `withKept`: also the requests of the times that its activities still
 * have while these wait, in the order everyone locks requests (by ID).
 */
export async function lockRequest(
  tx: Tx,
  clubId: string,
  id: string,
  options: { withKept?: boolean } = {},
): Promise<LockedRequest | null> {
  const { rows } = await tx.execute<{
    id: string;
    place_id: string;
    space_id: string;
    renter_kind: BookingRenterKind;
    requested_by_person_id: string | null;
    status: BookingRequestStatus;
    first_starts_at: string;
    connection_id: string | null;
  }>(sql`
    SELECT id, place_id, space_id, renter_kind, requested_by_person_id, status, first_starts_at,
      (SELECT p.connection_id FROM public.booking_places p WHERE p.id = booking_requests.place_id)
        AS connection_id
    FROM public.booking_requests WHERE club_id = ${clubId} AND ${
      options.withKept
        ? sql`id = ANY (ARRAY(
            SELECT ${id}::uuid UNION SELECT kept.request_id FROM public.bookings b
            JOIN public.bookings kept ON kept.activity_id = b.activity_id AND kept.status = 'confirmed'
            WHERE b.request_id = ${id} AND b.status = 'requested'))`
        : sql`id = ${id}`
    } ORDER BY id FOR UPDATE`);
  const r = rows.find((row) => row.id === id);
  return r
    ? {
        id: r.id,
        placeId: r.place_id,
        spaceId: r.space_id,
        renterKind: r.renter_kind,
        requestedByPersonId: r.requested_by_person_id,
        status: r.status,
        firstStartsAt: new Date(r.first_starts_at),
        connectionId: r.connection_id,
      }
    : null;
}

export interface BookingRow {
  id: string;
  activityId: string | null;
  startsAt: Date;
  endsAt: Date;
  status: BookingStatus;
  /** The outside system that decides about the place no longer lists it. */
  missingThere: boolean;
}

export async function bookingsOf(tx: Tx, requestId: string): Promise<BookingRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    activity_id: string | null;
    starts_at: string;
    ends_at: string;
    status: BookingStatus;
    missing: boolean;
  }>(sql`
    SELECT id, activity_id, starts_at, ends_at, status,
      (status = 'confirmed' AND external_missing_at IS NOT NULL) AS missing
    FROM public.bookings
    WHERE request_id = ${requestId} ORDER BY starts_at, id`);
  return rows.map((r) => ({
    id: r.id,
    activityId: r.activity_id,
    startsAt: new Date(r.starts_at),
    endsAt: new Date(r.ends_at),
    status: r.status,
    missingThere: r.missing,
  }));
}

export interface NewRequest {
  id: string;
  clubId: string;
  placeId: string;
  spaceId: string;
  renterKind: BookingRenterKind;
  groupId: string | null;
  renterPersonId: string | null;
  seriesId: string | null;
  programmeId: string | null;
  purpose: BookingPurpose;
  note: string | null;
  requestedByPersonId: string | null;
  /** Whoever owns the place decides, in another system: nobody here is reminded. */
  elsewhere: boolean;
  bookings: readonly { id: string; startsAt: Date; endsAt: Date; activityId: string | null }[];
}

/** A request and its times, all waiting; two statements however many times. */
export async function insertRequest(tx: Tx, r: NewRequest): Promise<void> {
  const starts = r.bookings.map((b) => b.startsAt.getTime());
  const ends = r.bookings.map((b) => b.endsAt.getTime());
  await tx.execute(sql`
    INSERT INTO public.booking_requests (id, club_id, place_id, space_id, renter_kind, group_id,
      renter_person_id, series_id, programme_id, purpose, note, first_starts_at, last_ends_at,
      requested_by_person_id, waiting_reminded_at, soon_reminded_at)
    VALUES (${r.id}, ${r.clubId}, ${r.placeId}, ${r.spaceId}, ${r.renterKind}, ${r.groupId},
      ${r.renterPersonId}, ${r.seriesId}, ${r.programmeId}, ${r.purpose}, ${r.note},
      ${new Date(Math.min(...starts)).toISOString()}::timestamptz,
      ${new Date(Math.max(...ends)).toISOString()}::timestamptz, ${r.requestedByPersonId},
      CASE WHEN ${r.elsewhere} THEN now() END, CASE WHEN ${r.elsewhere} THEN now() END)`);
  await tx.execute(sql`
    INSERT INTO public.bookings (id, club_id, request_id, place_id, space_id, activity_id, starts_at, ends_at)
    SELECT x.id, ${r.clubId}, ${r.id}, ${r.placeId}, ${r.spaceId}, x."activityId", x."startsAt", x."endsAt"
    FROM jsonb_to_recordset(${JSON.stringify(r.bookings)}::jsonb)
      AS x(id uuid, "activityId" uuid, "startsAt" timestamptz, "endsAt" timestamptz)`);
}

export async function setStatus(
  tx: Tx,
  id: string,
  status: BookingRequestStatus,
  decision?: { by: string | null; reason: string | null },
): Promise<void> {
  await tx.execute(
    decision
      ? sql`UPDATE public.booking_requests SET status = ${status}, decided_at = now(),
          decided_by_person_id = ${decision.by}, reason = ${decision.reason} WHERE id = ${id}`
      : sql`UPDATE public.booking_requests SET status = ${status} WHERE id = ${id}`,
  );
}

/**
 * After cancelling: the first and last time that are left, and a request
 * with none left is cancelled.
 */
export const settle = async (tx: Tx, id: string): Promise<BookingRequestStatus> =>
  (await settleMany(tx, [id])).get(id)!;

/** The same for several requests; one statement. */
export async function settleMany(
  tx: Tx,
  ids: readonly string[],
): Promise<Map<string, BookingRequestStatus>> {
  if (ids.length === 0) return new Map();
  const { rows } = await tx.execute<{ id: string; status: BookingRequestStatus }>(sql`
    UPDATE public.booking_requests r SET
      status = CASE WHEN n.live = 0 THEN 'cancelled' ELSE r.status END,
      first_starts_at = coalesce(n.first, r.first_starts_at),
      last_ends_at = coalesce(n.last, r.last_ends_at)
    FROM unnest(${array(ids)}::uuid[]) AS u(id) CROSS JOIN LATERAL (
      SELECT count(*) AS live, min(starts_at) AS first, max(ends_at) AS last
      FROM public.bookings WHERE request_id = u.id AND status IN ('requested', 'confirmed')) n
    WHERE r.id = u.id RETURNING r.id, r.status`);
  return new Map(rows.map((r) => [r.id, r.status]));
}

// --- Activities that book their place (part C) --------------------------------------

/** What an activity has booked or asked for. */
export interface LiveBooking {
  id: string;
  activityId: string;
  requestId: string;
  placeId: string;
  spaceId: string;
  spaceName: string;
  units: number[];
  startsAt: Date;
  endsAt: Date;
  status: "requested" | "confirmed";
  freeCancelDays: number;
  /** The outside system that decides about the place (part D). */
  connectionId: string | null;
}

/** A request that waits and that more times of the same series can join. */
export interface OpenRequest {
  id: string;
  seriesId: string | null;
  spaceId: string;
  groupId: string | null;
}

/**
 * Locks the requests of what these activities have booked or asked for, and
 * those of the series that wait; returns the ones that wait. Requests before places, by ID: the order of
 * a decision.
 */
export async function lockRequestsOf(
  tx: Tx,
  clubId: string,
  activityIds: readonly string[],
  seriesId: string | null,
): Promise<OpenRequest[]> {
  const { rows } = await tx.execute<{
    id: string;
    series_id: string | null;
    space_id: string;
    group_id: string | null;
    status: BookingRequestStatus;
  }>(sql`
    SELECT id, series_id, space_id, group_id, status FROM public.booking_requests
    WHERE club_id = ${clubId} AND id = ANY (ARRAY(
      SELECT request_id FROM public.bookings
      WHERE activity_id = ANY (${array(activityIds)}::uuid[]) AND status IN ('requested', 'confirmed')
      ${
        seriesId
          ? sql`UNION SELECT id FROM public.booking_requests
              WHERE series_id = ${seriesId} AND status = 'requested'`
          : sql``
      }))
    ORDER BY id FOR UPDATE`);
  return rows
    .filter((r) => r.status === "requested")
    .map((r) => ({
      id: r.id,
      seriesId: r.series_id,
      spaceId: r.space_id,
      groupId: r.group_id,
    }));
}

/** Locks the bookable places at these locations and those the activities have booked, by ID. */
export async function lockPlacesOf(
  tx: Tx,
  clubId: string,
  locationIds: readonly string[],
  activityIds: readonly string[],
): Promise<number> {
  const { rows } = await tx.execute(sql`
    SELECT id FROM public.booking_places WHERE club_id = ${clubId}
      AND (location_id = ANY (${array(locationIds)}::uuid[])
        OR id = ANY (ARRAY(SELECT place_id FROM public.bookings
          WHERE activity_id = ANY (${array(activityIds)}::uuid[])
            AND status IN ('requested', 'confirmed'))))
    ORDER BY id FOR NO KEY UPDATE`);
  return rows.length;
}

export async function liveBookings(tx: Tx, activityIds: readonly string[]): Promise<LiveBooking[]> {
  const { rows } = await tx.execute<{
    id: string;
    activity_id: string;
    request_id: string;
    place_id: string;
    space_id: string;
    space_name: string;
    units: number[];
    starts_at: string;
    ends_at: string;
    status: "requested" | "confirmed";
    free_cancel_days: number;
    connection_id: string | null;
  }>(sql`
    SELECT b.id, b.activity_id, b.request_id, b.place_id, b.space_id, s.name AS space_name,
      to_jsonb(s.units) AS units, b.starts_at, b.ends_at, b.status, p.free_cancel_days,
      p.connection_id
    FROM public.bookings b JOIN public.booking_spaces s ON s.id = b.space_id
    JOIN public.booking_places p ON p.id = b.place_id
    WHERE b.activity_id = ANY (${array(activityIds)}::uuid[])
      AND b.status IN ('requested', 'confirmed')`);
  return rows.map((r) => ({
    id: r.id,
    activityId: r.activity_id,
    requestId: r.request_id,
    placeId: r.place_id,
    spaceId: r.space_id,
    spaceName: r.space_name,
    units: r.units,
    startsAt: new Date(r.starts_at),
    endsAt: new Date(r.ends_at),
    status: r.status,
    freeCancelDays: r.free_cancel_days,
    connectionId: r.connection_id,
  }));
}

/**
 * The space that is all of a place whose club has not made one: named as the
 * place, and archived, so that nobody is offered it. For a locked place.
 */
export async function hiddenWhole(
  tx: Tx,
  clubId: string,
  place: Pick<PlaceRow, "id" | "name" | "unitCount">,
): Promise<BookingSpace> {
  const units = Array.from({ length: place.unitCount }, (_, i) => i + 1);
  const { rows } = await tx.execute<{ id: string; name: string }>(sql`
    SELECT id, name FROM public.booking_spaces
    WHERE place_id = ${place.id} AND archived_at IS NOT NULL AND units @> ${array(units)}::smallint[]
    ORDER BY sort_order, id LIMIT 1`);
  if (rows[0]) return { ...rows[0], units };
  const name = place.name.slice(0, 60).trim();
  const made = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.booking_spaces (club_id, place_id, name, units, sort_order, archived_at)
    VALUES (${clubId}, ${place.id}, ${name}, ${array(units)}::smallint[], 1000, now()) RETURNING id`);
  return { id: made.rows[0]!.id, name, units };
}

/** Whether each space, archived or not, is at its location. */
export async function spacesAtLocations(
  tx: Tx,
  clubId: string,
  pairs: readonly { locationId: string; spaceId: string }[],
): Promise<boolean> {
  const { rows } = await tx.execute<{ ok: boolean }>(sql`
    SELECT bool_and(EXISTS (SELECT 1 FROM public.booking_spaces s
      JOIN public.booking_places p ON p.id = s.place_id
      WHERE s.id = x."spaceId" AND p.location_id = x."locationId" AND p.club_id = ${clubId})) AS ok
    FROM jsonb_to_recordset(${JSON.stringify(pairs)}::jsonb) AS x("spaceId" uuid, "locationId" uuid)`);
  return rows[0]?.ok === true;
}

export interface ActivityRequest {
  id: string;
  placeId: string;
  spaceId: string;
  groupId: string;
  seriesId: string | null;
  programmeId: string | null;
  purpose: BookingPurpose;
  /** Confirmed at once; else it waits. */
  confirmed: boolean;
  /** Confirmed by someone who decides, not by the place's rules. */
  decided: boolean;
  /** Whoever owns the place decides, in another system: nobody here is reminded. */
  elsewhere: boolean;
  /** Who is told, when it is not the caller who asks (a job, a place turned on). */
  requestedBy: string | null;
  bookings: readonly { id: string; activityId: string; startsAt: Date; endsAt: Date }[];
}

/** Activities' requests with their times: two statements however many there are. */
export async function insertActivityRequests(
  tx: Tx,
  clubId: string,
  requests: readonly ActivityRequest[],
  /** Requests that are there already and only get more times. */
  joined: ReadonlySet<string>,
  /** Whoever decides has just turned the place on: no reminder that these wait. */
  quiet: boolean,
): Promise<void> {
  const fresh = requests
    .filter((r) => !joined.has(r.id))
    .map((r) => ({
      ...r,
      bookings: undefined,
      first: new Date(Math.min(...r.bookings.map((b) => b.startsAt.getTime()))),
      last: new Date(Math.max(...r.bookings.map((b) => b.endsAt.getTime()))),
    }));
  if (fresh.length > 0) {
    await tx.execute(sql`
      INSERT INTO public.booking_requests (id, club_id, place_id, space_id, renter_kind, group_id,
        series_id, programme_id, purpose, status, first_starts_at, last_ends_at,
        requested_by_person_id, decided_at, decided_by_person_id, waiting_reminded_at,
        soon_reminded_at)
      SELECT x.id, ${clubId}, x."placeId", x."spaceId", 'group', x."groupId", x."seriesId",
        x."programmeId", x.purpose, CASE WHEN x.confirmed THEN 'approved' ELSE 'requested' END,
        x.first, x.last, ${
          quiet ? sql`x."requestedBy"` : sql`coalesce(app.current_person_id(), x."requestedBy")`
        },
        CASE WHEN x.confirmed THEN now() END,
        CASE WHEN x.decided THEN app.current_person_id() END,
        CASE WHEN ${quiet} OR x.elsewhere THEN now() END, CASE WHEN x.elsewhere THEN now() END
      FROM jsonb_to_recordset(${JSON.stringify(fresh)}::jsonb)
        AS x(id uuid, "placeId" uuid, "spaceId" uuid, "groupId" uuid, "seriesId" uuid,
          "programmeId" uuid, purpose text, confirmed boolean, decided boolean, elsewhere boolean, "requestedBy" uuid,
          first timestamptz, last timestamptz)`);
  }
  const times = requests.flatMap((r) =>
    r.bookings.map((b) => ({
      ...b,
      requestId: r.id,
      placeId: r.placeId,
      spaceId: r.spaceId,
      status: r.confirmed ? "confirmed" : "requested",
    })),
  );
  await tx.execute(sql`
    INSERT INTO public.bookings (id, club_id, request_id, place_id, space_id, activity_id,
      starts_at, ends_at, status)
    SELECT x.id, ${clubId}, x."requestId", x."placeId", x."spaceId", x."activityId", x."startsAt",
      x."endsAt", x.status
    FROM jsonb_to_recordset(${JSON.stringify(times)}::jsonb)
      AS x(id uuid, "requestId" uuid, "placeId" uuid, "spaceId" uuid, "activityId" uuid,
        "startsAt" timestamptz, "endsAt" timestamptz, status text)`);
}

/** The requests of a series that begin on or after a day belong to its successor. */
export async function moveRequestsToSeries(
  tx: Tx,
  fromSeriesId: string,
  toSeriesId: string,
  onDate: string,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.booking_requests r SET series_id = ${toSeriesId} FROM public.clubs c
    WHERE c.id = r.club_id AND r.series_id = ${fromSeriesId}
      AND r.first_starts_at >= (${onDate}::date::timestamp AT TIME ZONE c.time_zone)`);
}

export interface ActivityPlaceRow {
  open: boolean;
  unitCount: number;
  bookings: {
    status: BookingStatus;
    requestId: string;
    spaceId: string;
    spaceName: string;
    units: number[];
    startsAt: string;
    endsAt: string;
    here: boolean;
    collisions: { startsAt: string; endsAt: string; spaceName: string; takenBy: BookingTakenBy }[];
  }[];
}

/** The bookable place of an activity with its latest bookings; null: the place is not booked. */
export async function placeOfActivity(
  tx: Tx,
  clubId: string,
  activityId: string,
  locationId: string,
): Promise<ActivityPlaceRow | null> {
  const { rows } = await tx.execute<{
    open: boolean;
    unit_count: number;
    bookings: ActivityPlaceRow["bookings"];
  }>(sql`
    SELECT p.active AS open, p.unit_count, coalesce((
      SELECT jsonb_agg(jsonb_build_object('status', b.status, 'requestId', b.request_id,
        'spaceId', b.space_id, 'spaceName', s.name, 'units', s.units, 'startsAt', b.starts_at,
        'endsAt', b.ends_at, 'here', b.place_id = p.id, 'collisions', CASE WHEN b.status = 'requested'
          THEN coalesce((
            SELECT jsonb_agg(jsonb_build_object('startsAt', x.starts_at, 'endsAt', x.ends_at,
              'spaceName', xs.name, 'takenBy', jsonb_build_object('kind', coalesce(xr.renter_kind, 'external'),
                'groupId', xr.group_id, 'groupName', xg.name)) ORDER BY x.starts_at, x.id)
            FROM (SELECT DISTINCT o.booking_id FROM unnest(s.units) AS u(unit) CROSS JOIN LATERAL (
              SELECT o.booking_id, o.starts_at FROM public.booking_occupancies o
              WHERE o.place_id = b.place_id AND o.unit = u.unit AND o.ends_at > b.starts_at
              ORDER BY o.ends_at LIMIT ${COLLISIONS_SHOWN}) o
              WHERE o.starts_at < b.ends_at) o
            JOIN public.bookings x ON x.id = o.booking_id
            JOIN public.booking_spaces xs ON xs.id = x.space_id
            LEFT JOIN public.booking_requests xr ON xr.id = x.request_id
            LEFT JOIN public.groups xg ON xg.id = xr.group_id
            WHERE x.activity_id IS DISTINCT FROM b.activity_id), '[]')
          ELSE '[]' END) ORDER BY b.id DESC)
      FROM (SELECT * FROM public.bookings WHERE activity_id = ${activityId}
        AND status <> 'cancelled' ORDER BY id DESC LIMIT 5) b
      JOIN public.booking_spaces s ON s.id = b.space_id), '[]') AS bookings
    FROM public.booking_places p
    WHERE p.club_id = ${clubId} AND p.location_id = ${locationId}`);
  const r = rows[0];
  return r ? { open: r.open, unitCount: r.unit_count, bookings: r.bookings } : null;
}

/**
 * The places of coming activities, counted: `coming` is the activities
 * module's statement (id, location_id, space_id, starts_at, ends_at).
 */
export async function placesOfActivities(
  tx: Tx,
  clubId: string,
  coming: SQL,
): Promise<{
  confirmed: number;
  waiting: number;
  taken: number;
  unbooked: number;
  spaceName: string | null;
}> {
  const { rows } = await tx.execute<{
    confirmed: number;
    waiting: number;
    taken: number;
    unbooked: number;
    space_name: string | null;
  }>(sql`
    SELECT (count(*) FILTER (WHERE x.state = 'confirmed'))::int AS confirmed,
      (count(*) FILTER (WHERE x.state = 'waiting'))::int AS waiting,
      (count(*) FILTER (WHERE x.state = 'taken'))::int AS taken,
      (count(*) FILTER (WHERE x.state = 'unbooked'))::int AS unbooked,
      CASE WHEN count(DISTINCT x.name) = 1 THEN min(x.name) END AS space_name
    FROM (
      SELECT b.name, CASE
        WHEN b.status = 'confirmed' AND b.place_id = p.id AND b.starts_at = a.starts_at
          AND b.ends_at = a.ends_at AND (b.space_id = a.space_id
            OR (a.space_id IS NULL AND cardinality(b.units) >= p.unit_count)) THEN 'confirmed'
        WHEN b.status = 'requested' AND ${takenNow(sql`b`, sql`b.units`)} THEN 'taken'
        WHEN b.status = 'requested' THEN 'waiting' ELSE 'unbooked' END AS state
      FROM (${coming}) a
      JOIN public.booking_places p ON p.club_id = ${clubId} AND p.location_id = a.location_id
      -- One that waits is always for the activity's time as it is now.
      LEFT JOIN LATERAL (
        SELECT b.*, s.name, s.units FROM public.bookings b
        JOIN public.booking_spaces s ON s.id = b.space_id
        WHERE b.activity_id = a.id AND b.status IN ('requested', 'confirmed')
        ORDER BY b.status DESC LIMIT 1) b ON true
      WHERE p.active OR b.id IS NOT NULL) x`);
  const r = rows[0]!;
  return {
    confirmed: r.confirmed,
    waiting: r.waiting,
    taken: r.taken,
    unbooked: r.unbooked,
    spaceName: r.space_name,
  };
}

/**
 * A request of activities whose first time has come: the times that have
 * begun are declined, the others go on waiting. How many are left; null: not
 * a request of activities.
 */
export async function declineBegun(tx: Tx, id: string, now: Date): Promise<number | null> {
  const { rows } = await tx.execute<{ n: number; activities: boolean }>(sql`
    SELECT (count(*) FILTER (WHERE status = 'requested'
        AND starts_at > ${now.toISOString()}::timestamptz))::int AS n,
      bool_or(activity_id IS NOT NULL) AS activities
    FROM public.bookings WHERE request_id = ${id}`);
  const r = rows[0]!;
  if (!r.activities) return null;
  if (r.n > 0) {
    await tx.execute(sql`
      UPDATE public.bookings SET status = 'declined' WHERE request_id = ${id}
        AND status = 'requested' AND starts_at <= ${now.toISOString()}::timestamptz`);
  }
  return r.n;
}

// --- The job ----------------------------------------------------------------------

export type DueKind = "expire" | "waiting" | "soon";

/** Requests in every club that have to be expired or reminded of (booking_requests_waiting_idx). */
export async function dueRequests(
  tx: Tx,
  now: Date,
  reminderDays: number,
  limit: number,
): Promise<{ id: string; clubId: string }[]> {
  const at = sql`${now.toISOString()}::timestamptz`;
  const { rows } = await tx.execute<{ id: string; club_id: string }>(sql`
    SELECT id, club_id FROM public.booking_requests
    WHERE status = 'requested' AND (first_starts_at <= ${at}
      OR (soon_reminded_at IS NULL AND first_starts_at <= ${at} + interval '1 day')
      OR (waiting_reminded_at IS NULL AND created_at <= ${at} - make_interval(days => ${reminderDays})))
    ORDER BY first_starts_at, id LIMIT ${limit}`);
  return rows.map((r) => ({ id: r.id, clubId: r.club_id }));
}

/** The request's times that are booked (a place in an outside system answers one by one, part D). */
export async function confirmedTimes(tx: Tx, id: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.bookings
    WHERE request_id = ${id} AND status = 'confirmed'`);
  return rows[0]!.n;
}

/** What is due for a locked request, now. */
export async function dueKind(
  tx: Tx,
  id: string,
  now: Date,
  reminderDays: number,
): Promise<DueKind | null> {
  const at = sql`${now.toISOString()}::timestamptz`;
  const { rows } = await tx.execute<{ kind: DueKind | null }>(sql`
    SELECT CASE WHEN first_starts_at <= ${at} THEN 'expire'
      WHEN soon_reminded_at IS NULL AND first_starts_at <= ${at} + interval '1 day' THEN 'soon'
      WHEN waiting_reminded_at IS NULL
        AND created_at <= ${at} - make_interval(days => ${reminderDays}) THEN 'waiting' END AS kind
    FROM public.booking_requests WHERE id = ${id} AND status = 'requested'`);
  return rows[0]?.kind ?? null;
}

/** The day before also counts as the reminder after some days. */
export async function markReminded(tx: Tx, id: string, kind: "waiting" | "soon"): Promise<void> {
  await tx.execute(sql`
    UPDATE public.booking_requests SET waiting_reminded_at = coalesce(waiting_reminded_at, now()),
      soon_reminded_at = CASE WHEN ${kind === "soon"} THEN now() ELSE soon_reminded_at END
    WHERE id = ${id}`);
}
