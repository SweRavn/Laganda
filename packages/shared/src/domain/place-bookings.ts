// SPDX-License-Identifier: AGPL-3.0-only
// Whether an activity has its bookable place (P3.15, ADR 0079), and what is in
// the way. Beside bookings.ts, because activities.ts needs it and the
// profiles, which everything else reaches, need activities.ts.
import { z } from "../zod.ts";

const instant = z.iso.datetime({ offset: true });

/**
 * Who a time is taken by, as everyone in the club sees it: the group's name,
 * or only that it is let or blocked. Never a person's name.
 */
export const BookingTakenBySchema = z.object({
  /** group, person, none, external (another system says so, P3.15 part D); clients treat a kind they do not know as let. */
  kind: z.string(),
  groupId: z.uuid().nullable(),
  groupName: z.string().nullable(),
});
export type BookingTakenBy = z.infer<typeof BookingTakenBySchema>;

export const BookingCollisionSchema = z.object({
  startsAt: instant,
  endsAt: instant,
  spaceName: z.string(),
  takenBy: BookingTakenBySchema,
});
export type BookingCollision = z.infer<typeof BookingCollisionSchema>;

/**
 * What became of the time an activity asks for at a bookable place. Those who
 * do not manage the activity are only told `confirmed` or `unconfirmed`.
 */
export const PLACE_BOOKING_STATUSES = [
  /** Booked. */
  "confirmed",
  /** Free, and waits to be decided. */
  "waiting",
  /** Something else has the time; the request waits. */
  "taken",
  /** The request was declined. */
  "declined",
  /** It was booked, and whoever owns the place took the time back (P3.15 part D). */
  "displaced",
  /** Nothing is booked or asked for. */
  "unbooked",
  "unconfirmed",
] as const;
export type PlaceBookingStatus = (typeof PLACE_BOOKING_STATUSES)[number];

export const ActivityPlaceBookingSchema = z
  .object({
    /** One of PLACE_BOOKING_STATUSES; clients treat one they do not know as not confirmed. */
    status: z.string(),
    /** The space that is booked or asked for. */
    spaceName: z.string().nullable(),
    /** For those who manage the activity: the request. */
    requestId: z.uuid().nullable(),
    /** The time that is still booked while a changed one waits. */
    kept: z.object({ startsAt: instant, endsAt: instant, spaceName: z.string() }).nullable(),
    /** What is in the way (at most a few), for those who manage the activity. */
    collisions: z.array(BookingCollisionSchema),
  })
  .openapi("ActivityPlaceBooking");
export type ActivityPlaceBooking = z.infer<typeof ActivityPlaceBookingSchema>;

/** The coming sessions of a series, or a programme's activities, at bookable places. */
export const SeriesPlaceBookingSchema = z
  .object({
    /** As for an activity: the one that matters most (taken, waiting, unbooked, confirmed). */
    status: z.string(),
    /** The one space they are at; null: several. */
    spaceName: z.string().nullable(),
    confirmed: z.int(),
    waiting: z.int(),
    taken: z.int(),
    /** Declined, or neither booked nor asked for. */
    unbooked: z.int(),
  })
  .openapi("SeriesPlaceBooking");
export type SeriesPlaceBooking = z.infer<typeof SeriesPlaceBookingSchema>;
