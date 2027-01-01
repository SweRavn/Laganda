// SPDX-License-Identifier: AGPL-3.0-only
// Facility booking (P3.15 part A, ADR 0079; docs/seed-data.md): Strandvikens
// sporthall is booked by its courts. Three courts and two halves of the same
// floor do not nest, so the hall has six units. Groups book directly except
// on Sundays; F2017's trainings have half A and Herr senior's the whole hall,
// booked by the activities themselves (part C); F2017 asks
// for ten Sundays, two of which are taken by the floor's cleaning; Anna asks
// for court 3 for Elsa's birthday. IKN's hall belongs to somebody else: the
// fake booking system decides about it (part D), where the school has court 1
// in the afternoons, one of the club's times waits and one was taken back.
// FIL does not book places.

import { sql, type TenantContext } from "@laganda/db";
import { addDays } from "@laganda/shared";

import { fakeBookingAt } from "../../plugins.ts";
import type { DemoResult, DemoStep, SeedEnvironment } from "../environment.ts";
import {
  CHILDRENS_PARTY,
  F2017_SUNDAYS,
  FLOOR_CLEANING,
  HALL_BUFFER_MINUTES,
  weekdayIn,
} from "../hall.ts";
import { DEMO_ACTIVITY_IDS } from "./activities.ts";

/** Fixed IDs of the demo's place, spaces and the two requests that wait. */
export const DEMO_BOOKING_IDS = {
  hall: "0199a000-0000-7000-8079-000000000001",
  whole: "0199a000-0000-7000-8079-000000000002",
  halfA: "0199a000-0000-7000-8079-000000000003",
  halfB: "0199a000-0000-7000-8079-000000000004",
  court1: "0199a000-0000-7000-8079-000000000005",
  court2: "0199a000-0000-7000-8079-000000000006",
  court3: "0199a000-0000-7000-8079-000000000007",
  sundays: "0199a000-0000-7000-8079-000000000008",
  birthday: "0199a000-0000-7000-8079-000000000009",
  norrbacka: "0199a000-0000-7000-8079-00000000000a",
} as const;

export const bookingsDemoStep: DemoStep = {
  name: "bookings",
  async run(env, _data, core) {
    const id = (key: string) => {
      const found = core.ids.get(key);
      if (!found) throw new Error(`bookings seed: unknown key ${key}`);
      return found;
    };
    const as = (person: string): TenantContext => ({
      actorKind: "person",
      personId: id(person),
      clubId: id("svk"),
      requestId: "seed:bookings",
    });
    const s = env.services.bookings;
    const today = env.clock.day("now");
    /** The date of an ISO weekday in the week `weeks` from this one. */
    const weekday = (weeks: number, iso: number) => weekdayIn(today, weeks, iso);

    const all = [1, 2, 3, 4, 5, 6, 7];
    const spaces = [
      { id: DEMO_BOOKING_IDS.whole, name: "Hela hallen", units: [1, 2, 3, 4, 5, 6] },
      { id: DEMO_BOOKING_IDS.halfA, name: "Halva A", units: [1, 2, 3] },
      { id: DEMO_BOOKING_IDS.halfB, name: "Halva B", units: [4, 5, 6] },
      { id: DEMO_BOOKING_IDS.court1, name: "Bana 1", units: [1, 2] },
      { id: DEMO_BOOKING_IDS.court2, name: "Bana 2", units: [3, 4] },
      { id: DEMO_BOOKING_IDS.court3, name: "Bana 3", units: [5, 6] },
    ];
    const setup = {
      unitCount: 6,
      slotMinutes: 15 as const,
      maxDaysAhead: 400,
      minHoursBefore: 0,
      bufferMinutes: HALL_BUFFER_MINUTES,
      freeCancelDays: 7,
      directFor: "groups" as const,
      directWeekdays: all.slice(0, 6),
      membersMayRent: true,
      hours: {
        weekly: all.map((day) => ({ weekday: day, opens: "07:00", closes: "22:00" })),
        dates: [],
      },
      confirm: true,
    };
    // Prepared first, so that F2017 has chosen its half when the hall is turned
    // on: then every coming training and home match there gets its booking.
    await s.updateSetup(
      as("mats"),
      DEMO_ACTIVITY_IDS.strandvikenHall,
      {
        ...setup,
        active: false,
        spaces: spaces.map(({ name, units }) => ({ name, units })),
      },
      {
        placeId: DEMO_BOOKING_IDS.hall,
        spaces: Object.fromEntries(spaces.map((space) => [space.name, space.id])),
      },
    );
    await env.services.activities.updateSeries(as("erik"), DEMO_ACTIVITY_IDS.svkF2017Series, {
      from: addDays(today, 1),
      spaceId: DEMO_BOOKING_IDS.halfA,
    });
    await s.updateSetup(as("mats"), DEMO_ACTIVITY_IDS.strandvikenHall, {
      ...setup,
      active: true,
      spaces,
    });

    const leader = { decide: false };
    const decides = { decide: true };
    const weekly = (weeks: number, iso: number, times: number) => ({
      date: weekday(weeks, iso),
      repeatUntil: weekday(weeks + times - 1, iso),
    });
    // The floor is cleaned on two Sundays, in the way of F2017's ten. Nothing
    // else may be in the way of these: a time nobody rents is free or refused.
    for (const weeks of FLOOR_CLEANING.weeks) {
      await s.requestForClub(
        as("mats"),
        {
          renter: "none",
          spaceId: DEMO_BOOKING_IDS.halfB,
          purpose: "cleaning",
          date: weekday(weeks, FLOOR_CLEANING.weekday),
          startTime: FLOOR_CLEANING.start,
          endTime: FLOOR_CLEANING.end,
        },
        decides,
      );
    }
    await s.requestForGroup(
      as("erik"),
      id("svk-f2017"),
      {
        spaceId: DEMO_BOOKING_IDS.whole,
        purpose: "match",
        note: "Hemmamatcher under våren. Vi behöver läktaren också.",
        ...weekly(F2017_SUNDAYS.firstWeek, F2017_SUNDAYS.weekday, F2017_SUNDAYS.times),
        startTime: F2017_SUNDAYS.start,
        endTime: F2017_SUNDAYS.end,
      },
      leader,
      { id: DEMO_BOOKING_IDS.sundays },
    );
    await s.requestForClub(
      as("anna"),
      {
        renter: "me",
        spaceId: DEMO_BOOKING_IDS.court3,
        purpose: "party",
        note: "Barnkalas, ungefär tolv barn. Vi städar efter oss.",
        date: weekday(CHILDRENS_PARTY.week, CHILDRENS_PARTY.weekday),
        startTime: CHILDRENS_PARTY.start,
        endTime: CHILDRENS_PARTY.end,
      },
      leader,
      { id: DEMO_BOOKING_IDS.birthday },
    );
    await elsewhere(env, core);
  },
};

