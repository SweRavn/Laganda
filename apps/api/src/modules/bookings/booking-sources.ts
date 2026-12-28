// SPDX-License-Identifier: AGPL-3.0-only
// Places in somebody else's booking system (P3.15 part D, ADR 0079 decision
// 12): which places, what is asked for there, and what a sync changes here.
// The integrations module runs it (its handler for `booking-system`).
//
// - Whoever owns the place decides. The club asks; nothing is confirmed here
//   before the outside system has said so.
// - The outside system's busy times are rows of their own (`external`),
//   without a person or a text. They are replaced and deleted freely; the
//   club's own bookings never are: one that the owner takes back becomes
//   `displaced`, keeps its row, and its leader is told.
// - One that the outside system no longer lists stays booked, and whoever
//   asked for it is told once to check with the owner.
// - What the club has at the place without the outside system knowing of it
//   (booked before it was connected) is left alone and counted.
// - The booking is its own queue (`external_state`): written in the caller's
//   transaction, sent by a run afterwards, under the booking's ID as the key,
//   and marked as asked before it is sent. Asking twice books once.
// - The same page applied twice changes nothing the second time.
// - Locks: the connection (the run's lease), the requests, the places.

import { audit, outbox, type TenantContext, type Tx } from "@laganda/db";
import {
  BookingAnswerSchema,
  BookingCancelSchema,
  type BookingChange,
  type BookingRequestInput,
  BookingSyncPageSchema,
  DoneSchema,
  IntegrationError,
  RemoteSpacesSchema,
} from "@laganda/plugin-api";
import type { BookingSource, UpdateBookingSourceInput } from "@laganda/shared";
import { UpdateBookingSourceSchema } from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { parseInput } from "../../platform/domain/run.ts";
import type {
  IntegrationHandler,
  IntegrationRun,
  IntegrationsService,
} from "../integrations/index.ts";
import type { ActivityPlaces } from "./activity-places.ts";
import * as repo from "./booking-sources.repository.ts";
import * as bookings from "./bookings.repository.ts";

const DAY = 86_400_000;
/** The window that is fetched: from yesterday, as far ahead as the places are booked. */
const DAYS_AHEAD = 400;
/** Everything is listed again this often: what was missed is found then. */
const FULL_EVERY_MS = DAY;
/** Pages and requests of one run; the next one, at once, takes the rest. */
const PAGES_PER_RUN = 20;
const SENT_PER_RUN = 25;
/** A time in the calendar is at most a week (bookings_times). */
const LONGEST_MS = 7 * DAY;

type Busy = Extract<BookingChange, { kind: "busy" }>;
type Answer = Extract<BookingChange, { kind: "answer" }>;

/** The rows of one busy time: each paired space, a week at a time. */
export function externalRows(
  busy: Busy,
  spaceOf: ReadonlyMap<string, { placeId: string; spaceId: string }>,
): repo.ExternalRow[] {
  const end = Date.parse(busy.endsAt);
  return [...new Set(busy.spaces)].flatMap((outside) => {
    const space = spaceOf.get(outside);
    if (!space) return [];
    const rows: repo.ExternalRow[] = [];
    for (let from = Date.parse(busy.startsAt); from < end; from += LONGEST_MS) {
      rows.push({
        ...space,
        ref: busy.ref,
        startsAt: new Date(from),
        endsAt: new Date(Math.min(from + LONGEST_MS, end)),
      });
    }
    return rows;
  });
}

export class BookingSources implements IntegrationHandler {
  readonly capability = "booking-system" as const;
  readonly feature = "facility_booking" as const;
  private readonly integrations: IntegrationsService;
  private readonly activityPlaces: ActivityPlaces;
  private readonly now: () => Date;

  constructor(integrations: IntegrationsService, activityPlaces: ActivityPlaces, now: () => Date) {
    this.integrations = integrations;
    this.activityPlaces = activityPlaces;
    this.now = now;
    integrations.register(this);
  }

  // --- Which places --------------------------------------------------------------------

  async sourceInTx(
    tx: Tx,
    clubId: string,
    locationId: string,
    locale: string,
  ): Promise<BookingSource> {
    const place = await bookings.placeOfLocation(tx, clubId, locationId);
    if (!place) throw new DomainError("not_found");
    const connections = await this.integrations.connectionsInTx(tx, clubId, this.capability);
    return {
      connectionId: place.connectionId,
      systems: connections.map((c) => ({
        connectionId: c.id,
        pluginId: c.pluginId,
        name: this.integrations.nameOf(c.pluginId, locale),
        status: c.status,
        spaces: c.remoteSpaces,
      })),
      spaces: place.spaces.map((s) => ({ id: s.id, name: s.name, externalRef: s.externalRef })),
      unknownThere: place.connectionId ? await repo.unknownThere(tx, place.id, this.now()) : 0,
    };
  }

