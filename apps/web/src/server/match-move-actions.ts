// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of moving a match between clubs (P3.42 part D). Asking, and
// making a new link, have a route of their own (app/actions/match-move): their
// answers hold links that are shown once.

import { type AnswerMatchMoveInput, isUuid, MATCH_MOVE_LIMITS } from "@laganda/shared";

import type { ApiCall, FormAction } from "./form-action.ts";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const id = (form: FormData, name: string): string | null => {
  const value = text(form, name);
  return isUuid(value) ? value : null;
};

/** `/activities/<activity>/moves/<request>`, below the API. */
function move(form: FormData): string | null {
  const activityId = id(form, "activityId");
  const moveId = id(form, "moveId");
  return activityId && moveId ? `/api/v1/activities/${activityId}/moves/${moveId}` : null;
}
function team(form: FormData): string | null {
  const [path, askId] = [move(form), id(form, "askId")];
  return path && askId ? `${path}/teams/${askId}` : null;
}
const done = (form: FormData) => `/activities/${id(form, "activityId") ?? ""}/move?updated=1`;

/** Can or cannot for every time of the request (`times`), as the API takes it; null: one is missing. */
export function answersOf(form: FormData): AnswerMatchMoveInput["answers"] | null {
  const times = [...new Set(form.getAll("times"))];
  const answers = times.flatMap((timeId) => {
    const can = typeof timeId === "string" ? text(form, `can.${timeId}`) : "";
    return typeof timeId === "string" && isUuid(timeId) && (can === "yes" || can === "no")
      ? [{ timeId, can: can === "yes" }]
      : [];
  });
  return answers.length > 0 && answers.length === times.length ? answers : null;
}

export const MATCH_MOVE_ACTIONS: Record<string, FormAction> = {
  "match-move-words": {
    call: (form) => {
      const path = move(form);
      const words = text(form, "words");
      if (!path || words.length > MATCH_MOVE_LIMITS.words) return null;
      return { path: `${path}/words`, method: "PUT", body: { words: words || null } };
    },
    done,
  },
  "match-move-withdraw": {
    call: (form) => {
      const path = move(form);
      return path ? { path: `${path}/withdraw`, method: "POST" } : null;
    },
    done,
  },
  /** One of the times that every team can. */
  "match-move-choose": {
    call: (form) => {
      const [path, timeId] = [move(form), id(form, "timeId")];
      return path && timeId ? { path: `${path}/choose`, method: "POST", body: { timeId } } : null;
    },
    done,
  },
  /** The right person has answered by the link. */
  "match-move-confirm": {
    call: (form) => {
      const [path, answeredAt] = [team(form), text(form, "answeredAt")];
      return path && answeredAt
        ? { path: `${path}/confirm`, method: "POST", body: { answeredAt } }
        : null;
    },
    done,
  },
  "match-move-remove-team": {
    call: (form) => {
      const path = team(form);
      return path ? { path, method: "DELETE" } : null;
    },
    done,
  },
  /** For the team that is asked: every time, and which match it is in their own calendar. */
  "match-move-answer": {
    call: (form): ApiCall | null => {
      const [groupId, askId, answers] = [id(form, "groupId"), id(form, "askId"), answersOf(form)];
      if (!groupId || !askId || !answers) return null;
      const match = text(form, "match");
      const body: AnswerMatchMoveInput = {
        answers,
        seenAnsweredAt: text(form, "seenAnsweredAt") || null,
        ...(match === "none" ? { activityId: null } : isUuid(match) ? { activityId: match } : {}),
      };
      return {
        path: `/api/v1/groups/${groupId}/match-moves/${askId}/answer`,
        method: "PUT",
        body,
      };
    },
    done: (form) =>
      `/groups/${id(form, "groupId") ?? ""}/match-moves/${id(form, "askId") ?? ""}?answered=1`,
  },
};
