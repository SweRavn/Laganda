// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of training programmes between friends (P3.38 part C, ADR
// 0100): giving, the newest version and taking back; "Lägg till", "Inte nu"
// and "Anmäl"; and the reports. The API checks everything again.
import {
  type AddFriendProgrammeInput,
  CHAT_REPORT_REASONS,
  FRIEND_PROGRAMME_REPORT_OUTCOMES,
  FRIEND_PROGRAMMES_A_DAY,
  type GiveToFriendsInput,
  isUuid,
} from "@laganda/shared";

import type { ApiCall, FormAction, InvalidForm } from "./form-action.ts";
import { safeReturnTo } from "./return-to.ts";

const HOME = "/me/training/friends/programmes";
const API = "/api/v1/friend-programmes";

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
/** `?<notice>=` on the way on: what was done is said there. */
const told = (path: string, notice: string, value = "1") =>
  `${path}${path.includes("?") ? "&" : "?"}${notice}=${value}`;
const next = (form: FormData, name = "next") => safeReturnTo(text(form, name), HOME);
const post = (path: string, body?: object): ApiCall => ({
  path,
  method: "POST",
  ...(body ? { body } : {}),
});
/** Pictures or films stayed behind: said with the rest. */
const leftOut = (result: unknown) =>
  (result as { mediaLeftOut?: unknown } | null)?.mediaLeftOut === true ? "left" : "1";

/** What cannot be undone is asked about once more. */
function outcome(form: FormData): { outcome: string; note?: string } | InvalidForm {
  const chosen = oneOf(FRIEND_PROGRAMME_REPORT_OUTCOMES, text(form, "outcome"));
  if (!chosen) return { invalid: "invalid_input", fields: { outcome: "required" } };
  if (chosen !== "no_action" && text(form, "sure") !== "1") return { invalid: "sure_needed" };
  const note = text(form, "note");
  return { outcome: chosen, ...(note ? { note } : {}) };
}

export const FRIEND_PROGRAMME_ACTIONS: Record<string, FormAction> = {
  // --- Whoever gives ---
  "friend-programme-give": {
    call: (form) => {
      const [programmeId, clientId] = [id(form, "programmeId"), id(form, "clientId")];
      if (!programmeId || !clientId) return null;
      const personIds = [
        ...new Set(
          form.getAll("friend").filter((v): v is string => typeof v === "string" && isUuid(v)),
        ),
      ];
      if (personIds.length === 0) return { invalid: "friend_needed" };
      if (personIds.length > FRIEND_PROGRAMMES_A_DAY) return { invalid: "friend_programmes_limit" };
      return post(`/api/v1/me/training-programmes/${programmeId}/friends`, {
        clientId,
        personIds,
      } satisfies GiveToFriendsInput);
    },
    done: (form, result) => told(next(form, "back"), "added", leftOut(result)),
  },
  "friend-programme-newest": {
    call: (form) => {
      const programmeId = id(form, "friendProgrammeId");
      return programmeId ? post(`${API}/${programmeId}/newest`) : null;
    },
    done: (form, result) => told(next(form, "back"), "updated", leftOut(result)),
  },
  "friend-programme-take-back": {
    call: (form) => {
      const programmeId = id(form, "friendProgrammeId");
      return programmeId ? { path: `${API}/${programmeId}`, method: "DELETE" } : null;
    },
    done: (form) => told(next(form), "removed"),
  },
  // --- Whoever gets it ---
  "friend-programme-add": {
    call: (form) => {
      const programmeId = id(form, "friendProgrammeId");
      const revision = Number(text(form, "revision"));
      return programmeId && Number.isInteger(revision) && revision > 0
        ? post(`${API}/${programmeId}/add`, { revision } satisfies AddFriendProgrammeInput)
        : null;
    },
    done: (form, result) => {
      const copy = (result as { id?: unknown } | null)?.id;
      const notice = text(form, "newer") === "1" ? "updated" : "added";
      return typeof copy === "string" ? told(`/me/training/programmes/${copy}`, notice) : HOME;
    },
  },
  "friend-programme-not-now": {
    call: (form) => {
      const programmeId = id(form, "friendProgrammeId");
      return programmeId ? post(`${API}/${programmeId}/put-aside`) : null;
    },
    done: (form) => told(next(form), "answered", "friend"),
  },
  // `copy`: what was read is the copy, which may be older than what is offered.
  "friend-programme-report": {
    call: (form) => {
      const programmeId = id(form, "friendProgrammeId");
      const reason = oneOf(CHAT_REPORT_REASONS, text(form, "reason"));
      if (!programmeId) return null;
      if (!reason) return { invalid: "invalid_input", fields: { reason: "required" } };
      const note = text(form, "note");
      return post(`${API}/${programmeId}/report`, {
        reason,
        ...(note ? { note } : {}),
        copy: text(form, "copy") === "1",
      });
    },
    // The programme itself is hidden now, for its reporter too.
    done: (form) => told(next(form), "told", "friend"),
  },
  // --- Reports ---
  "friend-programme-report-close": {
    call: (form) => {
      const [clubId, reportId] = [id(form, "clubId"), id(form, "reportId")];
      if (!clubId || !reportId) return null;
      const body = outcome(form);
      return "invalid" in body
        ? body
        : {
            path: `/api/v1/clubs/${clubId}/safeguarding/friend-programmes/${reportId}/close`,
            method: "POST",
            body,
          };
    },
    done: (form) => next(form, "back"),
  },
  "ops-friend-programme-report-close": {
    call: (form) => {
      const reportId = id(form, "reportId");
      if (!reportId) return null;
      const body = outcome(form);
      return "invalid" in body
        ? body
        : {
            path: `/api/v1/ops/training-friends/programme-reports/${reportId}/close`,
            method: "POST",
            body,
          };
    },
    done: (form) => next(form, "back"),
  },
};
