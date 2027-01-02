// SPDX-License-Identifier: AGPL-3.0-only
// Development in detail in "Min träning" (P3.38 part D, ADR 0100 decision 8):
// the arithmetic of splits, of the distances that have a shortest time and of
// the months. Nothing is estimated and nothing says better or worse. Plain
// values only: the browser imports this file (through training-forms.ts).

/** From this age one may see one's own figures over time (app.training_development_age()). */
export const TRAINING_DEVELOPMENT_AGE = 16;
/** Months shown, with the one that is now. */
export const DEVELOPMENT_MONTHS = 24;
/** Workouts with splits, and times of one exercise, that are read for one answer: the newest. */
export const DEVELOPMENT_ROWS_MAX = 5000;
/** Weights that have "most times", the heaviest first. */
export const DEVELOPMENT_WEIGHTS_MAX = 20;

export const WORKOUT_SPLITS_MAX = 100;

/** A split or an interval: how far, how long, or both. `rest`: the rest between two. */
export interface WorkoutSplit {
  distanceM: number | null;
  durationS: number | null;
  rest: boolean;
}

export type DistanceName = "half_marathon" | "marathon";
interface FormDistance {
  distanceM: number;
  /** How else people write it: a half marathon is 21 097.5 m. */
  written?: readonly number[];
  name?: DistanceName;
}

/** The short, fixed list (N6 of the DPIA). Walking and the gym have none. */
const FORM_DISTANCES: Readonly<Record<string, readonly FormDistance[]>> = {
  run: [
    { distanceM: 1000 },
    { distanceM: 5000 },
    { distanceM: 10_000 },
    { distanceM: 21_098, written: [21_097, 21_100], name: "half_marathon" },
    { distanceM: 42_195, written: [42_200], name: "marathon" },
  ],
  swim: [50, 100, 200, 400, 800, 1500].map((distanceM) => ({ distanceM })),
  ski: [5, 10, 15, 30, 50, 90].map((km) => ({ distanceM: km * 1000 })),
  bike: [20, 40, 90, 100, 180].map((km) => ({ distanceM: km * 1000 })),
};

const distancesOf = (form: string): readonly FormDistance[] =>
  Object.hasOwn(FORM_DISTANCES, form) ? FORM_DISTANCES[form]! : [];

/** Every distance, in metres, that counts as one of the form's: what the database looks for. */
export const countedDistances = (form: string): number[] =>
  distancesOf(form).flatMap((d) => [d.distanceM, ...(d.written ?? [])]);

/** The word for a distance that has one. */
export const distanceName = (form: string, distanceM: number): DistanceName | null =>
  distancesOf(form).find((d) => d.distanceM === distanceM)?.name ?? null;

/** A distance that was done in a time: a whole workout, or one split of it. */
export interface TimedDistance {
  workoutId: string;
  distanceM: number;
  durationS: number;
  split: boolean;
}

/**
 * The shortest time for each of the form's distances, in order; those without
 * one are not there. Only exactly the distance counts: nothing is worked out
 * from a longer one. Of two alike the first one given.
 */
export function shortestTimes(form: string, done: readonly TimedDistance[]): TimedDistance[] {
  return distancesOf(form).flatMap(({ distanceM, written = [] }) => {
    let best: TimedDistance | null = null;
    for (const d of done) {
      if (d.distanceM !== distanceM && !written.includes(d.distanceM)) continue;
      if (!best || d.durationS < best.durationS) best = d;
    }
    return best ? [{ ...best, distanceM }] : [];
  });
}

/** The months (YYYY-MM) up to and with that of the day, oldest first. */
export function lastMonths(day: string, count: number = DEVELOPMENT_MONTHS): string[] {
  const at = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
  return Array.from({ length: count }, (_, i) => {
    const month = at - count + 1 + i;
    return `${Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, "0")}`;
  });
}

/** What was done in one month; null: not written, which is not the same as none. */
export interface MonthSums {
  month: string;
  distanceM: number | null;
  climbM: number | null;
  /** Of the workouts that have both, for the pace or speed. */
  pacedDistanceM: number | null;
  pacedDurationS: number | null;
}

/**
 * Two years month by month, from the first month with anything in it. A month
 * without training is there with nothing but nulls: a gap, never a zero.
 */
export function developmentMonths(sums: readonly MonthSums[], today: string): MonthSums[] {
  const by = new Map(sums.map((s) => [s.month, s]));
  const months = lastMonths(today).map(
    (month): MonthSums =>
      by.get(month) ?? {
        month,
        distanceM: null,
        climbM: null,
        pacedDistanceM: null,
        pacedDurationS: null,
      },
  );
  const first = months.findIndex(
    (m) => m.distanceM !== null || m.climbM !== null || m.pacedDistanceM !== null,
  );
  return first < 0 ? [] : months.slice(first);
}

/**
 * Whether somebody born then has turned 16 on a day (both YYYY-MM-DD). Born on
 * 29 February: on 1 March. The day is where the person is, never the UTC date.
 */
export function mayHaveDevelopment(birthDate: string | null, today: string): boolean {
  if (!birthDate) return false;
  const year = Number(birthDate.slice(0, 4)) + TRAINING_DEVELOPMENT_AGE;
  return `${year}${birthDate.slice(4)}` <= today;
}
