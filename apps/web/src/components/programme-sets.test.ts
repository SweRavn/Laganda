// SPDX-License-Identifier: AGPL-3.0-only
import type { PlannedSet } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { byWeek, groupSets, plannedText, ungroupSets } from "./programme-sets.ts";

const set = (values: Partial<PlannedSet>): PlannedSet => ({
  reps: null,
  weightG: null,
  seconds: null,
  distanceM: null,
  ...values,
});
const words = {
  weight: (v: string) => `${v} kg`,
  reps: (n: number) => `${n} gånger`,
  seconds: (n: number) => `${n} s`,
  minutes: (clock: string) => `${clock} min`,
  metres: (n: string) => `${n} m`,
  planned: (n: number, what: string) => `${n} × ${what}`,
};

describe("planned sets", () => {
  const ten = set({ reps: 10, weightG: 20_000 });
  const eight = set({ reps: 8, weightG: 22_500 });

  it("that are alike are one row, and the same sets again", () => {
    const sets = [ten, ten, ten, eight, ten];
    expect(groupSets(sets).map((g) => g.count)).toEqual([3, 1, 1]);
    expect(ungroupSets(groupSets(sets))).toEqual(sets);
    expect(groupSets([])).toEqual([]);
  });

  it("are said in words", () => {
    expect(plannedText([ten, ten, ten, eight], "sv", words)).toBe(
      "3 × 10 gånger, 20 kg; 8 gånger, 22,5 kg",
    );
    expect(plannedText([set({ seconds: 45 }), set({ seconds: 90 })], "sv", words)).toBe(
      "45 s; 1:30 min",
    );
    expect(plannedText([set({ distanceM: 400 }), set({ distanceM: 400 })], "sv", words)).toBe(
      "2 × 400 m",
    );
    expect(plannedText([], "sv", words)).toBe("");
  });
});

it("sessions stand by week and day, without either first and last", () => {
  const session = (id: string, week: number | null, weekday: number | null) => ({
    id,
    week,
    weekday,
  });
  const weeks = byWeek([
    session("a", 2, 3),
    session("b", 1, null),
    session("c", 1, 5),
    session("d", null, null),
    session("e", 1, 1),
    session("f", 1, 5),
  ]);
  expect(weeks.map((w) => [w.week, w.sessions.map((s) => s.id).join("")])).toEqual([
    [null, "d"],
    [1, "ecfb"],
    [2, "a"],
  ]);
  expect(byWeek([])).toEqual([]);
});
