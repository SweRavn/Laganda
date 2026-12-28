// SPDX-License-Identifier: AGPL-3.0-only
// The booking-system capability (plugin API 1.6.0, P3.15 part D, ADR 0051 and
// 0079): a place in somebody else's booking system, a municipality's hall.
// The host owns the club's requests and its calendar; the system decides
// about its own hall. The plugin translates, and keeps nothing itself.
//
// - `sync` returns what has changed since a cursor, a page at a time: when
//   the spaces are busy, and what became of what the club asked for. No
//   cursor: everything in the window, the club's own bookings too, or the
//   host asks people to check those that are left out. The same cursor may come again and the
//   answer may be applied twice.
// - `request` and `cancel` carry the host's key (the booking's ID). The same
//   key books once, however often it is asked for: when an answer was lost
//   the host asks again with it.
// - No person is ever given to a booking system. What comes in is untrusted:
//   the host keeps times, spaces and statuses; names and free texts have no
//   field here and are refused.
// - A system that does not give a usable answer: throw an IntegrationError.

import { z } from "@laganda/shared";

import type { PluginContext } from "./context.ts";

const DAY_MS = 86_400_000;
/** At most this many changes a page, and spaces of one system. */
export const BOOKING_SYNC_PAGE = 500;
export const REMOTE_SPACES = 200;
/** One busy time is at most this long; a longer one (a renovation) is cut by the plugin or refused. */
const LONGEST_BUSY_MS = 400 * DAY_MS;

/** The system's own ID of a space or a booking: never a text about it. */
const ref = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,99}$/);
const instant = z.iso.datetime({ offset: true });

export const RemoteSpaceSchema = z
  .object({
    ref,
    /** What the system calls it ("Sporthallen, bana 1"), for whoever pairs it with the club's. */
    name: z.string().trim().min(1).max(100),
  })
  .strict();
export type RemoteSpace = z.infer<typeof RemoteSpaceSchema>;
export const RemoteSpacesSchema = z.array(RemoteSpaceSchema).max(REMOTE_SPACES);

export const BookingChangeSchema = z.discriminatedUnion("kind", [
  /** The spaces are busy, whoever has them; replaces what was said about `ref` before. */
  z
    .object({
      kind: z.literal("busy"),
      ref,
      spaces: z.array(ref).min(1).max(50),
      startsAt: instant,
      endsAt: instant,
      /** The time is the connected club's own in that system, however it was booked. */
      own: z.boolean(),
    })
    .strict()
    .refine(
      (b) => {
        const length = Date.parse(b.endsAt) - Date.parse(b.startsAt);
        return length > 0 && length <= LONGEST_BUSY_MS;
      },
      { message: "a time ends after it starts, within 400 days" },
    ),
  /** What `ref` said is no longer so. */
  z.object({ kind: z.literal("free"), ref }).strict(),
  /** What became of something the club asked for, by the host's key. */
  z
    .object({
      kind: z.literal("answer"),
      key: z.uuid(),
      ref,
      status: z.enum(["confirmed", "declined", "cancelled"]),
    })
    .strict(),
]);
export type BookingChange = z.infer<typeof BookingChangeSchema>;

export interface BookingSyncInput {
  /** From the page before; null: everything in the window. */
  cursor: string | null;
  /** The system's spaces the club has paired with its own: nothing else is needed. */
  spaces: string[];
  /** ISO times: what is before or after is not needed. */
  from: string;
  to: string;
}

export const BookingSyncPageSchema = z
  .object({
    changes: z.array(BookingChangeSchema).max(BOOKING_SYNC_PAGE),
    /** For the next page or the next sync. Never a credential: it is stored as it is. */
    cursor: z.string().min(1).max(2000),
    /** There is another page now. */
    more: z.boolean(),
    /** The cursor means nothing to the system any more: the host starts over without one. */
    expired: z.boolean().default(false),
  })
  .strict();
export type BookingSyncPage = z.infer<typeof BookingSyncPageSchema>;

/** Who books: only for a plugin that declares `bookingParty`. Never a person. */
export interface BookingParty {
  clubName: string;
  organisationNumber: string | null;
  /** The group the time is for. */
  groupName: string | null;
}

export interface BookingRequestInput {
  /** The host's ID of the booking: the same key never books twice. */
  key: string;
  space: string;
  startsAt: string;
  endsAt: string;
  /** Only when `bookingParty` is declared. */
  party?: BookingParty;
  /** The kind of activity (training, match, …), only when `bookingPurpose` is declared. */
  purpose?: string;
}

export const BookingAnswerSchema = z
  .object({
    status: z.enum(["waiting", "confirmed", "declined"]),
    /** The system's ID of the booking; null only when it was declined without one. */
    ref: ref.nullable(),
  })
  .strict()
  .refine((a) => a.status === "declined" || a.ref !== null, { message: "ref is missing" });
export type BookingAnswer = z.infer<typeof BookingAnswerSchema>;

export const BookingCancelSchema = z
  .object({
    /** `unknown`: the system has no such booking, which is just as well. */
    status: z.enum(["cancelled", "unknown"]),
  })
  .strict();
export type BookingCancel = z.infer<typeof BookingCancelSchema>;

export const DoneSchema = z.object({ done: z.literal(true) }).strict();
export type Done = z.infer<typeof DoneSchema>;

export interface BookingSystem {
  /** Whether the club's credentials work; the connection is active only after it. */
  check: (ctx: PluginContext) => Promise<Done>;
  /** The system's spaces the club may book. */
  spaces: (ctx: PluginContext) => Promise<RemoteSpace[]>;
  sync: (
    ctx: PluginContext,
    input: BookingSyncInput,
  ) => Promise<z.input<typeof BookingSyncPageSchema>>;
  request: (ctx: PluginContext, input: BookingRequestInput) => Promise<BookingAnswer>;
  /** `ref` is null when the answer to `request` was lost. */
  cancel: (
    ctx: PluginContext,
    input: { key: string; ref: string | null },
  ) => Promise<BookingCancel>;
  /**
   * Only with `integration.webhooks`: asks the system to tell `url` when
   * something has changed, signed with `secret` as the open specification
   * Standard Webhooks says (webhook-id, webhook-timestamp and
   * webhook-signature). It replaces what was asked for before. The host reads
   * nothing of what is sent but the signature: it only syncs sooner.
   */
  subscribe?: (ctx: PluginContext, input: { url: string; secret: string }) => Promise<Done>;
  unsubscribe?: (ctx: PluginContext) => Promise<Done>;
}
