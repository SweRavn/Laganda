// SPDX-License-Identifier: AGPL-3.0-only
// Facility booking (P3.15 part A, ADR 0079; docs/seed-data.md): Strandvikens
// sporthall is booked by its courts. Three courts and two halves of the same
// floor do not nest, so the hall has six units. Groups book directly except
// on Sundays; F2017's trainings have half A and Herr senior's the whole hall,
// booked by the activities themselves (part C); F2017 asks
// for ten Sundays, two of which are taken by the floor's cleaning; Anna asks
// for court 3 for Elsa's birthday. The other clubs do not book places.

import type { TenantContext } from "@laganda/db";
import { addDays, isoWeekday } from "@laganda/shared";

import type { DemoStep } from "../environment.ts";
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
    const weekday = (weeks: number, iso: number) =>
      addDays(today, iso - isoWeekday(today) + weeks * 7);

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
      bufferMinutes: 15,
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
    // The floor is cleaned on two Sundays, in the way of F2017's ten.
    for (const weeks of [3, 7]) {
      await s.requestForClub(
        as("mats"),
        {
          renter: "none",
          spaceId: DEMO_BOOKING_IDS.halfB,
          purpose: "cleaning",
          date: weekday(weeks, 7),
          startTime: "08:00",
          endTime: "11:00",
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
        ...weekly(2, 7, 10),
        startTime: "10:00",
        endTime: "11:30",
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
        date: weekday(3, 6),
        startTime: "13:00",
        endTime: "15:00",
      },
      leader,
      { id: DEMO_BOOKING_IDS.birthday },
    );
  },
};
