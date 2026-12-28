// SPDX-License-Identifier: AGPL-3.0-only
// Activities, series and programmes book their place (P3.15 part C, ADR
// 0079), in the transaction that saves them. The activities module knows
// nothing of it: these are its hooks, and they write only bookings' tables.
//
// - Saving never fails because of a place. A time is confirmed at once when
//   its group books directly (or the caller decides) and it is free;
//   otherwise it is asked for, also when something is in the way or the
//   place's rules would refuse it: whoever decides may say yes.
// - A changed time keeps the confirmed one until the new one is confirmed.
//   Cancelling, deleting or moving away frees it at once.
// - One request per space, group and outcome: a series with two collisions is
//   a confirmed request and one that waits. The daily extension joins what
//   already waits, so that nobody gets a new question every week.
// - Everyone who writes takes the same locks in the same order (requests,
//   then places, by ID); a race that still reaches the constraint is
//   `space_taken`.
// - The number of statements is the same for one activity and a year of them.

import { audit, databaseError, isExclusionViolation, outbox, type SQL, type Tx } from "@laganda/db";
import {
  type ActivityPlaceBooking,
  type BookingCollision,
  type BookingPurpose,
  bookingRuleProblem,
  type BookingSpace,
  type EntitlementFeature,
  freeCancellationUntil,
  isoWeekday,
  localDate,
  type SeriesPlaceBooking,
  spacesCollide,
  uuidv7,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import type {
  ActivityChange,
  ActivityHook,
  ActivityRow,
  PlaceBookings,
  SeriesSplit,
} from "../activities/index.ts";
import * as repo from "./bookings.repository.ts";

const FEATURE: EntitlementFeature = "facility_booking";
/** A booking is at most a week (bookings_times): a longer camp is agreed with the place by hand. */
const LONGEST_MS = 7 * 86_400_000;
/** What an activity is for, as everyone sees it in the place's calendar. */
const PURPOSES: Record<ActivityRow["kind"], BookingPurpose> = {
  training: "training",
  match: "match",
  meeting: "meeting",
  other: "other",
};
const NONE: PlaceBookings = new Map();

export interface BookingEntitlements {
  has: (clubId: string, feature: EntitlementFeature) => Promise<boolean>;
  known: (clubId: string, feature: EntitlementFeature) => boolean;
}

/** A time to be booked, and what has it now. */
export interface Candidate extends repo.WantedTime {
  /** Its activity's own booking gives way to it. */
  activityId: string | null;
}

const overlaps = (a: repo.WantedTime, b: repo.WantedTime) =>
  a.placeId === b.placeId &&
  a.startsAt < b.endsAt &&
  b.startsAt < a.endsAt &&
  spacesCollide(a.units, b.units);

/** What is in the way of each time, apart from its own activity. */
export function inTheWay(
  times: readonly Pick<Candidate, "activityId">[],
  rows: readonly repo.CollisionRow[],
): repo.CollisionRow[][] {
  const found: repo.CollisionRow[][] = times.map(() => []);
  for (const row of rows) {
    const { activityId } = times[row.index]!;
    if (activityId === null || row.activityId !== activityId) found[row.index]!.push(row);
  }
  return found;
}

/**
 * Which of the times can be booked together, by index, the first ones first.
 * A time that is held by an activity which itself moves away in the same
 * change is free.
 */
export function bookable(
  times: readonly Candidate[],
  blockers: readonly (readonly repo.CollisionRow[])[],
  allowed: (index: number) => boolean = () => true,
): Set<number> {
  const accepted = new Set<number>();
  const moved = new Set<string>();
  for (let more = true; more;) {
    more = false;
    times.forEach((time, i) => {
      if (accepted.has(i) || !allowed(i)) return;
      if (blockers[i]!.some((b) => b.activityId === null || !moved.has(b.activityId))) return;
      for (const j of accepted) if (overlaps(times[j]!, time)) return;
      accepted.add(i);
      if (time.activityId) moved.add(time.activityId);
      more = true;
    });
  }
  return accepted;
}

export const toCollision = (c: repo.CollisionRow): BookingCollision => ({
  startsAt: c.startsAt.toISOString(),
  endsAt: c.endsAt.toISOString(),
  spaceName: c.spaceName,
  takenBy: c.takenBy,
});

/** An activity whose place has to be asked for. */
interface Asking extends Candidate {
  activity: ActivityRow;
  activityId: string;
  place: repo.PlaceRow;
  spaceId: string;
  spaceName: string;
  /** The time it keeps until this one is confirmed. */
  confirmed: repo.LiveBooking | null;
  /** The request it already has for exactly this. */
  asked: repo.LiveBooking | null;
}

export class ActivityPlaces implements ActivityHook {
  private readonly entitlements: BookingEntitlements;
  private readonly now: () => Date;
  /** Tells the connections of places in outside systems that something waits (part D). */
  private readonly wake: (tx: Tx, connectionIds: readonly string[]) => Promise<void>;

  constructor(
    entitlements: BookingEntitlements,
    now: () => Date,
    wake: ActivityPlaces["wake"] = () => Promise.resolve(),
  ) {
    this.entitlements = entitlements;
    this.now = now;
    this.wake = wake;
  }

  async beforeJob(clubId: string): Promise<void> {
    await this.entitlements.has(clubId, FEATURE);
  }

  createdInTx(tx: Tx, change: ActivityChange): Promise<PlaceBookings> {
    return this.safely(() => this.follow(tx, change, { created: true }));
  }

  changedInTx(tx: Tx, change: ActivityChange): Promise<PlaceBookings> {
    return this.safely(() => this.follow(tx, change));
  }

  /** A place that has just been turned on: what is planned there is booked where it fits. */
  adoptInTx(tx: Tx, change: ActivityChange): Promise<PlaceBookings> {
    return this.follow(tx, change, { created: true, adopt: true });
  }

  removedInTx(tx: Tx, clubId: string, activityIds: readonly string[]): Promise<void> {
    return this.safely(async () => {
      await repo.lockRequestsOf(tx, clubId, activityIds, null);
      if ((await repo.lockPlacesOf(tx, clubId, [], activityIds)) === 0) return;
      const now = this.now();
      const live = await repo.liveBookings(tx, activityIds);
      await this.release(
        tx,
        live.filter((b) => b.status === "requested" || b.startsAt > now),
        false,
      );
    });
  }

  seriesSplitInTx(tx: Tx, split: SeriesSplit): Promise<void> {
    return repo.moveRequestsToSeries(tx, split.fromSeriesId, split.toSeriesId, split.onDate);
  }

  async checkSpacesInTx(
    tx: Tx,
    clubId: string,
    spaces: readonly { locationId: string; spaceId: string }[],
  ): Promise<void> {
    if (!(await repo.spacesAtLocations(tx, clubId, spaces))) throw new DomainError("not_found");
  }

  async placeInTx(tx: Tx, activity: ActivityRow): Promise<ActivityPlaceBooking | null> {
    const place = await repo.placeOfActivity(
      tx,
      activity.clubId,
      activity.id,
      activity.locationId!,
    );
    if (!place) return null;
    const now = this.now();
    const here = (b: (typeof place.bookings)[number]) =>
      b.here &&
      Date.parse(b.startsAt) === activity.startsAt.getTime() &&
      Date.parse(b.endsAt) === activity.endsAt.getTime() &&
      (activity.spaceId === null
        ? b.units.length >= place.unitCount
        : b.spaceId === activity.spaceId);
    const confirmed = place.bookings.find((b) => b.status === "confirmed");
    const kept =
      confirmed && !here(confirmed) && Date.parse(confirmed.startsAt) > now.getTime()
        ? {
            startsAt: new Date(confirmed.startsAt).toISOString(),
            endsAt: new Date(confirmed.endsAt).toISOString(),
            spaceName: confirmed.spaceName,
          }
        : null;
    if (confirmed && here(confirmed)) {
      return {
        status: "confirmed",
        spaceName: confirmed.spaceName,
        requestId: confirmed.requestId,
        kept: null,
        collisions: [],
      };
    }
    // What was never booked is of no interest once the activity has begun.
    if (activity.startsAt <= now) return null;
    const asked = place.bookings.find((b) => b.status === "requested");
    const latest =
      asked ??
      place.bookings.find((b) => (b.status === "declined" || b.status === "displaced") && here(b));
    const { clubId } = activity;
    if (!latest && !(place.open && this.entitlements.known(clubId, FEATURE))) return null;
    return {
      status: !latest
        ? "unbooked"
        : !asked
          ? latest.status
          : asked.collisions.length > 0
            ? "taken"
            : "waiting",
      spaceName: latest?.spaceName ?? null,
      requestId: latest?.requestId ?? null,
      kept,
      collisions: (asked?.collisions ?? []).map((c) => ({
        ...c,
        startsAt: new Date(c.startsAt).toISOString(),
        endsAt: new Date(c.endsAt).toISOString(),
      })),
    };
  }

  async placesInTx(tx: Tx, clubId: string, coming: SQL): Promise<SeriesPlaceBooking | null> {
    const n = await repo.placesOfActivities(tx, clubId, coming);
    // Without the feature only what was booked before is of interest.
    if (!this.entitlements.known(clubId, FEATURE)) n.unbooked = 0;
    if (n.confirmed + n.waiting + n.taken + n.unbooked === 0) return null;
    const status = (["taken", "waiting", "unbooked"] as const).find((s) => n[s] > 0);
    return { ...n, status: status ?? "confirmed" };
  }

  // --- Internals --------------------------------------------------------------------------

  /** Saving an activity answers a lost race, or a deadlock, with a conflict to try again. */
  private async safely<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (
        isExclusionViolation(error, "booking_occupancies_free") ||
        databaseError(error)?.code === "40P01"
      ) {
        throw new DomainError("space_taken");
      }
      throw error;
    }
  }

  private async follow(
    tx: Tx,
    change: ActivityChange,
    options: { created?: boolean; adopt?: boolean } = {},
  ): Promise<PlaceBookings> {
    const { clubId, activities } = change;
    const now = this.now();
    const ids = options.created ? [] : activities.map((a) => a.id);
    const coming = (a: ActivityRow) => a.status === "scheduled" && a.startsAt > now;
    const locationIds = [
      ...new Set(activities.flatMap((a) => (a.locationId && coming(a) ? [a.locationId] : []))),
    ];
    if (ids.length === 0 && locationIds.length === 0) return NONE;
    const seriesId = change.extension ? (activities[0]?.seriesId ?? null) : null;
    const open = options.created ? [] : await repo.lockRequestsOf(tx, clubId, ids, seriesId);
    if ((await repo.lockPlacesOf(tx, clubId, locationIds, ids)) === 0) return NONE;
    const live = new Map<string, repo.LiveBooking[]>();
    for (const b of ids.length > 0 ? await repo.liveBookings(tx, ids) : []) {
      live.set(b.activityId, [...(live.get(b.activityId) ?? []), b]);
    }
    const places = new Map(
      (locationIds.length > 0 ? await repo.placesOfLocations(tx, clubId, locationIds) : []).map(
        (p) => [p.locationId, p],
      ),
    );
    const entitled = this.entitlements.known(clubId, FEATURE);
    const decides = change.holds("club.bookings.decide");

    const result = new Map<string, ActivityPlaceBooking>();
    const released: repo.LiveBooking[] = [];
    const asking: Asking[] = [];
    const wholes = new Map<string, BookingSpace>();
    for (const activity of activities) {
      const booked = live.get(activity.id) ?? [];
      const confirmed = booked.find((b) => b.status === "confirmed") ?? null;
      const asked = booked.find((b) => b.status === "requested") ?? null;
      const place = coming(activity) ? places.get(activity.locationId ?? "") : undefined;
      if (!place) {
        // Cancelled, moved away or already begun: what is to come is free again.
        released.push(...booked.filter((b) => b.status === "requested" || b.startsAt > now));
        continue;
      }
      const same = (b: repo.LiveBooking | null): b is repo.LiveBooking =>
        b !== null &&
        b.placeId === place.id &&
        b.startsAt.getTime() === activity.startsAt.getTime() &&
        b.endsAt.getTime() === activity.endsAt.getTime() &&
        (activity.spaceId === null
          ? b.units.length >= place.unitCount
          : b.spaceId === activity.spaceId);
      if (same(confirmed)) {
        if (asked) released.push(asked);
        result.set(activity.id, state("confirmed", confirmed));
        continue;
      }
      let space: (BookingSpace & { externalRef?: string | null }) | undefined =
        activity.spaceId === null
          ? (place.spaces.find((s) => s.units.length >= place.unitCount) ?? wholes.get(place.id))
          : place.spaces.find((s) => s.id === activity.spaceId);
      const repeats = same(asked) ? asked : null;
      // A place that is turned off, or a space that can no longer be booked,
      // takes no new requests; what was booked at another time is let go.
      const takes =
        place.open &&
        entitled &&
        (activity.spaceId === null || space !== undefined) &&
        // A place in an outside system: only what is paired with a space there.
        (place.connectionId === null || Boolean(space && paired(space))) &&
        activity.endsAt.getTime() - activity.startsAt.getTime() <= LONGEST_MS;
      if (!takes && !repeats) {
        released.push(...booked);
        if (place.open && entitled) {
          result.set(activity.id, {
            status: "unbooked",
            spaceName: null,
            requestId: null,
            kept: null,
            collisions: [],
          });
        }
        continue;
      }
      if (!space && !repeats) {
        space = await repo.hiddenWhole(tx, clubId, place);
        wholes.set(place.id, space);
      }
      if (asked && !repeats) released.push(asked);
      asking.push({
        activity,
        activityId: activity.id,
        place,
        placeId: place.id,
        spaceId: repeats?.spaceId ?? space!.id,
        spaceName: repeats?.spaceName ?? space!.name,
        units: repeats?.units ?? space!.units,
        startsAt: activity.startsAt,
        endsAt: activity.endsAt,
        confirmed,
        asked: repeats,
      });
    }

    const blockers = inTheWay(asking, await repo.collisions(tx, asking));
    const accepted = bookable(
      asking,
      blockers,
      (i) =>
        asking[i]!.asked === null &&
        // Whoever owns the place decides, in their own system (part D).
        asking[i]!.place.connectionId === null &&
        (options.adopt || this.direct(asking[i]!, decides, now)),
    );
    for (const i of accepted) {
      const { confirmed } = asking[i]!;
      if (confirmed) released.push(confirmed);
    }
    await this.release(tx, released, decides);
    const requests = await this.ask(tx, change, asking, accepted, open, {
      adopt: options.adopt ?? false,
      decides,
    });
    asking.forEach((a, i) => {
      const taken = blockers[i]!;
      // Another activity of the same change may have got it.
      const status = accepted.has(i)
        ? "confirmed"
        : taken.length > 0 || [...accepted].some((j) => overlaps(asking[j]!, a))
          ? "taken"
          : "waiting";
      result.set(a.activityId, {
        status,
        spaceName: a.spaceName,
        requestId: a.asked?.requestId ?? requests.get(a.activityId)!,
        kept:
          status !== "confirmed" && a.confirmed && a.confirmed.startsAt > now
            ? {
                startsAt: a.confirmed.startsAt.toISOString(),
                endsAt: a.confirmed.endsAt.toISOString(),
                spaceName: a.confirmed.spaceName,
              }
            : null,
        collisions: status === "confirmed" ? [] : taken.map(toCollision),
      });
    });
    return result;
  }

  /** What these activities have confirmed: a new time is about to take its place. */
  async releaseKeptInTx(tx: Tx, activityIds: readonly string[]): Promise<void> {
    if (activityIds.length === 0) return;
    const live = await repo.liveBookings(tx, activityIds);
    await this.release(
      tx,
      live.filter((b) => b.status === "confirmed"),
      true,
    );
  }

  /** Whether a time is confirmed at once when it is free. */
  private direct({ place, startsAt, endsAt }: Asking, decides: boolean, now: Date): boolean {
    if (decides) return true;
    if (place.directFor !== "groups") return false;
    const { timeZone } = place;
    const date = localDate(startsAt, timeZone);
    return (
      place.directWeekdays.includes(isoWeekday(date)) &&
      bookingRuleProblem([{ date, startsAt, endsAt }], place, { now, timeZone }) === null
    );
  }

  /** Lets times go; a request with none left is cancelled. */
  private async release(
    tx: Tx,
    bookings: readonly repo.LiveBooking[],
    decides: boolean,
  ): Promise<void> {
    if (bookings.length === 0) return;
    const now = this.now();
    const rows = bookings.map((b) => ({
      id: b.id,
      requestId: b.requestId,
      late:
        b.status === "confirmed" &&
        !decides &&
        now > freeCancellationUntil(b.startsAt, b.freeCancelDays),
    }));
    await repo.cancelBookings(tx, rows, null);
    await this.wake(tx, connectionsOf(bookings));
    const statuses = await repo.settleMany(tx, [...new Set(rows.map((r) => r.requestId))]);
    await audit.recordMany(tx, [
      ...[...statuses].flatMap(([id, status]) =>
        status === "cancelled"
          ? [
              {
                action: "booking_request.cancelled" as const,
                resourceType: "booking_request" as const,
                resourceId: id,
              },
            ]
          : [],
      ),
      ...rows.flatMap((r) =>
        r.late || statuses.get(r.requestId) !== "cancelled"
          ? [
              {
                action: r.late
                  ? ("booking.cancelled_late" as const)
                  : ("booking.cancelled" as const),
                resourceType: "booking" as const,
                resourceId: r.id,
              },
            ]
          : [],
      ),
    ]);
  }

  /** The requests of these times; the request of each activity. */
  private async ask(
    tx: Tx,
    change: ActivityChange,
    asking: readonly Asking[],
    accepted: ReadonlySet<number>,
    open: readonly repo.OpenRequest[],
    options: { adopt: boolean; decides: boolean },
  ): Promise<Map<string, string>> {
    const { clubId } = change;
    const requests = new Map<
      string,
      repo.ActivityRequest & { bookings: repo.ActivityRequest["bookings"][number][] }
    >();
    const joined = new Set<string>();
    const requestOf = new Map<string, string>();
    asking.forEach((a, i) => {
      if (a.asked) return;
      const { activity } = a;
      const confirmed = accepted.has(i);
      const groupId = change.groupOf(activity.id);
      const purpose = PURPOSES[activity.kind];
      const of = activity.seriesId ?? activity.programmeId ?? activity.id;
      const key = [of, a.spaceId, groupId, purpose, confirmed].join();
      let request = requests.get(key);
      if (!request) {
        const waits =
          !confirmed && change.extension
            ? open.find(
                (r) =>
                  r.seriesId === activity.seriesId &&
                  r.spaceId === a.spaceId &&
                  r.groupId === groupId,
              )
            : undefined;
        if (waits) joined.add(waits.id);
        request = {
          id: waits?.id ?? uuidv7(),
          placeId: a.placeId,
          spaceId: a.spaceId,
          groupId,
          seriesId: activity.seriesId,
          programmeId: activity.programmeId,
          purpose,
          confirmed,
          decided: confirmed && options.decides,
          elsewhere: a.place.connectionId !== null,
          requestedBy: activity.createdByPersonId,
          bookings: [],
        };
        requests.set(key, request);
      }
      request.bookings.push({
        id: uuidv7(),
        activityId: activity.id,
        startsAt: a.startsAt,
        endsAt: a.endsAt,
      });
      requestOf.set(activity.id, request.id);
    });
    if (requests.size === 0) return requestOf;
    const all = [...requests.values()];
    const fresh = all.filter((r) => !joined.has(r.id));
    await repo.insertActivityRequests(tx, clubId, all, joined, options.adopt);
    await repo.settleMany(tx, [...joined]);
    const booked = all.flatMap((r) => (r.confirmed ? r.bookings.map((b) => b.id) : []));
    if (booked.length > 0) await repo.occupy(tx, booked, 0);
    await audit.recordMany(
      tx,
      fresh.flatMap((r) =>
        (r.confirmed
          ? (["booking_request.created", "booking_request.approved"] as const)
          : (["booking_request.created"] as const)
        ).map((action) => ({ action, resourceType: "booking_request" as const, resourceId: r.id })),
      ),
    );
    await this.wake(tx, connectionsOf(asking.filter((a) => !a.asked).map((a) => a.place)));
    const waiting = options.adopt ? [] : fresh.filter((r) => !r.confirmed && !r.elsewhere);
    if (waiting.length > 0) {
      await outbox.publishMany(
        tx,
        "booking_request.created",
        waiting.map((r) => ({ clubId, requestId: r.id })),
      );
    }
    return requestOf;
  }
}

const connectionsOf = (rows: readonly { connectionId: string | null }[]) =>
  rows.flatMap((r) => (r.connectionId === null ? [] : [r.connectionId]));

const paired = (space: { externalRef?: string | null }) => Boolean(space.externalRef);

const state = (status: "confirmed", b: repo.LiveBooking): ActivityPlaceBooking => ({
  status,
  spaceName: b.spaceName,
  requestId: b.requestId,
  kept: null,
  collisions: [],
});
