// SPDX-License-Identifier: AGPL-3.0-only
// The forms of training in "Min träning" (P3.25, ADR 0082 decision 3): which
// measures each has, how they are entered, what the result shows and whether
// GPS applies. A new form is an entry here, its measures of its own in
// WORKOUT_MEASURES (my-training.ts) and its name in the catalogues; no table
// changes. Plain values and arithmetic only: the browser imports this file.

export * from "./training-exercises.ts";
export * from "./training-figures.ts";

/** What can be entered for a workout, in the order the form asks for it. */
export const TRAINING_MEASURES = [
  "exercises",
  "distance",
  "duration",
  "climb",
  "pool",
  "stroke",
  "splits",
] as const;
export type TrainingMeasure = (typeof TRAINING_MEASURES)[number];

/** What is worked out from distance and time: min/km, km/h or min/100 m. */
export type TrainingFigure = "pace" | "speed" | "pace_100";

export interface TrainingForm {
  measures: readonly TrainingMeasure[];
  figure: TrainingFigure | null;
  /** Can be tracked by the phone (part B); by hand works for every form. */
  gps: boolean;
}

export const TRAINING_FORMS = {
  run: { measures: ["distance", "duration", "climb", "splits"], figure: "pace", gps: true },
  walk: { measures: ["distance", "duration", "climb", "splits"], figure: "pace", gps: true },
  bike: { measures: ["distance", "duration", "climb", "splits"], figure: "speed", gps: true },
  ski: { measures: ["distance", "duration", "climb", "splits"], figure: "speed", gps: true },
  gym: { measures: ["exercises", "duration"], figure: null, gps: false },
  swim: {
    measures: ["pool", "distance", "duration", "stroke", "splits"],
    figure: "pace_100",
    gps: false,
  },
} as const satisfies Record<string, TrainingForm>;

export type TrainingFormKey = keyof typeof TRAINING_FORMS;
export const TRAINING_FORM_KEYS = Object.keys(TRAINING_FORMS) as [
  TrainingFormKey,
  ...TrainingFormKey[],
];

/** Null for a form from a newer server: it is shown as "other", never dropped. */
export const trainingForm = (key: string): TrainingForm | null =>
  Object.hasOwn(TRAINING_FORMS, key) ? TRAINING_FORMS[key as TrainingFormKey] : null;

export const SWIM_STROKES = [
  "freestyle",
  "breaststroke",
  "backstroke",
  "butterfly",
  "mixed",
] as const;
export type SwimStroke = (typeof SWIM_STROKES)[number];

/** How it felt, from very easy to very hard. The numbers are stored. */
export const FEELINGS = ["very_easy", "easy", "moderate", "hard", "very_hard"] as const;
export type Feeling = (typeof FEELINGS)[number];

export const WORKOUT_TITLE_MAX = 100;
export const WORKOUT_NOTE_MAX = 2000;
/** The longest time one overview covers: a month with the weeks around it. */
export const TRAINING_RANGE_DAYS = 45;
/** Workouts shown for one range; the sums count them all. */
export const TRAINING_WORKOUTS_MAX = 200;

/**
 * The form's figure: seconds per km (pace) or per 100 m (pace_100), or metres
 * per hour (speed). Null without both a distance and a time.
 */
export function trainingFigure(
  form: string,
  measured: { distanceM: number | null; durationS: number | null },
): { figure: TrainingFigure; value: number } | null {
  const figure = trainingForm(form)?.figure ?? null;
  const { distanceM, durationS } = measured;
  if (!figure || !distanceM || !durationS) return null;
  const value =
    figure === "speed"
      ? (distanceM * 3600) / durationS
      : durationS / (distanceM / (figure === "pace" ? 1000 : 100));
  return { figure, value: Math.round(value) };
}

