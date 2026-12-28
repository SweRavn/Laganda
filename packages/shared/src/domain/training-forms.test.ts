// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { AddWorkoutSchema, WORKOUT_MEASURES } from "./my-training.ts";
import {
  clockTime,
  TRAINING_FORM_KEYS,
  TRAINING_RANGE_DAYS,
  trainingFacts,
  trainingFigure,
  trainingPeriod,
  typedDuration,
  typedNumber,
} from "./training-forms.ts";

const values = (form: string, more: object, locale = "sv") =>
  trainingFacts({ form, distanceM: null, durationS: null, ...more }, locale).map((f) =>
    [f.label, f.value, f.unit].join(" "),
  );

describe("the forms of training", () => {
  it("say their own figure: pace, pace per 100 m, speed, or none", () => {
    const measured = { distanceM: 5000, durationS: 1500 };
    expect(trainingFigure("run", measured)).toEqual({ figure: "pace", value: 300 });
    expect(trainingFigure("swim", { distanceM: 1000, durationS: 1200 })?.value).toBe(120);
    expect(trainingFigure("gym", measured)).toBeNull();
    expect(trainingFigure("run", { distanceM: null, durationS: 1500 })).toBeNull();
    expect(trainingFigure("something-new", measured)).toBeNull();
  });

  it("are shown with only what there is", () => {
    expect(values("run", { distanceM: 5200, durationS: 1690, climbM: 40 })).toEqual([
      "distance 5,2 km",
      "duration 28:10 ",
      "pace 5:25 pace",
      "climb 40 m",
    ]);
    expect(
      values("swim", { distanceM: 1000, measures: { lengths: 40, poolLengthM: 25 } }, "en"),
    ).toEqual(["distance 1,000 m", "lengths 40 × 25 m"]);
    expect(values("gym", {})).toEqual([]);
  });

  it("each have the measures the API takes", () => {
    expect(Object.keys(WORKOUT_MEASURES).sort()).toEqual([...TRAINING_FORM_KEYS].sort());
  });
});

describe("time", () => {
  it("is written as a clock", () => {
    expect([90, 3725, 59].map(clockTime)).toEqual(["1:30", "1:02:05", "0:59"]);
  });

  it("weeks begin on Monday, months end in the next, both within what one may ask for", () => {
    expect(trainingPeriod("week", "2026-12-27")).toEqual({ from: "2026-12-21", to: "2026-12-28" });
    expect(trainingPeriod("week", "2026-12-28")).toEqual({ from: "2026-12-28", to: "2027-01-04" });
    expect(trainingPeriod("month", "2026-12-31")).toEqual({ from: "2026-12-01", to: "2027-01-01" });
    expect(TRAINING_RANGE_DAYS).toBeGreaterThan(31);
  });
});

describe("what people type", () => {
  it("is a number with a comma or a point", () => {
    expect(["5,2", " 10.5 ", "1 200", "0"].map(typedNumber)).toEqual([5.2, 10.5, 1200, 0]);
    expect(["", "x", "5,2,1", "-3", "1e5"].map(typedNumber)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it("is a duration, or nothing, or wrong", () => {
    expect(typedDuration("1", "", "5")).toBe(3605);
    expect(typedDuration("", "90", "")).toBe(5400);
    expect(typedDuration("", " ", "")).toBeNull();
    expect(typedDuration("", "x", "")).toBeUndefined();
    expect(typedDuration("0", "0", "0")).toBeUndefined();
  });
});

describe("a workout that is sent", () => {
  const workout = {
    clientId: "0199a000-0000-7000-8000-000000000001",
    form: "run",
    startedAt: "2026-01-02T08:00:00Z",
    timeZone: "Europe/Stockholm",
  };
  const ok = (more: object) => AddWorkoutSchema.safeParse({ ...workout, ...more }).success;

  it("needs only a form, a time and a time zone", () => {
    expect(ok({})).toBe(true);
    expect(ok({ timeZone: "Nowhere/Land" })).toBe(false);
    expect(ok({ form: "chess" })).toBe(false);
  });

  it("has only its own form's measures, and has been", () => {
    expect(ok({ form: "swim", measures: { lengths: 4 } })).toBe(true);
    expect(ok({ measures: { lengths: 4 } })).toBe(false);
    expect(ok({ startedAt: "2090-01-01T08:00:00Z" })).toBe(false);
    expect(ok({ source: "gps" })).toBe(false);
  });
});
