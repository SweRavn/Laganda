// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of "Min träning" (P3.25): the consent, and one's own workouts
// written by hand. The API checks everything again.

import { isUuid, zonedTime } from "@laganda/shared";
import {
  EXERCISE_NAME_MAX,
  EXERCISE_SETS_MAX,
  type ExerciseSet,
  SET_MAX,
  trainingForm,
  typedDuration,
  typedNumber,
  WORKOUT_EXERCISES_MAX,
  WORKOUT_SPLITS_MAX,
  type WorkoutSplit,
} from "@laganda/shared/training-forms";

import type { FormAction, InvalidForm } from "./form-action.ts";
import { safeReturnTo } from "./return-to.ts";

const HOME = "/me/training";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const withParam = (path: string, key: string) => `${path}${path.includes("?") ? "&" : "?"}${key}=1`;
const back = (form: FormData) => safeReturnTo(text(form, "back"), HOME);
const personId = (form: FormData) => {
  const id = text(form, "personId");
  return isUuid(id) ? { personId: id } : {};
};

/** The numbers of a list's rows in the form (`ex.<n>.name`), as they stand there. */
export const rowsIn = (form: FormData, prefix: string): string[] => [
  ...new Set(
    [...form.keys()]
      .filter((name) => name.startsWith(prefix))
      .map((name) => name.slice(prefix.length).split(".")[0]!),
  ),
];

/** The exercises with their sets (part C). Empty rows are not there; sets without a name are wrong. */
function exercisesOf(form: FormData, wrong: Record<string, string>) {
  const exercises: Record<string, unknown>[] = [];
  for (const n of rowsIn(form, "ex.")) {
    const sets: ExerciseSet[] = [];
    for (const m of rowsIn(form, `ex.${n}.set.`)) {
      const typed = (field: string, max: number, times = 1): number | null => {
        const name = `ex.${n}.set.${m}.${field}`;
        if (text(form, name) === "") return null;
        const value = typedNumber(text(form, name));
        const whole = value === null ? NaN : Math.round(value * times);
        // Nothing of it, such as 0 kg for one's own weight, is not a measure.
        if (whole === 0) return null;
        if (!(whole >= 1 && whole <= max) || (times === 1 && whole !== value)) {
          wrong[name] = "invalid";
          return null;
        }
        return whole;
      };
      const set = {
        reps: typed("reps", SET_MAX.reps),
        weightG: typed("weight", SET_MAX.weightG, 1000),
        seconds: typed("seconds", SET_MAX.seconds),
      };
      if (set.reps !== null || set.weightG !== null || set.seconds !== null) sets.push(set);
    }
    const name = text(form, `ex.${n}.name`);
    if (name === "") {
      if (sets.length > 0) wrong[`ex.${n}.name`] = "required";
      continue;
    }
    if (name.length > EXERCISE_NAME_MAX) wrong[`ex.${n}.name`] = "too_long";
    const [clubId = "", itemId = ""] = text(form, `ex.${n}.library`).split(":");
    exercises.push({
      name,
      ...(isUuid(clubId) && isUuid(itemId) ? { library: { clubId, itemId } } : {}),
      sets: sets.slice(0, EXERCISE_SETS_MAX),
    });
  }
  return exercises.slice(0, WORKOUT_EXERCISES_MAX);
}

/** The splits and intervals (P3.38 part D). Empty rows are not there, whether rest is ticked or not. */
function splitsOf(form: FormData, wrong: Record<string, string>): WorkoutSplit[] {
  const splits: WorkoutSplit[] = [];
  for (const n of rowsIn(form, "split.")) {
    const typed = (field: string) => text(form, `split.${n}.${field}`);
    const metres = typed("distanceM") === "" ? 0 : typedNumber(typed("distanceM"));
    if (metres === null || !Number.isInteger(metres)) wrong[`split.${n}.distanceM`] = "invalid";
    const duration = typedDuration("", typed("minutes"), typed("seconds"));
    if (duration === undefined) wrong[`split.${n}.minutes`] = "invalid";
    if (!metres && !duration) continue;
    splits.push({
      distanceM: metres || null,
      durationS: duration || null,
      rest: typed("rest") !== "",
    });
  }
  return splits.slice(0, WORKOUT_SPLITS_MAX);
}

