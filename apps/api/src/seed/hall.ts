// SPDX-License-Identifier: AGPL-3.0-only
// Strandvikens sporthall in the demo: the times of everything that happens
// there, gathered here so that a test can show that nothing collides
// whatever day the seed runs (seed.test.ts). The steps that make the
// activities and bookings take their times from here.
//
// Two kinds of times meet in the hall. Some lie a fixed number of days ahead
// at a UTC time, so that the request budgets measure the same every day (on
// the hall's clock they are an hour later in summer). The others fall on a
// weekday at the hall's own time. A day ahead is some day another weekday,
// so the two kinds are kept apart by the time of day:
// - days ahead: between 11:00 and 17:15 on the hall's clock, all year (the
//   latest ends at 17:00 in summer);
// - Sundays: before 11:45 (the floor's cleaning and F2017's ten Sundays);
// - Tuesdays and Thursdays from 17:30, Mondays and Wednesdays from 20:00;
// - the children's party, on a Saturday at 13, is in a week with nothing
//   a fixed number of days ahead (days 27 to 33).

import { addDays, isoWeekday, zonedTime } from "@laganda/shared";

import { DEMO_TIME_ZONE } from "./time.ts";

/** The hall's setting: so long must be free between two bookings. */
export const HALL_BUFFER_MINUTES = 15;

const WHOLE = [1, 2, 3, 4, 5, 6];
const HALF_A = [1, 2, 3];
const HALF_B = [4, 5, 6];
const COURT_3 = [5, 6];

/** Days ahead of each team's three matches, and their UTC times (steps/activities.ts). */
export const MATCH_DAYS = [-14, 5, 19] as const;
export const MATCH_TIMES = { start: "10:00", end: "11:30", meet: "09:15" } as const;

/**
 * The section's cleaning day and the cup's training: days ahead, UTC
 * (steps/sections.ts, where the cleaning day's time is written out: keep the
 * two the same).
 */
export const SECTION_CLEANING_DAY = { days: 23, start: "12:00", end: "14:00" } as const;
export const CUP_TRAINING = { days: 37, start: "11:00", end: "12:30" } as const;

/** The weekly trainings, at the hall's time (steps/activities.ts). */
export const F2017_SLOTS = [
  { weekday: 2, startTime: "17:30", durationMinutes: 60 },
  { weekday: 4, startTime: "18:00", durationMinutes: 75 },
];
export const HERR_SLOTS = [
  { weekday: 1, startTime: "20:00", durationMinutes: 90 },
  { weekday: 3, startTime: "20:00", durationMinutes: 90 },
];
export const HERR_WINTER_SLOTS = [
  { weekday: 1, startTime: "20:30", durationMinutes: 90 },
  { weekday: 3, startTime: "20:30", durationMinutes: 90 },
];

/** Bookings by weekday, weeks from this one, at the hall's time (steps/bookings.ts). */
export const FLOOR_CLEANING = { weeks: [3, 7], weekday: 7, start: "08:00", end: "11:00" } as const;
export const F2017_SUNDAYS = {
  firstWeek: 2,
  times: 10,
  weekday: 7,
  start: "10:00",
  end: "11:30",
} as const;
export const CHILDRENS_PARTY = { week: 4, weekday: 6, start: "13:00", end: "15:00" } as const;

/** The date of an ISO weekday in the week `weeks` from the one of `today`. */
export const weekdayIn = (today: string, weeks: number, weekday: number): string =>
  addDays(today, weekday - isoWeekday(today) + weeks * 7);

export interface HallTime {
  what: string;
  startsAt: Date;
  endsAt: Date;
  /** The parts of the floor it takes (six in all). */
  units: number[];
}

/**
 * Everything in the hall from `today` on when the seed runs that day.
 * `feed` is the home matches of Herr senior's calendar link: days ahead and
 * UTC times (docs/demodata/feeds, steps/match-calendars.ts).
 */
export function hallTimes(
  today: string,
  feed: { days: number; start: string; end: string }[],
): HallTime[] {
  const utc = (what: string, t: { days: number; start: string; end: string }): HallTime => ({
    what,
    startsAt: new Date(`${addDays(today, t.days)}T${t.start}:00Z`),
    endsAt: new Date(`${addDays(today, t.days)}T${t.end}:00Z`),
    units: WHOLE,
  });
  const local = (
    what: string,
    date: string,
    start: string,
    end: string,
    units: number[],
  ): HallTime[] => {
    const [startsAt, endsAt] = [start, end].map((time) => zonedTime(date, time, DEMO_TIME_ZONE));
    return startsAt && endsAt ? [{ what, startsAt, endsAt, units }] : [];
  };
  const weekly = (
    what: string,
    slots: { weekday: number; startTime: string; durationMinutes: number }[],
    units: number[],
  ): HallTime[] =>
    slots.flatMap((slot) =>
      Array.from({ length: 13 }, (_, week) => weekdayIn(today, week, slot.weekday)).flatMap(
        (date) => {
          const startsAt = zonedTime(date, slot.startTime, DEMO_TIME_ZONE);
          if (!startsAt) return [];
          const endsAt = new Date(startsAt.getTime() + slot.durationMinutes * 60_000);
          return [{ what, startsAt, endsAt, units }];
        },
      ),
    );
  return [
    // Herr senior's own two home matches are in the link too, which has moved
    // the later one before the hall is turned on: the link's times are the hall's.
    ...feed.map((t) => utc("Herr senior's match", t)),
    utc("the section's cleaning day", SECTION_CLEANING_DAY),
    utc("the cup's training", CUP_TRAINING),
    ...weekly("F2017's training", F2017_SLOTS, HALF_A),
    // One or the other schedule: from the first's start to the second's end.
    ...weekly(
      "Herr senior's training",
      HERR_SLOTS.map((slot) => ({ ...slot, durationMinutes: 120 })),
      WHOLE,
    ),
    ...FLOOR_CLEANING.weeks.flatMap((week) =>
      local(
        "the floor's cleaning",
        weekdayIn(today, week, FLOOR_CLEANING.weekday),
        FLOOR_CLEANING.start,
        FLOOR_CLEANING.end,
        HALF_B,
      ),
    ),
    ...Array.from({ length: F2017_SUNDAYS.times }, (_, i) =>
      local(
        "F2017's Sunday",
        weekdayIn(today, F2017_SUNDAYS.firstWeek + i, F2017_SUNDAYS.weekday),
        F2017_SUNDAYS.start,
        F2017_SUNDAYS.end,
        WHOLE,
      ),
    ).flat(),
    ...local(
      "the children's party",
      weekdayIn(today, CHILDRENS_PARTY.week, CHILDRENS_PARTY.weekday),
      CHILDRENS_PARTY.start,
      CHILDRENS_PARTY.end,
      COURT_3,
    ),
  ];
}

/** The pairs that are in each other's way: shared floor, and less than the buffer between them. */
export function hallCollisions(times: HallTime[]): [HallTime, HallTime][] {
  const buffer = HALL_BUFFER_MINUTES * 60_000;
  const pairs: [HallTime, HallTime][] = [];
  for (const [i, a] of times.entries()) {
    for (const b of times.slice(i + 1)) {
      if (
        a.units.some((unit) => b.units.includes(unit)) &&
        a.startsAt.getTime() < b.endsAt.getTime() + buffer &&
        b.startsAt.getTime() < a.endsAt.getTime() + buffer
      ) {
        pairs.push([a, b]);
      }
    }
  }
  return pairs;
}