  /** Whose system decides about a place, and which of its spaces is which there. */
  async setSourceInTx(
    tx: Tx,
    { clubId }: TenantContext,
    locationId: string,
    input: UpdateBookingSourceInput,
  ): Promise<void> {
    const data = parseInput(UpdateBookingSourceSchema, input);
    const place = await bookings.placeOfLocation(tx, clubId, locationId);
    if (!place) throw new DomainError("not_found");
    const wanted = data.connectionId === null ? [] : data.spaces;
    if (data.connectionId !== null) {
      const connection = (
        await this.integrations.connectionsInTx(tx, clubId, this.capability)
      ).find((c) => c.id === data.connectionId);
      const outside = new Set(connection?.remoteSpaces.map((s) => s.ref));
      const inside = new Set(place.spaces.map((s) => s.id));
      const refs = wanted.flatMap((s) => (s.externalRef === null ? [] : [s.externalRef]));
      // An outside space is one of the club's, wherever it is.
      const elsewhere = new Set(
        (await repo.pairedPlaces(tx, data.connectionId))
          .filter((p) => p.id !== place.id)
          .flatMap((p) => p.spaces.map((s) => s.ref)),
      );
      if (
        !connection ||
        wanted.some((s) => !inside.has(s.id)) ||
        refs.some((ref) => !outside.has(ref) || elsewhere.has(ref)) ||
        new Set(refs).size !== refs.length ||
        new Set(wanted.map((s) => s.id)).size !== wanted.length
      ) {
        throw new DomainError("booking_source_invalid");
      }
    }
    const changed = place.connectionId !== data.connectionId;
    const connections = [place.connectionId, data.connectionId].filter((id) => id !== null);
    for (const id of [...new Set(connections)].sort())
      await this.integrations.startOverInTx(tx, id);
    if (changed) await repo.remindOfWaiting(tx, place.id, data.connectionId === null);
    await bookings.lockPlace(tx, clubId, { id: place.id });
    if (changed) await repo.forgetMissing(tx, place.id);
    if (place.connectionId !== null) await repo.dropExternal(tx, place.id, this.now());
    await repo.setSource(tx, place.id, data.connectionId, wanted);
    await audit.record(tx, {
      action: "booking_place.source_changed",
      resourceType: "booking_place",
      resourceId: place.id,
    });
  }

  /** A paired space has got other units: the busy times take them. */
  async spacesChangedInTx(tx: Tx, clubId: string, placeId: string): Promise<void> {
    await repo.rebuildOccupancies(tx, clubId, await repo.externalSpan(tx, placeId, this.now()));
  }

  /**
   * The club's own bookings stay as they are. Its places are turned off:
   * who decides about them now is for the club to say.
   */
  async disconnectedInTx(tx: Tx, connection: { id: string; clubId: string }): Promise<void> {
    const places = await repo.placesOf(tx, connection.id);
    for (const id of places) await repo.remindOfWaiting(tx, id, true);
    if (places.length > 0) await repo.lockPlaces(tx, places);
    for (const id of places) {
      await repo.dropExternal(tx, id, this.now());
      await repo.forgetMissing(tx, id);
      await repo.setSource(tx, id, null, [], { active: false });
      await audit.record(tx, {
        action: "booking_place.source_changed",
        resourceType: "booking_place",
        resourceId: id,
      });
    }
  }

  // --- The outside system -----------------------------------------------------------------

  async prepare(
    call: Parameters<IntegrationHandler["prepare"]>[0],
  ): Promise<{ ref: string; name: string }[]> {
    await call((p, ctx) => p.bookingSystem!.check(ctx), DoneSchema);
    return call((p, ctx) => p.bookingSystem!.spaces(ctx), RemoteSpacesSchema);
  }

  async subscribe(
    call: Parameters<IntegrationHandler["subscribe"]>[0],
    to: { url: string; secret: string },
  ): Promise<void> {
    await call((p, ctx) => p.bookingSystem!.subscribe!(ctx, to), DoneSchema);
  }

