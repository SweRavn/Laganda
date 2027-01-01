// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of friends in "Min träning" (P3.25 part E): the consent and
// what friends get, questions and codes, "Heja!", comments and "Anmäl", and
// the reports. The API checks everything again.

import {
  CHAT_REPORT_REASONS,
  FRIEND_CHOICES,
  FRIEND_SHARE_SCOPES,
  isUuid,
  type PutFriendSharingInput,
  TRAINING_FRIENDS_TEXT_VERSION,
  WORKOUT_COMMENT_REPORT_OUTCOMES,
} from "@laganda/shared";

import type { ApiCall, FormAction, InvalidForm } from "./form-action.ts";
import { safeReturnTo } from "./return-to.ts";

const FRIENDS = "/me/training/friends";
const API = "/api/v1/me/training/friends";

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
/** `?<notice>=1` on the way back: what was done is said there. */
const told = (path: string, notice: string, value = "1") =>
  `${path}${path.includes("?") ? "&" : "?"}${notice}=${value}`;
const back = (form: FormData, fallback = FRIENDS) => safeReturnTo(text(form, "back"), fallback);
const post = (path: string, body: object): ApiCall => ({ path, method: "POST", body });

/** The code of what was pasted: the code itself, or the link it stands last in. */
export const codeOf = (typed: string): string => {
  const hash = typed.lastIndexOf("#");
  return (hash < 0 ? typed : typed.slice(hash + 1)).replaceAll(/\s/g, "");
};

function report(form: FormData): { reason: string; note?: string } | InvalidForm {
  const reason = oneOf(CHAT_REPORT_REASONS, text(form, "reason"));
  if (!reason) return { invalid: "invalid_input", fields: { reason: "required" } };
  const note = text(form, "note");
  return { reason, ...(note ? { note } : {}) };
}

function outcome(form: FormData): { outcome: string; note?: string } | null {
  const chosen = oneOf(WORKOUT_COMMENT_REPORT_OUTCOMES, text(form, "outcome"));
  const note = text(form, "note");
  return chosen && { outcome: chosen, ...(note ? { note } : {}) };
}

