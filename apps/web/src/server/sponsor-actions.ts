// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of the sponsors' pages (P3.12): the register, the agreements
// with their instalments, and saying that one is invoiced. Amounts are typed
// in kronor and sent in minor units; the API checks everything again.

import {
  isUuid,
  splitInstalments,
  SPONSOR_LEVELS,
  SPONSOR_PLACEMENTS,
  type SponsorAgreement,
} from "@laganda/shared";

import { parseAmount } from "./accounting-actions.ts";
import type { ApiCall, FormAction, InvalidForm } from "./form-action.ts";
import { safeReturnTo } from "./return-to.ts";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const orNull = (form: FormData, name: string) => text(form, name) || null;
const club = (form: FormData) => `/clubs/${text(form, "clubId")}`;
const sponsorPage = (form: FormData) => `${club(form)}/sponsors/${text(form, "sponsorId")}`;
const back = (fallback: (form: FormData) => string) => (form: FormData) =>
  safeReturnTo(text(form, "back"), fallback(form));
/** `path` below the club, when the IDs in it are IDs. */
const call = (
  form: FormData,
  method: ApiCall["method"],
  path: string,
  ids: readonly string[],
  body?: Record<string, unknown>,
): ApiCall | null =>
  ["clubId", ...ids].every((name) => isUuid(text(form, name)))
    ? { path: `/api/v1${club(form)}/${path}`, method, ...(body ? { body } : {}) }
    : null;

/** "bygg.example" is "https://bygg.example/"; plain http and everything else is the API's to refuse. */
export function typedWebsite(value: string): string | null {
  const address = value.trim();
  if (address === "") return null;
  return /^[a-z][a-z0-9+.-]*:/i.test(address) ? address : `https://${address}`;
}

const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

/** What is to be invoiced and when: equal parts, or the rows as they are typed. */
export function typedInstalments(
  form: FormData,
  amountMinor: number | null,
): { dueOn: string; amountMinor: number }[] | InvalidForm {
  const split = text(form, "split");
  const left = (amountMinor ?? 0) - (Number(text(form, "handledMinor")) || 0);
  const [startsOn, endsOn] = [text(form, "startsOn"), text(form, "endsOn")];
  if (/^\d{1,2}$/.test(split)) {
    const count = Number(split);
    return count > 0 && left > 0 && isDay(startsOn) && isDay(endsOn) && startsOn <= endsOn
      ? splitInstalments({ startsOn, endsOn, amountMinor: left }, count)
      : [];
  }
  if (split !== "own") return [];
  const rows: { dueOn: string; amountMinor: number }[] = [];
  for (let n = 0; form.has(`part.${n}.dueOn`); n++) {
    const dueOn = text(form, `part.${n}.dueOn`);
    const typed = text(form, `part.${n}.amount`);
    if (dueOn === "" && typed === "") continue;
    const minor = parseAmount(typed);
    if (!isDay(dueOn)) {
      return { invalid: "invalid_input", fields: { [`part.${n}.dueOn`]: "invalid_date" } };
    }
    if (minor === null || minor <= 0) {
      return { invalid: "invalid_input", fields: { [`part.${n}.amount`]: "invalid_input" } };
    }
    rows.push({ dueOn, amountMinor: minor });
  }
  return rows;
}

function agreementBody(form: FormData): Record<string, unknown> | InvalidForm {
  const typed = parseAmount(text(form, "amount"));
  if (typed === null || typed < 0) {
    return { invalid: "invalid_input", fields: { amount: "invalid_input" } };
  }
  const amountMinor = typed || null;
  const instalments = typedInstalments(form, amountMinor);
  if ("invalid" in instalments) return instalments;
  return {
    groupId: isUuid(text(form, "groupId")) ? text(form, "groupId") : null,
    level: SPONSOR_LEVELS.find((l) => l === text(form, "level")),
    startsOn: text(form, "startsOn"),
    endsOn: text(form, "endsOn"),
    amountMinor,
    inKind: orNull(form, "inKind"),
    promised: orNull(form, "promised"),
    placements: SPONSOR_PLACEMENTS.filter((p) => form.getAll("placement").includes(p)),
    instalments,
  };
}
const isInvalid = (value: Record<string, unknown> | InvalidForm): value is InvalidForm =>
  "invalid" in value;

