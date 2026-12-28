// SPDX-License-Identifier: AGPL-3.0-only
// Queries for places in an outside booking system (P3.15 part D, ADR 0079
// decision 12). Rows with status `external` are the outside system's busy
// times; `external_state` is what it knows of the club's own bookings.
import { sql, type Tx } from "@laganda/db";
import type { BookingRequestStatus, BookingStatus } from "@laganda/shared";

const array = (values: readonly (string | number)[]) => `{${values.join(",")}}`;
const time = (value: Date) => sql`${value.toISOString()}::timestamptz`;

// --- Pairing ------------------------------------------------------------------------

export interface PairedPlace {
  id: string;
  maxDaysAhead: number;
  spaces: { id: string; ref: string; units: number[] }[];
}

/** The places a connection decides about, with the spaces that are paired. */
export async function pairedPlaces(tx: Tx, connectionId: string): Promise<PairedPlace[]> {
  const { rows } = await tx.execute<{
    id: string;
    max_days_ahead: number;
    spaces: PairedPlace["spaces"];
  }>(sql`
    SELECT p.id, p.max_days_ahead, coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', s.id, 'ref', s.external_ref, 'units', s.units)
        ORDER BY s.id)
      FROM public.booking_spaces s WHERE s.place_id = p.id AND s.archived_at IS NULL
        AND s.external_ref IS NOT NULL), '[]') AS spaces
    FROM public.booking_places p WHERE p.connection_id = ${connectionId} ORDER BY p.id`);
  return rows.map((r) => ({ id: r.id, maxDaysAhead: r.max_days_ahead, spaces: r.spaces }));
}

export async function placesOf(tx: Tx, connectionId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT id FROM public.booking_places WHERE connection_id = ${connectionId} ORDER BY id`);
  return rows.map((r) => r.id);
}

export async function setSource(
  tx: Tx,
  placeId: string,
  connectionId: string | null,
  spaces: readonly { id: string; externalRef: string | null }[],
  options: { active?: boolean } = {},
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.booking_places SET connection_id = ${connectionId},
      active = ${options.active === undefined ? sql`active` : options.active}
    WHERE id = ${placeId}`);
  await tx.execute(sql`
    UPDATE public.booking_spaces s SET external_ref = w.ref
    FROM (SELECT s.id, x."externalRef" AS ref FROM public.booking_spaces s
      LEFT JOIN jsonb_to_recordset(${JSON.stringify(spaces)}::jsonb) AS x(id uuid, "externalRef" text)
        ON x.id = s.id
      WHERE s.place_id = ${placeId}) w
    WHERE s.id = w.id AND s.external_ref IS DISTINCT FROM w.ref`);
}

/**
 * Nobody in the club is reminded of what an outside system decides, and
 * those who decide are reminded again of what is theirs once more.
 */
export async function remindOfWaiting(tx: Tx, placeId: string, remind: boolean): Promise<void> {
  await tx.execute(sql`
    UPDATE public.booking_requests SET
      waiting_reminded_at = CASE WHEN ${remind} THEN NULL ELSE coalesce(waiting_reminded_at, now()) END,
      soon_reminded_at = CASE WHEN ${remind} THEN NULL ELSE coalesce(soon_reminded_at, now()) END
    WHERE place_id = ${placeId} AND status = 'requested'`);
}