  async unsubscribe(call: Parameters<IntegrationHandler["unsubscribe"]>[0]): Promise<void> {
    await call((p, ctx) => p.bookingSystem!.unsubscribe!(ctx), DoneSchema);
  }

  /** One run: what has changed there, then what the club has cancelled, then what it asks for. */
  async run(run: IntegrationRun): Promise<void> {
    const places = await run.inTx((tx) => repo.pairedPlaces(tx, run.connection.id));
    if (places.length === 0) return;
    await this.fetch(run, places);
    await this.send(run, places);
  }

  private async fetch(run: IntegrationRun, places: readonly repo.PairedPlace[]): Promise<void> {
    const { clubId } = run.connection;
    const spaceOf = new Map(
      places.flatMap((p) => p.spaces.map((s) => [s.ref, { placeId: p.id, spaceId: s.id }])),
    );
    if (spaceOf.size === 0) return;
    const now = run.now();
    const placeIds = places.map((p) => p.id);
    const from = new Date(now.getTime() - DAY);
    const ahead = Math.min(Math.max(...places.map((p) => p.maxDaysAhead)) + 1, DAYS_AHEAD);
    const to = new Date(now.getTime() + ahead * DAY);
    const window = {
      spaces: [...spaceOf.keys()],
      from: from.toISOString(),
      to: to.toISOString(),
    };
    const listing = ({ fullStartedAt, fullAt }: IntegrationRun["progress"]) =>
      fullStartedAt !== null && (fullAt === null || fullAt < fullStartedAt);
    let { progress } = run;
    if (
      !listing(progress) &&
      (progress.fullAt === null || now.getTime() - progress.fullAt.getTime() > FULL_EVERY_MS)
    ) {
      progress = { ...progress, cursor: null };
    }
    let startedOver = false;
    for (let n = 0; ; n += 1) {
      if (n >= PAGES_PER_RUN || (n > 0 && run.timeIsUp())) {
        run.more = true;
        return;
      }
      const { cursor } = progress;
      const page = await run.call(
        (p, ctx) => p.bookingSystem!.sync(ctx, { ...window, cursor }),
        BookingSyncPageSchema,
      );
      if (page.expired) {
        // The system has forgotten where we were: once more from the beginning, and no more.
        if (cursor === null || startedOver) throw new IntegrationError("bad_answer");
        startedOver = true;
        progress = { ...progress, cursor: null };
        continue;
      }
      if (page.more && page.cursor === cursor) throw new IntegrationError("bad_answer");
      if (cursor === null) progress = { ...progress, fullStartedAt: now };
      const complete = !page.more && listing(progress);
      progress = { ...progress, cursor: page.cursor, ...(complete ? { fullAt: run.now() } : {}) };
      await run.inTx(async (tx) => {
        run.counts.received += await this.applyInTx(tx, clubId, {
          placeIds,
          spaceOf,
          changes: page.changes,
          since: progress.fullStartedAt,
          sweep: complete ? { from, to } : null,
        });
        await run.save(tx, progress);
      });
      if (!page.more) return;
    }
  }