export const SPONSOR_ACTIONS: Record<string, FormAction> = {
  "sponsor-create": {
    call: (form) =>
      call(form, "POST", "sponsors", [], {
        name: text(form, "name"),
        business: text(form, "business"),
        kind: form.get("private") === "on" ? "private" : "company",
      }),
    done: (form, result) => `${club(form)}/sponsors/${(result as { id: string }).id}`,
  },
  "sponsor-save": {
    call: (form) =>
      call(form, "PATCH", `sponsors/${text(form, "sponsorId")}`, ["sponsorId"], {
        name: text(form, "name"),
        business: text(form, "business"),
        website: typedWebsite(text(form, "website")),
        note: orNull(form, "note"),
        kind: form.get("private") === "on" ? "private" : "company",
        donorAgreed: form.get("donorAgreed") === "on",
      }),
    done: back(sponsorPage),
  },
  "sponsor-archive": {
    call: (form) =>
      call(form, "PATCH", `sponsors/${text(form, "sponsorId")}`, ["sponsorId"], {
        archived: text(form, "archived") === "true",
      }),
    done: back(sponsorPage),
  },
  "sponsor-levels": {
    call: (form) =>
      call(form, "PUT", "sponsor-levels", [], {
        main: orNull(form, "main"),
        partner: orNull(form, "partner"),
        supporter: orNull(form, "supporter"),
      }),
    done: back((form) => `${club(form)}/sponsors`),
  },
  "sponsor-logo-remove": {
    call: (form) =>
      call(
        form,
        "DELETE",
        `sponsors/${text(form, "sponsorId")}/logo?background=${text(form, "background") === "dark" ? "dark" : "light"}`,
        ["sponsorId"],
      ),
    done: back(sponsorPage),
  },
  "sponsor-agreement-create": {
    call: (form) => {
      const body = agreementBody(form);
      if (isInvalid(body)) return body;
      return call(form, "POST", "sponsor-agreements", ["sponsorId"], {
        ...body,
        sponsorId: text(form, "sponsorId"),
        status: text(form, "status") === "active" ? "active" : "draft",
      });
    },
    done: (form, result) => `${sponsorPage(form)}#${(result as SponsorAgreement).id}`,
    apiFields: { amountMinor: "amount", placements: "placement", instalments: "split" },
  },
  "sponsor-agreement-save": {
    call: (form) => {
      const body = agreementBody(form);
      if (isInvalid(body)) return body;
      const path = `sponsor-agreements/${text(form, "agreementId")}`;
      return call(form, "PATCH", path, ["agreementId"], body);
    },
    done: back(sponsorPage),
    apiFields: { amountMinor: "amount", placements: "placement", instalments: "split" },
  },
  "sponsor-agreement-status": {
    call: (form) =>
      call(form, "PATCH", `sponsor-agreements/${text(form, "agreementId")}`, ["agreementId"], {
        status: text(form, "status") === "ended" ? "ended" : "active",
      }),
    done: back(sponsorPage),
  },
  "sponsor-document-remove": {
    call: (form) =>
      call(form, "DELETE", `sponsor-agreements/${text(form, "agreementId")}/document`, [
        "agreementId",
      ]),
    done: back(sponsorPage),
  },
  "sponsor-instalment-handled": {
    call: (form) =>
      call(form, "PATCH", `sponsor-instalments/${text(form, "instalmentId")}`, ["instalmentId"], {
        handled: text(form, "handled") === "true",
      }),
    done: back((form) => `${club(form)}/sponsors/invoicing`),
  },
};