/** Coming times booked at a place that the outside system does not know, counted to 100. */
export async function unknownThere(tx: Tx, placeId: string, now: Date): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM (SELECT 1 FROM public.bookings
      WHERE place_id = ${placeId} AND status = 'confirmed' AND starts_at > ${time(now)}
        AND external_state IS NULL
      LIMIT 100) x`);
  return rows[0]!.n;
}

// --- The outside system's busy times --------------------------------------------------

export interface ExternalRow {
  placeId: string;
  spaceId: string;
  ref: string;
  startsAt: Date;
  endsAt: Date;
}
export interface Span {
  placeId: string;
  startsAt: Date;
  endsAt: Date;
}

type SpanDb = { place_id: string; starts_at: string; ends_at: string };
const toSpan = (r: SpanDb): Span => ({
  placeId: r.place_id,
  startsAt: new Date(r.starts_at),
  endsAt: new Date(r.ends_at),
});

/** Which of the references are the club's own bookings there. */
export async function ownRefs(
  tx: Tx,
  placeIds: readonly string[],
  refs: readonly string[],
): Promise<Set<string>> {
  if (refs.length === 0) return new Set();
  const { rows } = await tx.execute<{ external_ref: string }>(sql`
    SELECT DISTINCT external_ref FROM public.bookings
    WHERE place_id = ANY (${array(placeIds)}::uuid[]) AND external_state IS NOT NULL
      AND external_ref IN (SELECT jsonb_array_elements_text(${JSON.stringify(refs)}::jsonb))`);
  return new Set(rows.map((r) => r.external_ref));
}

/**
 * Makes the busy times of these references exactly `wanted`: what is the same
 * is only marked as seen. The spans that changed.
 */
export async function replaceExternal(
  tx: Tx,
  clubId: string,
  placeIds: readonly string[],
  refs: readonly string[],
  wanted: readonly ExternalRow[],
  seenAt: Date,
): Promise<Span[]> {
  const rows = JSON.stringify(
    wanted.map((w) => ({ p: w.placeId, s: w.spaceId, r: w.ref, a: w.startsAt, b: w.endsAt })),
  );
  const list = sql`jsonb_to_recordset(${rows}::jsonb) AS w(p uuid, s uuid, r text, a timestamptz, b timestamptz)`;
  const gone = await tx.execute<SpanDb>(sql`
    DELETE FROM public.bookings b
    WHERE b.status = 'external' AND b.place_id = ANY (${array(placeIds)}::uuid[])
      AND b.external_ref IN (SELECT jsonb_array_elements_text(${JSON.stringify(refs)}::jsonb))
      AND NOT EXISTS (SELECT 1 FROM ${list} WHERE w.p = b.place_id AND w.s = b.space_id
        AND w.r = b.external_ref AND w.a = b.starts_at AND w.b = b.ends_at)
    RETURNING place_id, starts_at, ends_at`);
  if (wanted.length === 0) return gone.rows.map(toSpan);
  const put = await tx.execute<SpanDb & { fresh: boolean }>(sql`
    INSERT INTO public.bookings (club_id, place_id, space_id, starts_at, ends_at, status,
      external_ref, external_seen_at)
    SELECT ${clubId}, w.p, w.s, w.a, w.b, 'external', w.r, ${time(seenAt)} FROM ${list}
    ON CONFLICT (place_id, external_ref, space_id, starts_at) WHERE status = 'external'
    DO UPDATE SET external_seen_at = excluded.external_seen_at
    RETURNING place_id, starts_at, ends_at, (xmax = 0) AS fresh`);
  return [...gone.rows, ...put.rows.filter((r) => r.fresh)].map(toSpan);
}

/** After everything has been listed: what was not in it, and is not over, is free. */
export async function sweepExternal(
  tx: Tx,
  placeIds: readonly string[],
  since: Date,
  from: Date,
): Promise<Span[]> {
  const { rows } = await tx.execute<SpanDb>(sql`
    DELETE FROM public.bookings
    WHERE status = 'external' AND place_id = ANY (${array(placeIds)}::uuid[])
      AND ends_at > ${time(from)} AND external_seen_at < ${time(since)}
    RETURNING place_id, starts_at, ends_at`);
  return rows.map(toSpan);
}

/** The club's own bookings that the outside system has just said it has. */
export async function seenThere(
  tx: Tx,
  placeIds: readonly string[],
  said: { refs: readonly string[]; ids: readonly string[] },
  now: Date,
): Promise<void> {
  if (said.refs.length + said.ids.length === 0) return;
  await tx.execute(sql`
    UPDATE public.bookings SET external_seen_at = ${time(now)}, external_missing_at = NULL
    WHERE place_id = ANY (${array(placeIds)}::uuid[]) AND status = 'confirmed'
      AND external_state = 'held' AND (id = ANY (${array(said.ids)}::uuid[]) OR external_ref IN (
        SELECT jsonb_array_elements_text(${JSON.stringify(said.refs)}::jsonb)))`);
}

/**
 * After everything has been listed: the club's coming times that the outside
 * system once said yes to and no longer mentions, those not found before.
 */
export async function findMissing(
  tx: Tx,
  placeIds: readonly string[],
  since: Date,
  window: { from: Date; to: Date },
): Promise<{ id: string; requestId: string }[]> {
  const { rows } = await tx.execute<{ id: string; request_id: string }>(sql`
    UPDATE public.bookings b SET external_missing_at = now()
    FROM public.booking_spaces s
    WHERE s.id = b.space_id AND s.external_ref IS NOT NULL
      AND b.place_id = ANY (${array(placeIds)}::uuid[]) AND b.status = 'confirmed'
      AND b.external_state = 'held' AND b.external_missing_at IS NULL
      AND b.starts_at > ${time(window.from)} AND b.starts_at < ${time(window.to)}
      AND (b.external_seen_at IS NULL OR b.external_seen_at < ${time(since)})
    RETURNING b.id, b.request_id`);
  return rows.map((r) => ({ id: r.id, requestId: r.request_id }));
}

/** Another system decides, or none: what the earlier one had forgotten says nothing now. */
export async function forgetMissing(tx: Tx, placeId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.bookings SET external_missing_at = NULL
    WHERE place_id = ${placeId} AND external_missing_at IS NOT NULL`);
}

