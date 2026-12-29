// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of one's own training programmes (P3.38 part A, ADR 0100): the
// whole programme as it is written, `s.<n>` a session, `s.<n>.ex.<m>` an
// exercise in it, in the order they stand. What is empty is not there. The
// API checks everything again.
import {
  type AddTrainingProgrammeInput,
  isUuid,
  type PlannedSet,
  type ProgrammeContentInput,
  type UpdateTrainingProgrammeInput,
  videoHost,
} from "@laganda/shared";
import {
  EXERCISE_SETS_MAX,
  hasExercises,
  SET_MAX,
  TRAINING_FORM_KEYS,
  typedNumber,
} from "@laganda/shared/training-forms";

import { ungroupSets } from "../components/programme-sets.ts";
import type { FormAction, InvalidForm } from "./form-action.ts";
import { rowsIn } from "./my-training-actions.ts";
import { safeReturnTo } from "./return-to.ts";

const HOME = "/me/training/programmes";
const API = "/api/v1/me/training-programmes";

type Session = NonNullable<ProgrammeContentInput["sessions"]>[number];
type Exercise = NonNullable<Session["exercises"]>[number];

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.replaceAll("\r\n", "\n").trim() : "";
};

/** The sets of an exercise: rows of `<how many> × <what>`. A row without anything is not there. */
function setsOf(form: FormData, at: string, wrong: Record<string, string>): PlannedSet[] {
  const groups = rowsIn(form, `${at}.g.`).flatMap((k) => {
    const typed = (field: string, max: number, times = 1): number | null => {
      const name = `${at}.g.${k}.${field}`;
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
    const known = Object.keys(wrong).length;
    const count = typed("count", EXERCISE_SETS_MAX);
    const set = {
      reps: typed("reps", SET_MAX.reps),
      weightG: typed("weight", SET_MAX.weightG, 1000),
      seconds: typed("seconds", SET_MAX.seconds),
      distanceM: typed("distance", 1_000_000),
    };
    if (Object.values(set).every((v) => v === null)) {
      // "3 sets" of what?
      if (count !== null && Object.keys(wrong).length === known)
        wrong[`${at}.g.${k}.reps`] = "required";
      return [];
    }
    return [{ count: count ?? 1, set, row: k }];
  });
  const all = ungroupSets(groups);
  if (all.length > EXERCISE_SETS_MAX) wrong[`${at}.g.${groups.at(-1)!.row}.count`] = "too_big";
  return all.slice(0, EXERCISE_SETS_MAX);
}

/** Films elsewhere; an emptied address takes the film away. */
const linksOf = (form: FormData, at: string, wrong: Record<string, string>) =>
  rowsIn(form, `${at}.link.`).flatMap((k) => {
    const url = text(form, `${at}.link.${k}.url`);
    if (!url) return [];
    if (!URL.canParse(url) || !videoHost(url)) wrong[`${at}.link.${k}.url`] = "invalid_format";
    return [{ url, caption: text(form, `${at}.link.${k}.caption`) || null }];
  });

function exercisesOf(form: FormData, session: string, wrong: Record<string, string>): Exercise[] {
  return rowsIn(form, `${session}.ex.`).flatMap((m) => {
    const at = `${session}.ex.${m}`;
    if (form.has(`${at}.remove`)) return [];
    const [clubId = "", itemId = ""] = text(form, `${at}.library`).split(":");
    const id = text(form, `${at}.id`);
    const exercise = {
      id: isUuid(id) ? id : crypto.randomUUID(),
      name: text(form, `${at}.name`),
      library: isUuid(clubId) && isUuid(itemId) ? { clubId, itemId } : null,
      text: text(form, `${at}.text`),
      sets: setsOf(form, at, wrong),
      media: form
        .getAll(`${at}.media`)
        .filter((v): v is string => typeof v === "string" && isUuid(v))
        .map((mediaId) => ({ mediaId, alt: text(form, `${at}.alt.${mediaId}`) })),
      links: linksOf(form, at, wrong),
    };
    if (!exercise.name) {
      const { sets, media, links } = exercise;
      if (!exercise.text && sets.length + media.length + links.length === 0) return [];
      wrong[`${at}.name`] = "required";
    }
    return [exercise];
  });
}

/** The programme as the form says it, or what is wrong, per field. */
export function programmeOf(form: FormData): { content: ProgrammeContentInput } | InvalidForm {
  const wrong: Record<string, string> = {};
  const title = text(form, "title");
  if (!title) wrong.title = "required";
  const sessions = rowsIn(form, "s.").flatMap((n): Session[] => {
    const at = `s.${n}`;
    if (form.has(`${at}.remove`)) return [];
    const place = (name: string, max: number) => {
      const value = Number(text(form, `${at}.${name}`));
      return Number.isInteger(value) && value >= 1 && value <= max ? value : null;
    };
    const kind = TRAINING_FORM_KEYS.find((key) => key === text(form, `${at}.form`));
    if (!kind) wrong[`${at}.form`] = "required";
    const id = text(form, `${at}.id`);
    const session = {
      id: isUuid(id) ? id : crypto.randomUUID(),
      title: text(form, `${at}.title`),
      form: kind ?? "gym",
      week: place("week", 52),
      weekday: place("weekday", 7),
      text: text(form, `${at}.text`),
      // Those of a session that is no longer at the gym are not sent, and not looked at.
      exercises: kind && hasExercises(kind) ? exercisesOf(form, at, wrong) : [],
    };
    if (!session.title) {
      if (!session.text && session.exercises.length === 0) return [];
      wrong[`${at}.title`] = "required";
    }
    return [session];
  });
  return Object.keys(wrong).length > 0
    ? { invalid: "invalid_input", fields: wrong }
    : { content: { title, text: text(form, "text"), sessions } };
}

const opened = (result: unknown) => {
  const id = (result as { id?: unknown } | null)?.id;
  return typeof id === "string" ? `${HOME}/${id}?saved=1` : HOME;
};

export const TRAINING_PROGRAMME_ACTIONS: Record<string, FormAction> = {
  "training-programme-add": {
    call: (form) => {
      const [clientId, personId] = [text(form, "clientId"), text(form, "personId")];
      if (!isUuid(clientId)) return null;
      const programme = programmeOf(form);
      if ("invalid" in programme) return programme;
      return {
        path: API,
        method: "POST",
        body: {
          clientId,
          ...(isUuid(personId) ? { personId } : {}),
          content: programme.content,
        } satisfies AddTrainingProgrammeInput,
      };
    },
    done: (_, result) => opened(result),
  },
  "training-programme-save": {
    call: (form) => {
      const id = text(form, "programmeId");
      // `replace`: the button that saves over what was changed on another device.
      const revision = Number(text(form, "replace") || text(form, "revision"));
      if (!isUuid(id) || !Number.isInteger(revision) || revision < 1) return null;
      const programme = programmeOf(form);
      if ("invalid" in programme) return programme;
      return {
        path: `${API}/${id}`,
        method: "PUT",
        body: { revision, content: programme.content } satisfies UpdateTrainingProgrammeInput,
      };
    },
    done: (_, result) => opened(result),
  },
  "training-programme-delete": {
    call: (form) => {
      const id = text(form, "programmeId");
      return isUuid(id) ? { path: `${API}/${id}`, method: "DELETE" } : null;
    },
    done: (form) => {
      const next = safeReturnTo(text(form, "next"), HOME);
      return `${next}${next.includes("?") ? "&" : "?"}deleted=1`;
    },
  },
};
