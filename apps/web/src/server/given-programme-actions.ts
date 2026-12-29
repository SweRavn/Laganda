// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of programmes that a leader gives a group or one person (P3.38
// part B, ADR 0100): giving, changing and taking one back; adding it and "Inte
// nu"; "Anmäl"; the giver's pictures and films; the club's switch and the
// reports. The programme itself is read as one's own. The API checks
// everything again.
import {
  type AddGivenProgrammeInput,
  GIVEN_REPORT_OUTCOMES,
  GIVEN_REPORT_REASONS,
  type GiveProgrammeInput,
  isUuid,
  type UpdateGivenProgrammeInput,
} from "@laganda/shared";

import type { ApiCall, FormAction } from "./form-action.ts";
import { safeReturnTo } from "./return-to.ts";
import { programmeOf } from "./training-programme-actions.ts";

const HOME = "/me/training";
const GIVEN = "/api/v1/given-programmes";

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
/** `?<notice>=1` on the way on: what was done is said there. */
const told = (path: string, notice: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${notice}=1`;
const next = (form: FormData, fallback: string) => safeReturnTo(text(form, "next"), fallback);
const post = (path: string, body?: object): ApiCall => ({
  path,
  method: "POST",
  ...(body ? { body } : {}),
});
const idOf = (result: unknown): string | null => {
  const found = (result as { id?: unknown } | null)?.id;
  return typeof found === "string" ? found : null;
};

export const GIVEN_PROGRAMME_ACTIONS: Record<string, FormAction> = {
  // --- The leader ---
  "given-programme-give": {
    call: (form) => {
      const [clientId, groupId] = [id(form, "clientId"), id(form, "groupId")];
      if (!clientId || !groupId) return null;
      const programme = programmeOf(form);
      const one = text(form, "to") === "one";
      const personId = id(form, "personId");
      const whom: Record<string, string> = one && !personId ? { personId: "required" } : {};
      if ("invalid" in programme) {
        return { ...programme, fields: { ...whom, ...programme.fields } };
      }
      if (one && !personId) return { invalid: "invalid_input", fields: whom };
      const body: GiveProgrammeInput = { clientId, content: programme.content };
      return one
        ? post(`/api/v1/groups/${groupId}/person-programmes`, { ...body, personId })
        : post(`/api/v1/groups/${groupId}/given-programmes`, body);
    },
    done: (form, result) => {
      const list = `/groups/${text(form, "groupId")}/given-programmes`;
      const given = idOf(result);
      return given ? `${list}/${given}?added=1` : list;
    },
  },
  "given-programme-save": {
    call: (form) => {
      const programmeId = id(form, "programmeId");
      // `replace`: the button that saves over what was changed on another device.
      const revision = Number(text(form, "replace") || text(form, "revision"));
      if (!programmeId || !Number.isInteger(revision) || revision < 1) return null;
      const programme = programmeOf(form);
      if ("invalid" in programme) return programme;
      return {
        path: `${GIVEN}/${programmeId}`,
        method: "PUT",
        body: { revision, content: programme.content } satisfies UpdateGivenProgrammeInput,
      };
    },
    done: (form, result) => {
      const { groupId } = (result ?? {}) as { groupId?: unknown };
      return typeof groupId === "string" && isUuid(groupId)
        ? `/groups/${groupId}/given-programmes/${text(form, "programmeId")}?saved=1`
        : HOME;
    },
  },
  "given-programme-take-back": {
    call: (form) => {
      const programmeId = id(form, "programmeId");
      return programmeId ? { path: `${GIVEN}/${programmeId}`, method: "DELETE" } : null;
    },
    done: (form) => told(next(form, HOME), "removed"),
  },
  // --- The person and the guardians ---
  "given-programme-add": {
    call: (form) => {
      const [programmeId, personId] = [id(form, "programmeId"), id(form, "personId")];
      const revision = Number(text(form, "revision"));
      if (!programmeId || !personId || !Number.isInteger(revision) || revision < 1) return null;
      // One for one person: the text has a yes of its own.
      const textVersion = Number(text(form, "textVersion"));
      if (textVersion && text(form, "yes") !== "1") return { invalid: "consent_needed" };
      const body: AddGivenProgrammeInput = {
        personId,
        revision,
        ...(textVersion ? { textVersion } : {}),
      };
      return post(`${GIVEN}/${programmeId}/add`, body);
    },
    done: (form, result) => {
      const copy = idOf(result);
      const notice = text(form, "newer") === "1" ? "updated" : "added";
      return copy ? told(`${HOME}/programmes/${copy}`, notice) : HOME;
    },
  },
  "given-programme-not-now": {
    call: (form) => {
      const [programmeId, personId] = [id(form, "programmeId"), id(form, "personId")];
      return programmeId && personId
        ? post(`${GIVEN}/${programmeId}/put-aside?personId=${personId}`)
        : null;
    },
    done: (form) => told(next(form, HOME), "answered"),
  },
  // The leader's own, or the copy when the leader's is gone.
  "given-programme-report": {
    call: (form) => {
      const [programmeId, copyId] = [id(form, "programmeId"), id(form, "copyId")];
      const reason = oneOf(GIVEN_REPORT_REASONS, text(form, "reason"));
      if (!programmeId && !copyId) return null;
      if (!reason) return { invalid: "invalid_input", fields: { reason: "required" } };
      const note = text(form, "note");
      return post(
        programmeId
          ? `${GIVEN}/${programmeId}/report`
          : `/api/v1/me/training-programmes/${copyId}/report`,
        { reason, ...(note ? { note } : {}) },
      );
    },
    // The programme itself may be hidden now, for its reporter too.
    done: (form) => told(next(form, HOME), "told"),
  },
  // --- The giver's pictures and films ---
  "given-media-remove": {
    call: (form) => {
      const mediaId = id(form, "mediaId");
      return mediaId ? { path: `/api/v1/me/training-media/${mediaId}`, method: "DELETE" } : null;
    },
    done: () => `${HOME}/given-media?removed=1`,
  },
  // --- The club ---
  "person-programmes-on": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const reason = text(form, "withoutAssessment");
      return clubId
        ? {
            path: `/api/v1/clubs/${clubId}/training-settings`,
            method: "PUT",
            body: {
              personProgrammesOn: text(form, "on") === "true",
              ...(reason ? { withoutAssessment: { reason } } : {}),
            },
          }
        : null;
    },
    done: (form) => `/clubs/${text(form, "clubId")}/workout-sharing`,
  },
  "given-report-close": {
    call: (form) => {
      const [clubId, reportId] = [id(form, "clubId"), id(form, "reportId")];
      const outcome = oneOf(GIVEN_REPORT_OUTCOMES, text(form, "outcome"));
      if (!clubId || !reportId) return null;
      if (!outcome) return { invalid: "invalid_input", fields: { outcome: "required" } };
      // What cannot be undone is asked about once more.
      if (outcome !== "no_action" && text(form, "sure") !== "1") return { invalid: "sure_needed" };
      const note = text(form, "note");
      return post(`/api/v1/clubs/${clubId}/safeguarding/given-programmes/${reportId}/close`, {
        outcome,
        ...(note ? { note } : {}),
      });
    },
    done: (form) =>
      `/clubs/${text(form, "clubId")}/safeguarding/given-programmes/${text(form, "reportId")}`,
  },
};