/**
 * The busy times of a place that is no longer in the outside system, earlier
 * ones too: only a club with a connection has any (the worker's retention).
 */
export async function dropExternal(tx: Tx, placeId: string): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.bookings WHERE status = 'external' AND place_id = ${placeId}`);
}

interface UnitTime {
  bookingId: string;
  unit: number;
  startsAt: number;
  endsAt: number;
}

const DAY = 86_400_000;

/** Spans of one place closer than a day are looked at as one. */
export function segments(spans: readonly Span[]): Span[] {
  const out: Span[] = [];
  const sorted = [...spans].sort(
    (a, b) =>
      (a.placeId < b.placeId ? -1 : a.placeId > b.placeId ? 1 : 0) ||
      a.startsAt.getTime() - b.startsAt.getTime(),
  );
  for (const span of sorted) {
    const last = out.at(-1);
    if (last?.placeId === span.placeId && span.startsAt.getTime() <= last.endsAt.getTime() + DAY) {
      if (span.endsAt > last.endsAt) last.endsAt = span.endsAt;
    } else out.push({ ...span });
  }
  return out;
}

/**
 * The part of each busy time that takes a unit: times of one unit never
 * overlap (booking_occupancies_free), while an outside system may well say
 * twice that a floor is busy. The first one has it, the next goes on where it
 * ended; the club's own confirmed times (`own`) come before all of them. In
 * order of start, then ID; a time that is cut in two keeps its longer part.
 */
export function pieces(external: readonly UnitTime[], own: readonly UnitTime[]): UnitTime[] {
  const units = new Map<number, UnitTime[]>();
  for (const e of external) units.set(e.unit, [...(units.get(e.unit) ?? []), e]);
  const out: UnitTime[] = [];
  for (const [unit, rows] of units) {
    const taken = own.filter((o) => o.unit === unit).sort((a, b) => a.startsAt - b.startsAt);
    let until = -Infinity;
    rows.sort((a, b) => a.startsAt - b.startsAt || (a.bookingId < b.bookingId ? -1 : 1));
    for (const row of rows) {
      let from = Math.max(row.startsAt, until);
      let best: [number, number] | null = null;
      const keep = (a: number, b: number) => {
        if (b > a && (best === null || b - a > best[1] - best[0])) best = [a, b];
      };
      for (const o of taken) {
        if (o.endsAt <= from || o.startsAt >= row.endsAt) continue;
        keep(from, o.startsAt);
        from = Math.max(from, o.endsAt);
      }
      keep(from, row.endsAt);
      if (best) out.push({ ...row, startsAt: best[0], endsAt: best[1] });
      until = Math.max(until, row.endsAt);
    }
  }
  return out;
}

type UnitDb = { booking_id: string; unit: number; starts_at: string; ends_at: string };
const toUnit = (r: UnitDb): UnitTime => ({
  bookingId: r.booking_id,
  unit: r.unit,
  startsAt: Date.parse(r.starts_at),
  endsAt: Date.parse(r.ends_at),
});

async function externalUnits(tx: Tx, span: Span): Promise<UnitTime[]> {
  const { rows } = await tx.execute<UnitDb>(sql`
    SELECT b.id AS booking_id, u.unit, b.starts_at, b.ends_at
    FROM public.bookings b JOIN public.booking_spaces s ON s.id = b.space_id
    CROSS JOIN LATERAL unnest(s.units) AS u(unit)
    WHERE b.place_id = ${span.placeId} AND b.status = 'external'
      AND b.starts_at < ${time(span.endsAt)} AND b.ends_at > ${time(span.startsAt)}
      AND b.starts_at > ${time(span.startsAt)} - interval '7 days'`);
  return rows.map(toUnit);
}

/**
 * Lets the busy times around changed spans take their units again; only what
 * differs is written. For a locked place.
 */
export async function rebuildOccupancies(
  tx: Tx,
  clubId: string,
  changed: readonly Span[],
): Promise<void> {
  for (const segment of segments(changed)) {
    const near = await externalUnits(tx, segment);
    if (near.length === 0) continue;
    const affected = new Set(near.map((r) => r.bookingId));
    // What begins before these and reaches into them decides where they begin.
    const window: Span = {
      placeId: segment.placeId,
      startsAt: new Date(Math.min(...near.map((r) => r.startsAt))),
      endsAt: new Date(Math.max(...near.map((r) => r.endsAt))),
    };
    const all = await externalUnits(tx, window);
    const { rows: taken } = await tx.execute<UnitDb & { external: boolean }>(sql`
      SELECT o.booking_id, o.unit, o.starts_at, o.ends_at, b.status = 'external' AS external
      FROM public.booking_occupancies o JOIN public.bookings b ON b.id = o.booking_id
      WHERE o.place_id = ${segment.placeId}
        AND o.unit = ANY (${array([...new Set(all.map((r) => r.unit))])}::smallint[])
        AND o.ends_at > ${time(window.startsAt)} AND o.starts_at < ${time(window.endsAt)}
        AND o.ends_at < ${time(new Date(window.endsAt.getTime() + 8 * DAY))}`);
    const key = (r: UnitTime) => `${r.bookingId}:${r.unit}:${r.startsAt}:${r.endsAt}`;
    const wanted = new Map(
      pieces(all, taken.filter((r) => !r.external).map(toUnit))
        .filter((r) => affected.has(r.bookingId))
        .map((r) => [key(r), r]),
    );
    const has = taken.filter((r) => r.external && affected.has(r.booking_id)).map(toUnit);
    const stale = has.filter((r) => !wanted.has(key(r)));
    for (const r of has) wanted.delete(key(r));
    if (stale.length > 0) {
      await tx.execute(sql`
        DELETE FROM public.booking_occupancies o
        USING jsonb_to_recordset(${JSON.stringify(stale)}::jsonb) AS x("bookingId" uuid, unit smallint)
        WHERE o.booking_id = x."bookingId" AND o.unit = x.unit`);
    }
    if (wanted.size > 0) {
      const rows = [...wanted.values()].map((r) => ({
        b: r.bookingId,
        u: r.unit,
        s: new Date(r.startsAt),
        e: new Date(r.endsAt),
      }));
      await tx.execute(sql`
        INSERT INTO public.booking_occupancies (club_id, booking_id, place_id, unit, during)
        SELECT ${clubId}, x.b, ${segment.placeId}, x.u, tstzrange(x.s, x.e)
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
          AS x(b uuid, u smallint, s timestamptz, e timestamptz)`);
    }
  }
}

/** Every busy time of a place, from now on: its spaces have other units. */
export async function externalSpan(tx: Tx, placeId: string, now: Date): Promise<Span[]> {
  const { rows } = await tx.execute<{ a: string | null; b: string | null }>(sql`
    SELECT min(starts_at) AS a, max(ends_at) AS b FROM public.bookings
    WHERE place_id = ${placeId} AND status = 'external' AND ends_at > ${time(now)}`);
  const { a, b } = rows[0]!;
  return a && b ? [{ placeId, startsAt: new Date(a), endsAt: new Date(b) }] : [];
}

/** The occupancies of other people's times in the way of what is about to be confirmed. */
export async function giveWay(tx: Tx, bookingIds: readonly string[]): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.booking_occupancies o
    USING public.bookings mine, public.booking_spaces s, public.bookings x
    WHERE mine.id = ANY (${array(bookingIds)}::uuid[]) AND s.id = mine.space_id
      AND o.place_id = mine.place_id AND o.unit = ANY (s.units)
      AND o.ends_at > mine.starts_at AND o.starts_at < mine.ends_at
      AND x.id = o.booking_id AND x.status = 'external'`);
}