/** Norrbackahallen, whose owner has a booking system of their own. */
async function elsewhere(env: SeedEnvironment, core: DemoResult): Promise<void> {
  const clubId = core.ids.get("ikn")!;
  const ctx: TenantContext = {
    actorKind: "person",
    personId: core.ids.get("goran")!,
    clubId,
    requestId: "seed:bookings",
  };
  const { bookings, integrations, plugins } = env.services;
  const location = DEMO_ACTIVITY_IDS.norrbackaHall;
  const all = [1, 2, 3, 4, 5, 6, 7];
  const setup = {
    unitCount: 2,
    slotMinutes: 15 as const,
    maxDaysAhead: 400,
    minHoursBefore: 0,
    bufferMinutes: 0,
    freeCancelDays: 7,
    directFor: "none" as const,
    directWeekdays: [],
    membersMayRent: false,
    hours: {
      weekly: all.map((day) => ({ weekday: day, opens: "07:00", closes: "22:00" })),
      dates: [],
    },
    confirm: true,
  };
  const { setup: made } = await bookings.updateSetup(
    ctx,
    location,
    {
      ...setup,
      active: false,
      spaces: [
        { name: "Hela hallen", units: [1, 2] },
        { name: "Bana 1", units: [1] },
        { name: "Bana 2", units: [2] },
      ],
    },
    { placeId: DEMO_BOOKING_IDS.norrbacka },
  );
  const host = "norrbacka.fake-booking.example";
  const plugin = "dev.laganda.fake-booking";
  await plugins.putClubPlugin(ctx, plugin, {
    enabled: true,
    config: { host },
    secrets: { apiKey: "demo" },
  });
  await integrations.connect(ctx, plugin);
  const connectionId = (await bookings.source(ctx, location, "sv")).systems[0]!.connectionId;
  const refs = ["hall", "hall-1", "hall-2"];
  await bookings.setSource(
    ctx,
    location,
    {
      connectionId,
      spaces: made.spaces.map((s, i) => ({ id: s.id, externalRef: refs[i]! })),
    },
    "sv",
  );
  // Turned on: every coming activity there is asked for in the owner's system.
  await bookings.updateSetup(ctx, location, {
    ...setup,
    active: true,
    spaces: made.spaces.map(({ id, name, units }) => ({ id, name, units })),
  });
  const sync = async () => {
    // Several runs when there is a lot to send.
    for (let n = 0; n < 20 && (await integrations.sync(clubId, connectionId)); n += 1);
  };
  await sync();
  const { rows } = await env.db.withTenant(ctx, (tx) =>
    tx.execute<{ id: string; starts_at: string; ends_at: string }>(sql`
      SELECT id, starts_at, ends_at FROM public.bookings
      WHERE place_id = ${DEMO_BOOKING_IDS.norrbacka} AND external_state = 'held'
      ORDER BY starts_at, id`),
  );
  const system = fakeBookingAt(host);
  const [, second, third, ...others] = rows;
  for (const b of [rows[0], second, ...others]) if (b) system.answer(b.id, "confirmed");
  await integrations.syncNow(ctx, plugin);
  await sync();
  // The owner needs the hall one evening: the club's time is taken back.
  if (second && third) {
    system.take(
      "hall",
      new Date(second.starts_at).toISOString(),
      new Date(second.ends_at).toISOString(),
    );
    await integrations.syncNow(ctx, plugin);
    await sync();
  }
}
