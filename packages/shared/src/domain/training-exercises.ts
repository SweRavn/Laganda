// SPDX-License-Identifier: AGPL-3.0-only
// The gym in "Min träning" (P3.25 part C, ADR 0082): an exercise is the name
// one gives it, with its sets. Plain values and arithmetic only: the browser
// imports this file (through training-forms.ts).

/** As long as a title in the training library. */
export const EXERCISE_NAME_MAX = 120;
export const WORKOUT_EXERCISES_MAX = 30;
export const EXERCISE_SETS_MAX = 30;
/** The most of one set; weights are whole grams. */
export const SET_MAX = { reps: 1000, weightG: 1_000_000, seconds: 86_400 } as const;

/** One set: what was counted, each null when it was not. */
export interface ExerciseSet {
  reps: number | null;
  weightG: number | null;
  seconds: number | null;
}

/**
 * The name as it is compared: "Knäböj " and "knäböj" are the same exercise,
 * whether it was written or came from the training library.
 */
export const exerciseNameKey = (name: string): string =>
  name.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

/** The set a session is known by: the heaviest, then the most times, then the longest. */
export function topSet(sets: readonly ExerciseSet[]): ExerciseSet | null {
  const order = (s: ExerciseSet) => [s.weightG ?? 0, s.reps ?? 0, s.seconds ?? 0] as const;
  let top: ExerciseSet | null = null;
  for (const set of sets) {
    if (!top) {
      top = set;
      continue;
    }
    const [a, b] = [order(set), order(top)];
    const at = a.findIndex((value, i) => value !== b[i]);
    if (at >= 0 && a[at]! > b[at]!) top = set;
  }
  return top;
}

const sameSet = (a: ExerciseSet, b: ExerciseSet) =>
  a.reps === b.reps && a.weightG === b.weightG && a.seconds === b.seconds;

/** How a set is said in the reader's language; numbers come formatted. */
export interface SetWords {
  weight: (kilograms: string) => string;
  reps: (count: number) => string;
  seconds: (count: number) => string;
  /** A minute or longer, as "1:30". */
  minutes: (clock: string) => string;
  /** Several like it after each other: "3 set om 5 × 60 kg". */
  sets: (count: number, set: string) => string;
}

export const kilograms = (weightG: number, locale: string): string =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(weightG / 1000);

/** "5 × 60 kg", "12 gånger" or "45 s × 20 kg". Empty for a set that says nothing. */
export function setText(set: ExerciseSet, locale: string, words: SetWords): string {
  const time =
    set.seconds === null
      ? null
      : set.seconds < 60
        ? words.seconds(set.seconds)
        : words.minutes(
            `${Math.floor(set.seconds / 60)}:${String(set.seconds % 60).padStart(2, "0")}`,
          );
  const weight = set.weightG === null ? null : words.weight(kilograms(set.weightG, locale));
  const reps = set.reps === null ? null : weight === null ? words.reps(set.reps) : String(set.reps);
  return [reps, time, weight].filter((part) => part !== null).join(" × ");
}

/** What was done of one exercise: "2 set om 5 × 60 kg, 3 × 65 kg". */
export function setsText(sets: readonly ExerciseSet[], locale: string, words: SetWords): string {
  const groups: { set: ExerciseSet; count: number }[] = [];
  for (const set of sets) {
    const last = groups.at(-1);
    if (last && sameSet(last.set, set)) last.count += 1;
    else groups.push({ set, count: 1 });
  }
  return groups
    .map(({ set, count }) => {
      const text = setText(set, locale, words);
      return count > 1 ? words.sets(count, text) : text;
    })
    .join(", ");
}

/** What the sets are drawn by over time: weight, else times, else how long. */
export function progressMeasure(sets: readonly ExerciseSet[]): keyof ExerciseSet {
  if (sets.some((s) => s.weightG !== null)) return "weightG";
  return sets.some((s) => s.reps !== null) ? "reps" : "seconds";
}