// --- The club's own bookings there ------------------------------------------------------

export interface OwnBooking {
  id: string;
  requestId: string;
  requestStatus: BookingRequestStatus;
  placeId: string;
  spaceId: string;
  units: number[];
  activityId: string | null;
  startsAt: Date;
  endsAt: Date;
  status: BookingStatus;
  ref: string | null;
  state: "asked" | "held" | "ended" | null;
}

type OwnDb = {
  id: string;
  request_id: string;
  request_status: BookingRequestStatus;
  place_id: string;
  space_id: string;
  units: number[];
  activity_id: string | null;
  starts_at: string;
  ends_at: string;
  status: BookingStatus;
  external_ref: string | null;
  external_state: OwnBooking["state"];
};
const toOwn = (r: OwnDb): OwnBooking => ({
  id: r.id,
  requestId: r.request_id,
  requestStatus: r.request_status,
  placeId: r.place_id,
  spaceId: r.space_id,
  units: r.units,
  activityId: r.activity_id,
  startsAt: new Date(r.starts_at),
  endsAt: new Date(r.ends_at),
  status: r.status,
  ref: r.external_ref,
  state: r.external_state,
});
const OWN = sql`b.id, b.request_id, r.status AS request_status, b.place_id, b.space_id,
  to_jsonb(s.units) AS units, b.activity_id, b.starts_at, b.ends_at, b.status, b.external_ref,
  b.external_state
  FROM public.bookings b JOIN public.booking_requests r ON r.id = b.request_id
  JOIN public.booking_spaces s ON s.id = b.space_id`;

