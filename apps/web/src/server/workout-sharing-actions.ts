// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of sharing workouts with a team's leaders (P3.25 part D): the
// person's choices, comments and "Anmäl", tips, the club's switch and the
// reports. The API checks everything again.

import {
  CHAT_REPORT_REASONS,
  isUuid,
  type PutTrainingShareInput,
  type PutWorkoutSharingInput,
  type SendTrainingTipInput,
  SHARE_CHOICES,
  SHARE_KINDS,
  SHARE_SCOPES,
  type ShareKind,
  TRAINING_SHARE_TEXT_VERSION,
  WORKOUT_COMMENT_REPORT_OUTCOMES,
} from "@laganda/shared";
import { typedNumber } from "@laganda/shared/training-forms";

import type { ApiCall, FormAction, InvalidForm } from "./form-action.ts";
import { safeReturnTo } from "./return-to.ts";

const HOME = "/me/training";
const SHARING = `${HOME}/sharing`;

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const id = (form: FormData, name: string): string | null => {
  const value = text(form, name);
  return isUuid(value) ? value : null;
};
const oneOf = <T extends string>(all: readonly T[], value: string): T | null =>
  all.find((v) => v === value) ?? null;
const kindsOf = (form: FormData): ShareKind[] => {
  const chosen = new Set(form.getAll("kinds"));
  return SHARE_KINDS.filter((k) => k === "basic" || chosen.has(k));
};
/** `?<notice>=1` on the way back: what was done is said there. */
const told = (path: string, notice: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${notice}=1`;
const back = (form: FormData, fallback = HOME) => safeReturnTo(text(form, "back"), fallback);
const next = (form: FormData, fallback: string) => safeReturnTo(text(form, "next"), fallback);

function share(form: FormData): PutTrainingShareInput | InvalidForm {
  const scope = oneOf(SHARE_SCOPES, text(form, "scope"));
  if (!scope || scope === "none") {
    return { invalid: "invalid_input", fields: { scope: "required" } };
  }
  return {
    ...(id(form, "personId") ? { personId: id(form, "personId")! } : {}),
    scope,
    kinds: kindsOf(form),
    ...(scope === "all" && text(form, "older") === "1" ? { includeOlder: true } : {}),
    // The version that the page showed: another one is read and answered anew.
    textVersion: Number(text(form, "textVersion")) || TRAINING_SHARE_TEXT_VERSION + 1,
    confirmHealth: text(form, "confirmHealth") === "1",
  };
}

/** A typed amount in the API's unit, null when nothing is written. */
function amount(form: FormData, name: string, times: number, wrong: Record<string, string>) {
  const typed = text(form, name);
  if (typed === "") return null;
  const value = Math.round((typedNumber(typed) ?? NaN) * times);
  if (!(value >= 1)) {
    wrong[name] = "invalid";
    return null;
  }
  return value;
}

export function tipOf(form: FormData): SendTrainingTipInput | InvalidForm {
  const wrong: Record<string, string> = {};
  const title = text(form, "title");
  const version = id(form, "trainingVersionId");
  if (!title && !version) wrong.title = "required";
  const swim = text(form, "form") === "swim";
  const durationS = amount(form, "minutes", 60, wrong);
  const distanceM = amount(form, swim ? "distanceM" : "distanceKm", swim ? 1 : 1000, wrong);
  const personIds = form.getAll("person").filter((p) => typeof p === "string" && isUuid(p));
  const some = text(form, "to") === "some";
  if (some && personIds.length === 0) wrong.to = "required";
  if (Object.keys(wrong).length > 0) return { invalid: "invalid_input", fields: wrong };
  const [fromDay, untilDay] = [text(form, "fromDay"), text(form, "untilDay")];
  return {
    form: text(form, "form") as SendTrainingTipInput["form"],
    ...(title ? { title } : {}),
    text: text(form, "text") || null,
    durationS,
    distanceM,
    trainingVersionId: version,
    ...(some ? { personIds: personIds as string[] } : {}),
    ...(fromDay ? { fromDay } : {}),
    ...(untilDay ? { untilDay } : {}),
  };
}

const post = (path: string, body: object): ApiCall => ({ path, method: "POST", body });

export const WORKOUT_SHARING_ACTIONS: Record<string, FormAction> = {
  // --- The person's choices ---
  "team-sharing": {
    call: (form) => {
      const groupId = id(form, "groupId");
      if (!groupId) return null;
      const body = share(form);
      return "invalid" in body
        ? body
        : { path: `/api/v1/me/training/shares/${groupId}`, method: "PUT", body };
    },
    done: (form) => told(next(form, SHARING), "saved"),
  },
  "team-sharing-stop": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const personId = id(form, "personId");
      const body: PutTrainingShareInput = { ...(personId ? { personId } : {}), scope: "none" };
      return groupId
        ? { path: `/api/v1/me/training/shares/${groupId}`, method: "PUT", body }
        : null;
    },
    done: (form) => told(next(form, SHARING), "ended"),
  },
  "workout-share": {
    call: (form) => {
      const [workoutId, groupId] = [id(form, "workoutId"), id(form, "groupId")];
      const choice = oneOf(SHARE_CHOICES, text(form, "choice"));
      if (!workoutId || !groupId || !choice) return null;
      const kinds = kindsOf(form);
      const body: PutWorkoutSharingInput = {
        choice,
        // The same as for the team: then it follows what the team gets later too.
        ...(choice === "shared" && kinds.join() !== text(form, "teamKinds") ? { kinds } : {}),
        confirmHealth: text(form, "confirmHealth") === "1",
      };
      return { path: `/api/v1/me/workouts/${workoutId}/sharing/${groupId}`, method: "PUT", body };
    },
    done: (form) => next(form, back(form)),
  },
  // --- Comments: below the address one reads them from ---
  "workout-comment": {
    call: (form) => {
      const [workoutId, groupId] = [id(form, "workoutId"), id(form, "groupId")];
      const said = text(form, "text");
      if (!workoutId || !groupId) return null;
      if (!said) return { invalid: "invalid_input", fields: { text: "required" } };
      return text(form, "as") === "leader"
        ? post(`/api/v1/groups/${groupId}/shared-workouts/${workoutId}/comments`, { text: said })
        : post(`/api/v1/me/workouts/${workoutId}/comments`, { groupId, text: said });
    },
    done: (form) => told(back(form), "added"),
  },
  "workout-comment-remove": {
    call: (form) => {
      const [workoutId, commentId] = [id(form, "workoutId"), id(form, "commentId")];
      return workoutId && commentId
        ? { path: `/api/v1/me/workouts/${workoutId}/comments/${commentId}`, method: "DELETE" }
        : null;
    },
    done: (form) => told(back(form), "removed"),
  },
  "workout-comment-report": {
    call: (form) => {
      const [workoutId, commentId] = [id(form, "workoutId"), id(form, "commentId")];
      const reason = oneOf(CHAT_REPORT_REASONS, text(form, "reason"));
      if (!workoutId || !commentId) return null;
      if (!reason) return { invalid: "invalid_input", fields: { reason: "required" } };
      const note = text(form, "note");
      const body = { reason, ...(note ? { note } : {}) };
      const groupId = id(form, "groupId");
      return text(form, "as") === "leader" && groupId
        ? post(
            `/api/v1/groups/${groupId}/shared-workouts/${workoutId}/comments/${commentId}/report`,
            body,
          )
        : post(`/api/v1/me/workouts/${workoutId}/comments/${commentId}/report`, body);
    },
    done: (form) => told(back(form), "told"),
  },
  // --- Tips ---
  "training-tip-send": {
    call: (form) => {
      const groupId = id(form, "groupId");
      if (!groupId) return null;
      const tip = tipOf(form);
      return "invalid" in tip ? tip : post(`/api/v1/groups/${groupId}/training-tips`, tip);
    },
    done: (form) => `/groups/${text(form, "groupId")}/training-tips?added=1`,
    apiFields: { durationS: "minutes", personIds: "to" },
  },
  "training-tip-remove": {
    call: (form) => {
      const [groupId, tipId] = [id(form, "groupId"), id(form, "tipId")];
      return groupId && tipId
        ? { path: `/api/v1/groups/${groupId}/training-tips/${tipId}`, method: "DELETE" }
        : null;
    },
    done: (form) => told(back(form, `/groups/${text(form, "groupId")}/training-tips`), "removed"),
  },
  "training-tip-not-now": {
    call: (form) => {
      const [tipId, personId] = [id(form, "tipId"), id(form, "personId")];
      return tipId && personId
        ? { path: `/api/v1/me/training/tips/${tipId}/dismiss?personId=${personId}`, method: "POST" }
        : null;
    },
    done: (form) => told(next(form, back(form)), "done"),
  },
  // --- The club ---
  "workout-sharing-on": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const reason = text(form, "withoutAssessment");
      return clubId
        ? {
            path: `/api/v1/clubs/${clubId}/training-settings`,
            method: "PUT",
            body: {
              sharingOn: text(form, "on") === "true",
              ...(reason ? { withoutAssessment: { reason } } : {}),
            },
          }
        : null;
    },
    done: (form) => `/clubs/${text(form, "clubId")}/workout-sharing`,
  },
  "workout-comment-close": {
    call: (form) => {
      const [clubId, reportId] = [id(form, "clubId"), id(form, "reportId")];
      const outcome = oneOf(WORKOUT_COMMENT_REPORT_OUTCOMES, text(form, "outcome"));
      if (!clubId || !reportId || !outcome) return null;
      const note = text(form, "note");
      return post(`/api/v1/clubs/${clubId}/safeguarding/workout-comments/${reportId}/close`, {
        outcome,
        ...(note ? { note } : {}),
      });
    },
    done: (form) => back(form),
  },
};