  /**
   * What a page says, in one transaction: times that are free, times that are
   * busy, and answers to what the club asked for. How much it changed.
   */
  private async applyInTx(
    tx: Tx,
    clubId: string,
    page: {
      placeIds: readonly string[];
      spaceOf: ReadonlyMap<string, { placeId: string; spaceId: string }>;
      changes: readonly BookingChange[];
      /** When the listing began that the busy times are from; older ones may be gone. */
      since: Date | null;
      /** An answer given at once, newer than the busy times: what is in its way waits for the next fetch. */
      immediate?: boolean;
      /** The listing is complete: what it did not mention from here on is free. */
      sweep: { from: Date; to: Date } | null;
    },
  ): Promise<number> {
    const { placeIds } = page;
    const now = this.now();
    // The last word about each reference, and about each key.
    const latest = new Map<string, Busy | null>();
    const answers = new Map<string, Answer>();
    for (const change of page.changes) {
      if (change.kind === "answer") answers.set(change.key, change);
      else latest.set(change.ref, change.kind === "busy" ? change : null);
    }
    const refs = [...latest.keys()];
    const busyRows = [...latest.values()].flatMap((b) =>
      b === null ? [] : externalRows(b, page.spaceOf),
    );
    const ownBusy = new Set([...latest].flatMap(([ref, b]) => (b?.own ? [ref] : [])));
    const keys = [...answers.keys()];

    const takenBefore = await repo.ownTakenBy(tx, busyRows, now);
    await repo.lockRequestsOfBookings(tx, clubId, [...keys, ...takenBefore.map((b) => b.id)]);
    await repo.lockPlaces(tx, placeIds);

    const answered = await repo.ownByIds(tx, placeIds, keys);
    const own = await repo.ownRefs(tx, placeIds, refs);
    for (const b of answered) own.add(answers.get(b.id)!.ref);
    const foreign = busyRows.filter((r) => !own.has(r.ref));

    const spans =
      refs.length > 0 ? await repo.replaceExternal(tx, clubId, placeIds, refs, foreign, now) : [];
    if (page.sweep && page.since) {
      spans.push(...(await repo.sweepExternal(tx, placeIds, page.since, page.sweep.from)));
    }
    let changes = spans.length;

    // The owner gave a time of ours to somebody else.
    const displaced = new Map<string, repo.OwnBooking>();
    const theirs = foreign.filter((r) => !ownBusy.has(r.ref));
    for (const b of await repo.ownTakenBy(tx, theirs, now)) displaced.set(b.id, b);

    const marks: Parameters<typeof repo.mark>[1][number][] = [];
    const refused: repo.OwnBooking[] = [];
    const wanted: repo.OwnBooking[] = [];
    for (const b of answered) {
      const { status, ref } = answers.get(b.id)!;
      if (status !== "confirmed") {
        if (b.status === "confirmed") displaced.set(b.id, b);
        else if (b.status === "requested") refused.push(b);
        marks.push({ id: b.id, state: "ended", ref });
      } else if (displaced.has(b.id)) {
        marks.push({ id: b.id, state: "held", ref });
      } else if (b.status === "confirmed") {
        if (b.state !== "held" || b.ref !== ref) marks.push({ id: b.id, state: "held", ref });
      } else if (
        b.status === "requested" ||
        // They have changed their mind again, and nothing else has been arranged.
        ((b.status === "declined" || b.status === "displaced") &&
          b.startsAt > now &&
          !(await repo.activityHasOther(tx, b)))
      ) {
        wanted.push(b);
      } else {
        // The club has let it go: it is cancelled there next.
        marks.push({ id: b.id, state: "held", ref });
      }
    }
    for (const b of displaced.values()) {
      if (!marks.some((m) => m.id === b.id)) marks.push({ id: b.id, state: "held" });
    }
    await repo.mark(
      tx,
      marks.map((m) =>
        displaced.has(m.id)
          ? { ...m, status: "displaced" as const }
          : refused.some((b) => b.id === m.id)
            ? { ...m, status: "declined" as const }
            : m,
      ),
    );
    await repo.freeUnits(tx, [...displaced.keys()]);
    spans.push(...displaced.values());

    const confirmed: repo.OwnBooking[] = [];
    for (const b of wanted) {
      const { ref } = answers.get(b.id)!;
      if (await repo.inTheWayOf(tx, b, ref, page.since)) {
        // Theirs is somebody else's time too, or the club has it already.
        // Never two at once: ours gives way, and is cancelled there.
        if (page.immediate) {
          await repo.mark(tx, [{ id: b.id, state: "held", ref }]);
          continue;
        }
        const known = b.status === "requested" ? "declined" : b.status;
        if (b.status === "requested") refused.push(b);
        await repo.mark(tx, [{ id: b.id, state: "held", ref, status: known }]);
        continue;
      }
      // An activity that has moved lets go of its earlier time only now.
      await this.activityPlaces.releaseKeptInTx(tx, b.activityId ? [b.activityId] : []);
      await repo.giveWay(tx, [b.id]);
      await repo.mark(tx, [{ id: b.id, state: "held", ref }]);
      await bookings.confirm(tx, [b.id], 0);
      confirmed.push(b);
      spans.push(b);
    }
    await repo.seenThere(
      tx,
      placeIds,
      {
        refs: [...latest].flatMap(([ref, b]) => (b === null ? [] : [ref])),
        ids: [...answers.values()].flatMap((a) => (a.status === "confirmed" ? [a.key] : [])),
      },
      now,
    );
    const missing =
      page.sweep && page.since
        ? await repo.findMissing(tx, placeIds, page.since, { from: now, to: page.sweep.to })
        : [];
    changes += displaced.size + refused.length + confirmed.length + missing.length;
    await repo.rebuildOccupancies(tx, clubId, spans);
    await this.tellInTx(tx, clubId, {
      displaced: [...displaced.values()],
      missing,
      answered: [...refused, ...confirmed],
    });
    return changes;
  }