/** The club's bookings with these IDs (the keys it was asked with) at these places, by time. */
export async function ownByIds(
  tx: Tx,
  placeIds: readonly string[],
  ids: readonly string[],
): Promise<OwnBooking[]> {
  if (ids.length === 0) return [];
  const { rows } = await tx.execute<OwnDb>(sql`
    SELECT ${OWN} WHERE b.id = ANY (${array(ids)}::uuid[])
      AND b.place_id = ANY (${array(placeIds)}::uuid[])
    ORDER BY b.starts_at, b.id`);
  return rows.map(toOwn);
}

/**
 * The club's coming confirmed times that the outside system has and that one
 * of these busy times takes. What it was never told of (booked before the
 * place was connected) is not among them.
 */
export async function ownTakenBy(
  tx: Tx,
  busy: readonly ExternalRow[],
  now: Date,
): Promise<OwnBooking[]> {
  if (busy.length === 0) return [];
  const rows = JSON.stringify(
    busy.map((w) => ({
      p: w.placeId,
      s: w.spaceId,
      a: w.startsAt,
      b: w.endsAt,
      early: new Date(w.startsAt.getTime() - 7 * DAY),
    })),
  );
  const found = await tx.execute<OwnDb>(sql`
    SELECT ${OWN}
    WHERE b.id IN (
      SELECT x.id FROM jsonb_to_recordset(${rows}::jsonb)
        AS w(p uuid, s uuid, a timestamptz, b timestamptz, early timestamptz)
      JOIN public.booking_spaces ws ON ws.id = w.s
      JOIN public.bookings x ON x.place_id = w.p AND x.status = 'confirmed'
        AND x.starts_at < w.b AND x.starts_at > w.early AND x.ends_at > w.a
      JOIN public.booking_spaces xs ON xs.id = x.space_id
      WHERE x.external_state = 'held' AND xs.units && ws.units
        AND x.ends_at > ${time(now)})
    ORDER BY b.starts_at, b.id`);
  return found.rows.map(toOwn);
}

/**
 * What is in the way of the club's booking: somebody else's time that the
 * outside system has said since `since`, under another reference, or another
 * confirmed booking of the club's than its own activity's.
 */
