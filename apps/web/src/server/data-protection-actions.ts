// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of assessments and personal data breaches, and of more time
// for a question (P3.31, ADR 0091). Times are typed in the club's time zone
// (hidden field timeZone); the API checks the values.

import {
  ASSESSED_FUNCTION_KEYS,
  ASSESSMENT_ADVICE,
  ASSESSMENT_DECISIONS,
  BREACH_DATA_KINDS,
  BREACH_RISKS,
  BREACH_TELLING,
  isUuid,
  zonedTime,
} from "@laganda/shared";

import type { ApiCall, FormAction } from "./form-action.ts";
import { safeReturnTo } from "./return-to.ts";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const id = (form: FormData, name: string): string | null => {
  const value = text(form, name);
  return isUuid(value) ? value : null;
};
const oneOf = <T extends string>(values: readonly T[], value: string): T | null =>
  (values as readonly string[]).includes(value) ? (value as T) : null;

/** The instant of a datetime-local field; undefined: left empty, null: not a real local time. */
export function localInstant(form: FormData, name: string): string | null | undefined {
  const value = text(form, name);
  if (!value) return undefined;
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(value);
  const zone = text(form, "timeZone");
  return (match && zone && zonedTime(match[1]!, match[2]!, zone)?.toISOString()) || null;
}

const dataProtection = (form: FormData) => `/clubs/${text(form, "clubId")}/data-protection`;
const back = (form: FormData) => safeReturnTo(text(form, "back"), dataProtection(form));

const onAssessment = (
  form: FormData,
  method: ApiCall["method"],
  path: string,
  body: Record<string, unknown> | null,
): ApiCall | null => {
  const clubId = id(form, "clubId");
  const fn = oneOf(ASSESSED_FUNCTION_KEYS, text(form, "function"));
  return clubId && fn && body
    ? { path: `/api/v1/clubs/${clubId}/privacy/assessments/${fn}${path}`, method, body }
    : null;
};
const onBreach = (
  form: FormData,
  method: ApiCall["method"],
  path: string,
  body?: Record<string, unknown>,
): ApiCall | null => {
  const clubId = id(form, "clubId");
  const breachId = id(form, "breachId");
  return clubId && breachId
    ? { path: `/api/v1/clubs/${clubId}/privacy/breaches/${breachId}${path}`, method, body }
    : null;
};
/** An empty field is what a "why" was left out as. */
const reason = (form: FormData) => text(form, "reason") || null;
const wrongTime = (field: string) => ({
  invalid: "invalid_input",
  fields: { [field]: "invalid_date" },
});

export const DATA_PROTECTION_ACTIONS: Record<string, FormAction> = {
  "privacy-case-extend": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const caseId = id(form, "caseId");
      const months = Number(text(form, "months"));
      return clubId && caseId && reason(form)
        ? {
            path: `/api/v1/clubs/${clubId}/privacy/cases/${caseId}/extend`,
            method: "POST",
            body: { months, reason: reason(form) },
          }
        : null;
    },
    done: back,
  },
  "privacy-assessment-write": {
    call: (form) =>
      onAssessment(form, "PUT", "", {
        purpose: text(form, "purpose"),
        audience: text(form, "audience"),
        risks: text(form, "risks"),
        measures: text(form, "measures") || null,
      }),
    done: back,
  },
  "privacy-assessment-advise": {
    call: (form) => {
      const advice = oneOf(ASSESSMENT_ADVICE, text(form, "advice"));
      if (advice && advice !== "go_ahead" && !text(form, "text")) {
        return { invalid: "invalid_input", fields: { text: "required" } };
      }
      return onAssessment(
        form,
        "POST",
        "/advice",
        advice && {
          advice,
          text: text(form, "text") || null,
          writtenAt: text(form, "writtenAt"),
        },
      );
    },
    done: back,
  },
  "privacy-assessment-decide": {
    call: (form) => {
      const decision = oneOf(ASSESSMENT_DECISIONS, text(form, "decision"));
      return onAssessment(
        form,
        "POST",
        "/decision",
        decision && { decision, reason: reason(form), writtenAt: text(form, "writtenAt") },
      );
    },
    done: back,
  },
  "privacy-breach-record": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const knownAt = localInstant(form, "knownAt");
      if (!clubId || !text(form, "what")) return null;
      if (!knownAt) return wrongTime("knownAt");
      return {
        path: `/api/v1/clubs/${clubId}/privacy/breaches`,
        method: "POST",
        body: { what: text(form, "what"), knownAt },
      };
    },
    done: (form, result) => {
      const made = (result as { id?: unknown } | null)?.id;
      return typeof made === "string" && isUuid(made)
        ? `${dataProtection(form)}/breaches/${made}`
        : `${dataProtection(form)}/breaches`;
    },
  },
  "privacy-breach-facts": {
    call: (form) => {
      const knownAt = localInstant(form, "knownAt");
      const happenedAt = localInstant(form, "happenedAt");
      if (!knownAt) return wrongTime("knownAt");
      if (happenedAt === null) return wrongTime("happenedAt");
      const count = text(form, "peopleCount");
      return onBreach(form, "PATCH", "", {
        // An operator's breach starts without a text of the club's own.
        ...(text(form, "what") ? { what: text(form, "what") } : {}),
        knownAt,
        happenedAt: happenedAt ?? null,
        dataKinds: BREACH_DATA_KINDS.filter((k) => form.getAll("dataKind").includes(k)),
        peopleCount: count === "" ? null : Number(count),
        consequences: text(form, "consequences") || null,
        measures: text(form, "measures") || null,
      });
    },
    done: back,
  },
  "privacy-breach-risk": {
    call: (form) => {
      const risk = oneOf(BREACH_RISKS, text(form, "risk"));
      return risk && onBreach(form, "PATCH", "", { risk });
    },
    done: back,
  },
  "privacy-breach-tell": {
    call: (form) => {
      const who = oneOf(["authority", "people"] as const, text(form, "who"));
      const status = oneOf(BREACH_TELLING, text(form, "status"));
      if (!who || !status) return null;
      const at = status === "told" ? localInstant(form, "at") : undefined;
      if (at === null) return wrongTime("at");
      return onBreach(form, "POST", "/tell", {
        who,
        status,
        ...(at ? { at } : {}),
        reason: reason(form),
      });
    },
    done: back,
  },
  "privacy-breach-close": {
    call: (form) => onBreach(form, "POST", "/close"),
    done: back,
  },
  "privacy-breach-reopen": {
    call: (form) => onBreach(form, "POST", "/reopen"),
    done: back,
  },
};