  /** What the leaders hear: one notice per request, however many times it was about. */
  private async tellInTx(
    tx: Tx,
    clubId: string,
    what: {
      displaced: readonly repo.OwnBooking[];
      missing: readonly { id: string; requestId: string }[];
      answered: readonly repo.OwnBooking[];
    },
  ): Promise<void> {
    const byRequest = new Map<string, string[]>();
    for (const b of what.displaced) {
      byRequest.set(b.requestId, [...(byRequest.get(b.requestId) ?? []), b.id]);
      await audit.record(tx, {
        action: "booking.displaced",
        resourceType: "booking",
        resourceId: b.id,
      });
    }
    for (const [requestId, bookingIds] of byRequest) {
      await outbox.publish(tx, "booking.displaced", { clubId, requestId, bookingIds });
    }
    const missing = new Map<string, string[]>();
    for (const b of what.missing) {
      missing.set(b.requestId, [...(missing.get(b.requestId) ?? []), b.id]);
    }
    for (const [requestId, bookingIds] of missing) {
      await outbox.publish(tx, "booking.missing", { clubId, requestId, bookingIds });
    }
    const requestIds = [...what.displaced, ...what.answered].map((b) => b.requestId);
    for (const { id, status } of await repo.settleAnswered(tx, [...new Set(requestIds)])) {
      await audit.record(tx, {
        action: `booking_request.${status as "approved" | "partly_approved" | "declined"}`,
        resourceType: "booking_request",
        resourceId: id,
      });
      await outbox.publish(tx, "booking_request.answered", { clubId, requestId: id });
    }
  }

  private async send(run: IntegrationRun, places: readonly repo.PairedPlace[]): Promise<void> {
    const { clubId } = run.connection;
    const placeIds = places.map((p) => p.id);
    const now = run.now();
    const { cancel, ask } = await run.inTx(async (tx) => {
      await repo.forgetBegun(tx, placeIds, now);
      const toCancel = await repo.toCancel(tx, placeIds, SENT_PER_RUN + 1);
      return { cancel: toCancel, ask: await repo.toAsk(tx, placeIds, now, SENT_PER_RUN + 1) };
    });
    let left = SENT_PER_RUN;
    let bad = 0;
    /** One that the system does not understand waits; the others go on. */
    const tolerant = async (fn: () => Promise<void>) => {
      if (left === 0 || run.timeIsUp()) {
        run.more = true;
        return;
      }
      left -= 1;
      try {
        await fn();
        run.counts.sent += 1;
      } catch (error) {
        if (!(error instanceof IntegrationError && error.code === "bad_answer")) throw error;
        bad += 1;
      }
    };
    for (const { id, ref } of cancel) {
      await tolerant(async () => {
        await run.call(
          (p, ctx) => p.bookingSystem!.cancel(ctx, { key: id, ref }),
          BookingCancelSchema,
        );
        await run.inTx((tx) => repo.cancelledThere(tx, id));
      });
    }
    const sends = new Set(run.plugin.manifest.data);
    for (const id of ask) {
      await tolerant(async () => {
        const asking = await run.inTx((tx) => repo.markAsked(tx, id));
        if (!asking) return;
        const input: BookingRequestInput = {
          key: id,
          space: asking.space,
          startsAt: asking.startsAt.toISOString(),
          endsAt: asking.endsAt.toISOString(),
          ...(sends.has("bookingParty")
            ? {
                party: {
                  clubName: asking.clubName,
                  organisationNumber: asking.organisationNumber,
                  groupName: asking.groupName,
                },
              }
            : {}),
          ...(sends.has("bookingPurpose") ? { purpose: asking.purpose } : {}),
        };
        const answer = await run.call(
          (p, ctx) => p.bookingSystem!.request(ctx, input),
          BookingAnswerSchema,
        );
        await run.inTx(async (tx) => {
          if (answer.status === "waiting") {
            await repo.mark(tx, [{ id, state: "held", ref: answer.ref }]);
            return;
          }
          const changed = await this.applyInTx(tx, clubId, {
            placeIds,
            immediate: true,
            spaceOf: new Map(),
            changes: [{ kind: "answer", key: id, ref: answer.ref ?? id, status: answer.status }],
            since: run.progress.fullStartedAt,
            sweep: null,
          });
          if (changed === 0) run.more = true;
        });
      });
    }
    if (bad > 0 && run.counts.sent === 0) throw new IntegrationError("bad_answer");
  }
}