/** 90 → "1:30", 3 725 → "1:02:05". */
export function clockTime(seconds: number): string {
  const whole = Math.round(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

const shifted = (day: string, days: number): string => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** The first day (YYYY-MM-DD) of the day's week (Monday) or month, and the first day after it. */
export function trainingPeriod(unit: "week" | "month", day: string): { from: string; to: string } {
  if (unit === "month") {
    const from = `${day.slice(0, 7)}-01`;
    return { from, to: `${shifted(from, 31).slice(0, 7)}-01` };
  }
  const weekday = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
  const from = shifted(day, -weekday);
  return { from, to: shifted(from, 7) };
}

/** The day before a YYYY-MM-DD day: the period before the one that starts there. */
export const dayBefore = (day: string): string => shifted(day, -1);

/** One thing to show about a workout: words are `myTraining.facts.<label>` and `myTraining.units.<unit>`. */
export interface TrainingFact {
  label: "distance" | "duration" | "pace" | "speed" | "climb" | "lengths" | "pulse";
  /** Null: the value stands on its own (a time). */
  unit: "km" | "m" | "pace" | "pace100" | "speed" | "pulse" | null;
  value: string;
}

const number = (value: number, locale: string, digits = 0): string =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value);

/** A distance as the form says it: kilometres, or metres in a pool. */
function distanceFact(form: string, metres: number, locale: string): TrainingFact {
  return form === "swim"
    ? { label: "distance", unit: "m", value: number(metres, locale) }
    : { label: "distance", unit: "km", value: number(metres / 1000, locale, 2) };
}

/** Whether workouts of this form have exercises with sets (part C). */
export const hasExercises = (form: string): boolean =>
  trainingForm(form)?.measures.includes("exercises") ?? false;

/** Whether workouts of this form have splits and intervals (P3.38 part D). */
export const hasSplits = (form: string): boolean =>
  trainingForm(form)?.measures.includes("splits") ?? false;

/** The forms with figures over time of their own; the gym's are per exercise. */
export const DEVELOPMENT_FORMS: readonly TrainingFormKey[] = TRAINING_FORM_KEYS.filter(
  (key) => TRAINING_FORMS[key].figure !== null,
);

/** A pace or speed (as trainingFigure() gives it) as it is said. */
export const figureFact = (figure: TrainingFigure, value: number, locale: string): TrainingFact =>
  figure === "speed"
    ? { label: "speed", unit: "speed", value: number(value / 1000, locale, 1) }
    : { label: "pace", unit: figure === "pace" ? "pace" : "pace100", value: clockTime(value) };

/** What a workout's row and page say, in order. Only what there is. */
export function trainingFacts(
  workout: {
    form: string;
    distanceM: number | null;
    durationS: number | null;
    climbM?: number | null;
    pulse?: number | null;
    measures?: Readonly<Record<string, unknown>>;
  },
  locale: string,
): TrainingFact[] {
  const facts: TrainingFact[] = [];
  if (workout.distanceM) facts.push(distanceFact(workout.form, workout.distanceM, locale));
  if (workout.durationS) {
    facts.push({ label: "duration", unit: null, value: clockTime(workout.durationS) });
  }
  const figure = trainingFigure(workout.form, workout);
  if (figure) facts.push(figureFact(figure.figure, figure.value, locale));
  if (workout.climbM) {
    facts.push({ label: "climb", unit: "m", value: number(workout.climbM, locale) });
  }
  const { lengths, poolLengthM } = workout.measures ?? {};
  if (typeof lengths === "number" && typeof poolLengthM === "number") {
    facts.push({ label: "lengths", unit: "m", value: `${lengths} × ${poolLengthM}` });
  }
  if (workout.pulse) {
    facts.push({ label: "pulse", unit: "pulse", value: number(workout.pulse, locale) });
  }
  return facts;
}

/** Digits with a comma or a point, as people type a distance; null when it is not a number. */
export function typedNumber(value: string): number | null {
  const plain = value
    .trim()
    .replace(/[\s\u00a0]/g, "")
    .replace(",", ".");
  return /^\d{1,7}(\.\d{1,3})?$/.test(plain) ? Number(plain) : null;
}

/**
 * What a form of hours, minutes and seconds says, in seconds. Null: nothing
 * was written; undefined: not a time.
 */
export function typedDuration(
  hours: string,
  minutes: string,
  seconds: string,
): number | null | undefined {
  const parts = [hours, minutes, seconds].map((v) => v.trim());
  if (parts.every((v) => v === "")) return null;
  if (parts.some((v) => v !== "" && !/^\d{1,4}$/.test(v))) return undefined;
  const [h, m, s] = parts.map(Number) as [number, number, number];
  return h * 3600 + m * 60 + s || undefined;
}

/** What a row of a list says: how far, how long and how fast; the rest is on the workout's page. */
export const trainingRowFacts = (
  workout: Parameters<typeof trainingFacts>[0],
  locale: string,
): TrainingFact[] =>
  trainingFacts(workout, locale).filter((f) =>
    ["distance", "duration", "pace", "speed"].includes(f.label),
  );
