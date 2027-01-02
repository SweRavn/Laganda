// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { AddWorkoutSchema } from "./my-training.ts";
import { DevelopmentFormParamsSchema } from "./training-development.ts";
import {
  countedDistances,
  DEVELOPMENT_FORMS,
  developmentMonths,
  distanceName,
  figureFact,
  hasSplits,
  lastMonths,
  mayHaveDevelopment,
  shortestTimes,
  TRAINING_FORM_KEYS,
} from "./training-forms.ts";

const done = (distanceM: number, durationS: number, split = false) => ({
  workoutId: `${distanceM}-${durationS}`,
  distanceM,
  durationS,
  split,
});

describe("the shortest time for a distance", () => {
  it("counts only what was exactly that distance, a whole workout or a split", () => {
    const times = shortestTimes("run", [
      done(5001, 1000),
      done(5200, 1100),
      done(5000, 1500),
      done(5000, 1490, true),
      done(5000, 1490),
      done(999, 200, true),
    ]);
    expect(times).toEqual([done(5000, 1490, true)]);
  });

  it("knows how a half marathon and a marathon are written", () => {
    expect(shortestTimes("run", [done(21_100, 7000), done(21_097, 6900)])).toMatchObject([
      { distanceM: 21_098, durationS: 6900 },
    ]);
    expect(shortestTimes("run", [done(42_200, 15_000)])).toMatchObject([{ distanceM: 42_195 }]);
    expect(distanceName("run", 21_098)).toBe("half_marathon");
    expect(distanceName("run", 42_195)).toBe("marathon");
    expect(distanceName("bike", 90_000)).toBeNull();
  });

  it("has the approved distances, and none for walking, the gym or an unknown form", () => {
    expect(countedDistances("walk")).toEqual([]);
    expect(countedDistances("gym")).toEqual([]);
    expect(countedDistances("toString")).toEqual([]);
    expect([Math.min(...countedDistances("swim")), Math.max(...countedDistances("swim"))]).toEqual([
      50, 1500,
    ]);
    expect([Math.min(...countedDistances("ski")), Math.max(...countedDistances("ski"))]).toEqual([
      5000, 90_000,
    ]);
    expect([Math.min(...countedDistances("bike")), Math.max(...countedDistances("bike"))]).toEqual([
      20_000, 180_000,
    ]);
    expect(shortestTimes("walk", [done(5000, 1)])).toEqual([]);
  });
});

describe("month by month", () => {
  it("is the last 24 months with the one that is now, over the turn of the year", () => {
    const months = lastMonths("2027-01-02");
    expect(months).toHaveLength(24);
    expect([months[0], months[22], months[23]]).toEqual(["2025-02", "2026-12", "2027-01"]);
    expect(lastMonths("2026-12-31", 2)).toEqual(["2026-11", "2026-12"]);
  });

  it("starts where something was written, and a month without training is a gap", () => {
    const sums = (month: string, distanceM: number | null) => ({
      month,
      distanceM,
      climbM: null,
      pacedDistanceM: null,
      pacedDurationS: null,
    });
    const months = developmentMonths(
      [sums("2026-10", 5000), sums("2026-12", 7000), sums("2024-01", 9000), sums("2027-02", 1)],
      "2027-01-02",
    );
    expect(months.map((m) => [m.month, m.distanceM])).toEqual([
      ["2026-10", 5000],
      ["2026-11", null],
      ["2026-12", 7000],
      ["2027-01", null],
    ]);
    expect(developmentMonths([sums("2026-10", null)], "2027-01-02")).toEqual([]);
  });

  it("says a pace or a speed as a workout does", () => {
    expect(figureFact("pace", 325, "sv")).toEqual({ label: "pace", unit: "pace", value: "5:25" });
    expect(figureFact("speed", 27_450, "sv").value).toBe("27,5");
  });
});

describe("who may", () => {
  it("is 16 on the birthday, and on 1 March when born on 29 February", () => {
    expect(mayHaveDevelopment("2011-01-02", "2027-01-01")).toBe(false);
    expect(mayHaveDevelopment("2011-01-02", "2027-01-02")).toBe(true);
    expect(mayHaveDevelopment("2012-02-29", "2028-02-28")).toBe(false);
    expect(mayHaveDevelopment("2012-02-29", "2028-02-29")).toBe(true);
    // 1900 and 2100 are no leap years: 16 after 2084 is the first such birthday.
    expect(mayHaveDevelopment("2084-02-29", "2100-02-28")).toBe(false);
    expect(mayHaveDevelopment("2084-02-29", "2100-03-01")).toBe(true);
    expect(mayHaveDevelopment(null, "2027-01-02")).toBe(false);
  });
});

describe("splits", () => {
  const workout = {
    clientId: "019b7c5e-0000-7000-8000-000000000000",
    startedAt: "2026-12-01T10:00:00Z",
    timeZone: "Europe/Stockholm",
  };
  const ok = (more: object) => AddWorkoutSchema.safeParse({ ...workout, ...more }).success;

  it("are a distance, a time or both, at most 100, and not at the gym", () => {
    const split = { distanceM: 1000, durationS: 240 };
    expect(ok({ form: "bike", splits: [split, { durationS: 60, rest: true }] })).toBe(true);
    expect(ok({ form: "run", splits: [{ rest: true }] })).toBe(false);
    expect(ok({ form: "run", splits: Array(100).fill(split) })).toBe(true);
    expect(ok({ form: "run", splits: Array(101).fill(split) })).toBe(false);
    expect(ok({ form: "gym", splits: [split] })).toBe(false);
    expect(ok({ form: "gym", splits: [] })).toBe(true);
    expect(ok({ form: "run", splits: [{ ...split, distanceM: 1.5 }] })).toBe(false);
  });

  it("belong to the forms with a distance, as the figures do", () => {
    expect(TRAINING_FORM_KEYS.filter(hasSplits)).toEqual([...DEVELOPMENT_FORMS]);
    expect(DevelopmentFormParamsSchema.safeParse({ form: "gym" }).success).toBe(false);
    expect(DevelopmentFormParamsSchema.safeParse({ form: "bike" }).success).toBe(true);
  });
});