export const TRAINING_FRIENDS_ACTIONS: Record<string, FormAction> = {
  // --- The consent, and what all one's friends get ---
  "friends-consent": {
    call: (form) => ({
      path: `${API}/sharing`,
      method: "PUT",
      body: {
        // Saying yes shows nothing. After a new text what was chosen stays.
        scope: oneOf(FRIEND_SHARE_SCOPES, text(form, "scope")) ?? "none",
        // The version that the page showed: another one is read and answered anew.
        textVersion: Number(text(form, "textVersion")) || TRAINING_FRIENDS_TEXT_VERSION + 1,
      } satisfies PutFriendSharingInput,
    }),
    // `again`: a new text, and what was chosen before still holds.
    done: (form) => told(back(form), "saved", text(form, "again") === "1" ? "again" : "1"),
  },
  "friends-share": {
    call: (form) => {
      const scope = oneOf(FRIEND_SHARE_SCOPES, text(form, "scope"));
      const timeZone = text(form, "timeZone");
      return scope
        ? {
            path: `${API}/sharing`,
            method: "PUT",
            body: { scope, ...(timeZone ? { timeZone } : {}) } satisfies PutFriendSharingInput,
          }
        : null;
    },
    done: (form) => back(form),
  },
  "friends-withdraw": {
    call: () => ({ path: `${API}/sharing`, method: "DELETE" }),
    done: () => told(FRIENDS, "withdrawn"),
  },
  // --- Questions, codes and ending ---
  "friend-ask": {
    call: (form) => {
      const personId = id(form, "personId");
      return personId ? post(`${API}/questions`, { personId }) : null;
    },
    done: (form, result) =>
      told(
        back(form),
        (result as { status?: unknown } | null)?.status === "friends" ? "accepted" : "requested",
      ),
  },
  "friend-answer": {
    call: (form) => {
      const questionId = id(form, "questionId");
      const accept = oneOf(["yes", "no"], text(form, "answer"));
      return questionId && accept
        ? post(`${API}/questions/${questionId}/answer`, { accept: accept === "yes" })
        : null;
    },
    done: (form) => told(back(form), text(form, "answer") === "yes" ? "accepted" : "answered"),
  },
  // Also a question of one's own that is taken back.
  "friend-end": {
    call: (form) => {
      const personId = id(form, "personId");
      return personId ? { path: `${API}/${personId}`, method: "DELETE" } : null;
    },
    done: (form) => told(back(form), text(form, "asked") === "1" ? "answered" : "ended"),
  },
  "friend-code-use": {
    call: (form) => {
      const code = codeOf(text(form, "code"));
      return code
        ? post(`${API}/code/use`, { code })
        : { invalid: "invalid_input", fields: { code: "required" } };
    },
    done: () => told(FRIENDS, "accepted"),
  },
  // --- A friend's workout ---
  "friend-cheer": {
    call: (form) => {
      const workoutId = id(form, "workoutId");
      return workoutId
        ? {
            path: `/api/v1/friend-workouts/${workoutId}/cheer`,
            method: text(form, "cheer") === "false" ? "DELETE" : "PUT",
          }
        : null;
    },
    done: (form) => back(form),
  },
  // `own`: about one's own workout, to the friend; else to whoever did it.
  "friend-comment": {
    call: (form) => {
      const [workoutId, friendId] = [id(form, "workoutId"), id(form, "friendId")];
      const said = text(form, "text");
      const own = text(form, "own") === "1";
      if (!workoutId || (own && !friendId)) return null;
      if (!said) return { invalid: "invalid_input", fields: { text: "required" } };
      return own
        ? post(`/api/v1/me/workouts/${workoutId}/friends/comments`, { friendId, text: said })
        : post(`/api/v1/friend-workouts/${workoutId}/comments`, { text: said });
    },
    done: (form) => told(back(form), "added"),
  },
  // On one's own workout anybody's; else, wherever it stands, one's own.
  "friend-comment-remove": {
    call: (form) => {
      const [workoutId, commentId] = [id(form, "workoutId"), id(form, "commentId")];
      if (!commentId) return null;
      return {
        path: workoutId
          ? `/api/v1/me/workouts/${workoutId}/friends/comments/${commentId}`
          : `${API}/comments/${commentId}`,
        method: "DELETE",
      };
    },
    done: (form) => told(back(form), "removed"),
  },
  "friend-comment-report": {
    call: (form) => {
      const [workoutId, commentId] = [id(form, "workoutId"), id(form, "commentId")];
      if (!workoutId || !commentId) return null;
      const body = report(form);
      if ("invalid" in body) return body;
      const personId = id(form, "personId");
      return text(form, "own") === "1"
        ? post(`/api/v1/me/workouts/${workoutId}/friends/comments/${commentId}/report`, body)
        : post(
            `/api/v1/friend-workouts/${workoutId}/comments/${commentId}/report${personId ? `?personId=${personId}` : ""}`,
            body,
          );
    },
    // Not "told": on one's own workout that is about the team's leaders.
    done: (form) => told(back(form), "submitted"),
  },
  // --- One's own workout ---
  "workout-friends": {
    call: (form) => {
      const workoutId = id(form, "workoutId");
      const choice = oneOf(["default", ...FRIEND_CHOICES], text(form, "choice"));
      return workoutId && choice
        ? { path: `/api/v1/me/workouts/${workoutId}/friends`, method: "PUT", body: { choice } }
        : null;
    },
    done: (form) => back(form),
  },
  // --- Reports ---
  "friend-report-close": {
    call: (form) => {
      const [clubId, reportId, body] = [id(form, "clubId"), id(form, "reportId"), outcome(form)];
      return clubId && reportId && body
        ? post(`/api/v1/clubs/${clubId}/safeguarding/friend-comments/${reportId}/close`, body)
        : null;
    },
    done: (form) => back(form),
  },
  "ops-friend-report-close": {
    call: (form) => {
      const [reportId, body] = [id(form, "reportId"), outcome(form)];
      return reportId && body
        ? post(`/api/v1/ops/training-friends/reports/${reportId}/close`, body)
        : null;
    },
    done: (form) => back(form),
  },
};