export async function inTheWayOf(
  tx: Tx,
  booking: OwnBooking,
  ref: string,
  since: Date | null,
): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.bookings x JOIN public.booking_spaces xs ON xs.id = x.space_id
    WHERE x.place_id = ${booking.placeId}
      AND xs.units && ${array(booking.units)}::smallint[]
      AND x.starts_at < ${time(booking.endsAt)} AND x.ends_at > ${time(booking.startsAt)}
      AND x.starts_at > ${time(new Date(booking.startsAt.getTime() - 7 * DAY))}
      AND ((x.status = 'external' AND x.external_ref <> ${ref}
          AND ${since ? sql`x.external_seen_at >= ${time(since)}` : sql`true`})
        OR (x.status = 'confirmed' AND x.id <> ${booking.id}
          AND ${booking.activityId ? sql`x.activity_id IS DISTINCT FROM ${booking.activityId}` : sql`true`}))
    LIMIT 1`);
  return rows.length > 0;
}

/** Whether the activity has booked or asked for another time since. */
export async function activityHasOther(tx: Tx, booking: OwnBooking): Promise<boolean> {
  if (booking.activityId === null) return false;
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.bookings WHERE activity_id = ${booking.activityId}
      AND status IN ('requested', 'confirmed') AND id <> ${booking.id} LIMIT 1`);
  return rows.length > 0;
}

/**
 * Locks the requests of these bookings, and of the times their activities
 * still have while these wait, by ID: the order everyone locks requests.
 */
export async function lockRequestsOfBookings(
  tx: Tx,
  clubId: string,
  bookingIds: readonly string[],
): Promise<void> {
  if (bookingIds.length === 0) return;
  await tx.execute(sql`
    SELECT id FROM public.booking_requests WHERE club_id = ${clubId} AND id = ANY (ARRAY(
      SELECT request_id FROM public.bookings WHERE id = ANY (${array(bookingIds)}::uuid[])
      UNION SELECT kept.request_id FROM public.bookings b
      JOIN public.bookings kept ON kept.activity_id = b.activity_id AND kept.status = 'confirmed'
      WHERE b.id = ANY (${array(bookingIds)}::uuid[])))
    ORDER BY id FOR UPDATE`);
}

export async function lockPlaces(tx: Tx, placeIds: readonly string[]): Promise<void> {
  await tx.execute(sql`
    SELECT id FROM public.booking_places WHERE id = ANY (${array(placeIds)}::uuid[])
    ORDER BY id FOR NO KEY UPDATE`);
}

/** What the outside system knows of bookings, and what they become. */
export async function mark(
  tx: Tx,
  rows: readonly {
    id: string;
    state: "asked" | "held" | "ended";
    /** Undefined: as it was. */
    ref?: string | null;
    status?: BookingStatus;
  }[],
): Promise<void> {
  if (rows.length === 0) return;
  await tx.execute(sql`
    UPDATE public.bookings b SET external_state = x.state,
      external_ref = coalesce(x.ref, b.external_ref), status = coalesce(x.status, b.status)
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
      AS x(id uuid, state text, ref text, status text)
    WHERE b.id = x.id AND (b.external_state, b.external_ref, b.status) IS DISTINCT FROM
      (x.state, coalesce(x.ref, b.external_ref), coalesce(x.status, b.status))`);
}

export async function freeUnits(tx: Tx, bookingIds: readonly string[]): Promise<void> {
  if (bookingIds.length === 0) return;
  await tx.execute(sql`
    DELETE FROM public.booking_occupancies WHERE booking_id = ANY (${array(bookingIds)}::uuid[])`);
}

/**
 * Requests that waited and of which nothing waits any more: answered, by how
 * many of their times were booked.
 */
