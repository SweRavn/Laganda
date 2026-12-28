// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { AddWorkoutSchema } from "./my-training.ts";
import {
  exerciseNameKey,
  type ExerciseSet,
  hasExercises,
  progressMeasure,
  setsText,
  topSet,
} from "./training-forms.ts";

const set = (reps: number | null, kg: number | null = null, seconds: number | null = null) =>
  ({ reps, weightG: kg === null ? null : kg * 1000, seconds }) satisfies ExerciseSet;
const words = {
  weight: (v: string) => `${v} kg`,
  reps: (n: number) => `${n} gånger`,
  seconds: (n: number) => `${n} s`,
  minutes: (v: string) => `${v} min`,
  sets: (n: number, s: string) => `${n} set om ${s}`,
};
const said = (...sets: ExerciseSet[]) => setsText(sets, "sv", words);

describe("exercises at the gym", () => {
  it("are the same when their names are, whatever the case and spaces", () => {
    expect(exerciseNameKey("  KNÄBÖJ   med stång ")).toBe("knäböj med stång");
    expect(exerciseNameKey("Kna\u0308bo\u0308j")).toBe(exerciseNameKey("Knäböj"));
  });

  it("are said in few words", () => {
    expect(said(set(5, 60), set(5, 60), set(5, 60))).toBe("3 set om 5 × 60 kg");
    expect(said(set(5, 60), set(3, 62.5), set(5, 60))).toBe("5 × 60 kg, 3 × 62,5 kg, 5 × 60 kg");
    expect(said(set(12))).toBe("12 gånger");
    expect(said(set(null, null, 45), set(null, 10, 90))).toBe("45 s, 1:30 min × 10 kg");
    expect(said()).toBe("");
  });

  it("have a top set: the heaviest, then the most times, then the longest", () => {
    expect(topSet([set(8, 50), set(5, 60), set(6, 60), set(1, 55)])).toEqual(set(6, 60));
    expect(topSet([set(null, null, 30), set(null, null, 45)])?.seconds).toBe(45);
    expect(topSet([])).toBeNull();
    expect(progressMeasure([set(12), set(8, 20)])).toBe("weightG");
    expect(progressMeasure([set(12)])).toBe("reps");
    expect(progressMeasure([set(null, null, 45)])).toBe("seconds");
  });

  it("belong to the gym alone, and are left out by those who do not know them", () => {
    const workout = {
      form: "gym",
      clientId: "0199a000-0000-7000-8000-000000000001",
      startedAt: "2026-12-14T06:30:00Z",
      timeZone: "Europe/Stockholm",
    };
    const exercises = [{ name: "Knäböj", sets: [{ reps: 5, weightG: 60_000 }] }];
    expect(hasExercises("gym")).toBe(true);
    expect(hasExercises("run")).toBe(false);
    expect(AddWorkoutSchema.parse(workout).exercises).toBeUndefined();
    expect(AddWorkoutSchema.parse({ ...workout, exercises }).exercises![0]!.sets).toEqual([
      set(5, 60),
    ]);
    expect(AddWorkoutSchema.safeParse({ ...workout, form: "run", exercises }).success).toBe(false);
  });
});