/** The workout as the form says it, or what is wrong, per field. */
export function workoutOf(form: FormData): Record<string, unknown> | InvalidForm {
  const wrong: Record<string, string> = {};
  const kind = text(form, "form");
  const has = new Set<string>(trainingForm(kind)?.measures);
  const zone = text(form, "timeZone");
  const day = text(form, "day");
  const clock = text(form, "time");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) wrong.day = "required";
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(clock)) wrong.time = "required";
  const startedAt = wrong.day || wrong.time || !zone ? null : zonedTime(day, clock, zone);
  if (!startedAt && !wrong.day && !wrong.time) wrong.day = "invalid_date";
  /** A whole number, null when nothing is written. */
  const whole = (name: string, times = 1): number | null => {
    const typed = text(form, name);
    if (typed === "") return null;
    const value = typedNumber(typed);
    if (value === null || !Number.isInteger(times === 1 ? value : 1)) {
      wrong[name] = "invalid";
      return null;
    }
    return Math.round(value * times);
  };
  const duration = typedDuration(text(form, "hours"), text(form, "minutes"), text(form, "seconds"));
  if (duration === undefined) wrong.minutes = "invalid";
  const measures: Record<string, unknown> = {};
  if (has.has("pool")) {
    const poolLengthM = whole("poolLengthM");
    const lengths = whole("lengths");
    if (poolLengthM) measures.poolLengthM = poolLengthM;
    if (lengths) measures.lengths = lengths;
  }
  if (has.has("stroke") && text(form, "stroke")) measures.stroke = text(form, "stroke");
  const distanceM = has.has("distance")
    ? kind === "swim"
      ? whole("distanceM")
      : whole("distanceKm", 1000)
    : null;
  const body = {
    form: kind,
    startedAt: startedAt?.toISOString(),
    timeZone: zone,
    durationS: duration ?? null,
    distanceM: distanceM || null,
    climbM: has.has("climb") ? whole("climbM") : null,
    measures,
    title: text(form, "title") || null,
    note: text(form, "note") || null,
    feeling: text(form, "feeling") || null,
    pulse: whole("pulse"),
    ...(has.has("exercises") ? { exercises: exercisesOf(form, wrong) } : {}),
    // Only from a page that has the fields: else they stay as they are.
    ...(has.has("splits") && text(form, "splits") ? { splits: splitsOf(form, wrong) } : {}),
  };
  return Object.keys(wrong).length > 0 ? { invalid: "invalid_input", fields: wrong } : body;
}

const API_FIELDS = { startedAt: "day", durationS: "minutes", measures: "poolLengthM" };

export const MY_TRAINING_ACTIONS: Record<string, FormAction> = {
  "training-consent": {
    call: (form) => ({
      path: "/api/v1/me/training/consent",
      method: "PUT",
      body: { ...personId(form), textVersion: Number(text(form, "textVersion")) },
    }),
    // `next`: the leader's programme that waits for it (P3.38 part B).
    done: (form) => withParam(safeReturnTo(text(form, "next"), back(form)), "consented"),
  },
  "training-stop": {
    call: (form) => {
      const id = text(form, "personId");
      return isUuid(id)
        ? { path: `/api/v1/me/training/consent?personId=${id}`, method: "DELETE" }
        : null;
    },
    done: (form) => withParam(back(form), "stopped"),
  },
  // One's own figures over time (P3.38 part D).
  "training-development-on": {
    call: (form) => ({
      path: "/api/v1/me/training/development",
      method: "PUT",
      body: { textVersion: Number(text(form, "textVersion")) },
    }),
    done: () => "/me/training/development?on=1",
  },
  "training-development-off": {
    call: () => ({ path: "/api/v1/me/training/development", method: "DELETE" }),
    done: () => "/me/training/development?off=1",
  },
  "workout-add": {
    call: (form) => {
      const clientId = text(form, "clientId");
      if (!isUuid(clientId)) return null;
      const workout = workoutOf(form);
      if ("invalid" in workout) return workout as InvalidForm;
      const activityId = text(form, "activityId");
      // Done from a training programme (P3.38).
      const [programmeId, sessionId] = [text(form, "programmeId"), text(form, "sessionId")];
      return {
        path: "/api/v1/me/workouts",
        method: "POST",
        body: {
          ...workout,
          clientId,
          ...personId(form),
          activityId: isUuid(activityId) ? activityId : null,
          // From a leader's tip (part D).
          ...(isUuid(text(form, "tipId")) ? { tipId: text(form, "tipId") } : {}),
          ...(isUuid(programmeId) && isUuid(sessionId)
            ? { programme: { programmeId, sessionId } }
            : {}),
        },
      };
    },
    done: (form) => withParam(safeReturnTo(text(form, "next"), HOME), "saved"),
    apiFields: { ...API_FIELDS, distanceM: "distanceKm" },
  },
  "workout-update": {
    call: (form) => {
      const id = text(form, "workoutId");
      if (!isUuid(id)) return null;
      const workout = workoutOf(form);
      if ("invalid" in workout) return workout as InvalidForm;
      return { path: `/api/v1/me/workouts/${id}`, method: "PATCH", body: workout };
    },
    done: (form) => withParam(back(form), "saved"),
    apiFields: { ...API_FIELDS, distanceM: "distanceKm" },
  },
  "workout-delete": {
    call: (form) => {
      const id = text(form, "workoutId");
      return isUuid(id) ? { path: `/api/v1/me/workouts/${id}`, method: "DELETE" } : null;
    },
    done: (form) => withParam(safeReturnTo(text(form, "next"), HOME), "deleted"),
  },
};