export async function settleAnswered(
  tx: Tx,
  requestIds: readonly string[],
): Promise<{ id: string; status: BookingRequestStatus }[]> {
  if (requestIds.length === 0) return [];
  const { rows } = await tx.execute<{ id: string; status: BookingRequestStatus }>(sql`
    UPDATE public.booking_requests r SET decided_at = now(), status = CASE
        WHEN n.confirmed = 0 THEN 'declined' WHEN n.refused = 0 THEN 'approved'
        ELSE 'partly_approved' END
    FROM unnest(${array(requestIds)}::uuid[]) AS u(id) CROSS JOIN LATERAL (
      SELECT count(*) FILTER (WHERE status = 'requested') AS waiting,
        count(*) FILTER (WHERE status = 'confirmed') AS confirmed,
        count(*) FILTER (WHERE status IN ('declined', 'displaced')) AS refused
      FROM public.bookings WHERE request_id = u.id) n
    WHERE r.id = u.id AND n.waiting = 0
      -- A late yes after a no, too.
      AND (r.status = 'requested' OR (r.status IN ('declined', 'expired') AND n.confirmed > 0))
    RETURNING r.id, r.status`);
  return rows;
}

// --- What waits to be sent ---------------------------------------------------------------

/** What has begun needs no word any more. */
export async function forgetBegun(tx: Tx, placeIds: readonly string[], now: Date): Promise<void> {
  await tx.execute(sql`
    UPDATE public.bookings SET external_state = 'ended'
    WHERE place_id = ANY (${array(placeIds)}::uuid[]) AND starts_at <= ${time(now)}
      AND status IN ('cancelled', 'declined', 'displaced') AND external_state IN ('asked', 'held')`);
}

export async function toCancel(
  tx: Tx,
  placeIds: readonly string[],
  limit: number,
): Promise<{ id: string; ref: string | null }[]> {
  const { rows } = await tx.execute<{ id: string; external_ref: string | null }>(sql`
    SELECT id, external_ref FROM public.bookings
    WHERE place_id = ANY (${array(placeIds)}::uuid[])
      AND status IN ('cancelled', 'declined', 'displaced') AND external_state IN ('asked', 'held')
    ORDER BY starts_at, id LIMIT ${limit}`);
  return rows.map((r) => ({ id: r.id, ref: r.external_ref }));
}

/** Cancelled there: unless it has been booked again meanwhile, there is no more to say. */
export async function cancelledThere(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.bookings SET external_state = 'ended'
    WHERE id = ${id} AND status IN ('cancelled', 'declined', 'displaced')`);
}

export async function toAsk(
  tx: Tx,
  placeIds: readonly string[],
  now: Date,
  limit: number,
): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT b.id FROM public.bookings b JOIN public.booking_spaces s ON s.id = b.space_id
    WHERE b.place_id = ANY (${array(placeIds)}::uuid[]) AND b.status = 'requested'
      AND b.external_state IS DISTINCT FROM 'held' AND b.starts_at > ${time(now)}
      AND s.external_ref IS NOT NULL
    ORDER BY b.starts_at, b.id LIMIT ${limit}`);
  return rows.map((r) => r.id);
}

export interface Asking {
  id: string;
  placeId: string;
  space: string;
  startsAt: Date;
  endsAt: Date;
  purpose: string;
  clubName: string;
  organisationNumber: string | null;
  groupName: string | null;
}

/** About to be asked for: from now on the outside system may know of it. */
export async function markAsked(tx: Tx, id: string): Promise<Asking | null> {
  const { rows } = await tx.execute<{
    id: string;
    place_id: string;
    space: string;
    starts_at: string;
    ends_at: string;
    purpose: string;
    club_name: string;
    organisation_number: string | null;
    group_name: string | null;
  }>(sql`
    UPDATE public.bookings b SET external_state = 'asked'
    FROM public.booking_spaces s, public.booking_requests r
      LEFT JOIN public.groups g ON g.id = r.group_id, public.clubs c
    WHERE b.id = ${id} AND b.status = 'requested' AND s.id = b.space_id
      AND s.external_ref IS NOT NULL AND r.id = b.request_id AND c.id = b.club_id
    RETURNING b.id, b.place_id, s.external_ref AS space, b.starts_at, b.ends_at, r.purpose,
      c.name AS club_name, c.organization_number AS organisation_number, g.name AS group_name`);
  const r = rows[0];
  return r
    ? {
        id: r.id,
        placeId: r.place_id,
        space: r.space,
        startsAt: new Date(r.starts_at),
        endsAt: new Date(r.ends_at),
        purpose: r.purpose,
        clubName: r.club_name,
        organisationNumber: r.organisation_number,
        groupName: r.group_name,
      }
    : null;
}
