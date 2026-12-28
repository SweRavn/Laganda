// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of "Min träning" (P3.25): the consent, and one's own workouts
// written by hand. The API checks everything again.

import { isUuid, zonedTime } from "@laganda/shared";
import { trainingForm, typedDuration, typedNumber } from "@laganda/shared/training-forms";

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
    done: (form) => withParam(back(form), "consented"),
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
  "workout-add": {
    call: (form) => {
      const clientId = text(form, "clientId");
      if (!isUuid(clientId)) return null;
      const workout = workoutOf(form);
      if ("invalid" in workout) return workout as InvalidForm;
      const activityId = text(form, "activityId");
      return {
        path: "/api/v1/me/workouts",
        method: "POST",
        body: {
          ...workout,
          clientId,
          ...personId(form),
          activityId: isUuid(activityId) ? activityId : null,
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
