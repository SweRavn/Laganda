// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of the operators' account of what running the installation
// costs (D.1). Amounts are typed as people write them ("1 250,50"). No reason
// is asked for: writing down a bill is its own.
import {
  CONTRIBUTION_KINDS,
  COST_KINDS,
  CostMonthSchema,
  isUuid,
  UpdateCostSettingsSchema,
} from "@laganda/shared";

import { parseAmount } from "./accounting-actions.ts";
import type { ApiCall, FormAction, InvalidForm } from "./form-action.ts";
import { safeReturnTo } from "./return-to.ts";

const ENTRIES = "/api/v1/ops/costs/entries";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const on = (form: FormData, name: string) => form.get(name) === "on";
const id = (form: FormData, name: string): string | null => {
  const value = text(form, name);
  return isUuid(value) ? value : null;
};
const month = (form: FormData, name = "month"): string | null =>
  CostMonthSchema.safeParse(text(form, name)).data ?? null;
/** Zero is allowed for a month of what repeats: nothing was paid. */
const amount = (form: FormData, least: 0 | 1): number | null => {
  const typed = text(form, "amount");
  const minor = typed ? parseAmount(typed) : null;
  return minor !== null && minor >= least ? minor : null;
};
const WRONG_AMOUNT: InvalidForm = { invalid: "invalid_input", fields: { amount: "invalid" } };

/** Back to the months that were shown, with what was done. */
const back = (key: "added" | "saved" | "ended" | "removed") => (form: FormData) => {
  const path = safeReturnTo(text(form, "back"), "/ops/costs");
  return `${path}${path.includes("?") ? "&" : "?"}${key}=1`;
};

/** A month of what repeats, or an entry of its own. */
function put(
  form: FormData,
  values: { amountMinor: number; confirmed: boolean; note?: string; changesLater?: boolean },
): ApiCall | null {
  const first = id(form, "repeats");
  const at = month(form);
  if (first && at) {
    return { path: `${ENTRIES}/${first}/months/${at}`, method: "PUT", body: values };
  }
  const entryId = id(form, "entryId");
  const { changesLater: _, ...own } = values;
  return entryId ? { path: `${ENTRIES}/${entryId}`, method: "PATCH", body: own } : null;
}

export const OPEN_COSTS_ACTIONS: Record<string, FormAction> = {
  "ops-cost-paid-in": {
    call: (form) => {
      const kind = CONTRIBUTION_KINDS.find((k) => k === text(form, "kind"));
      const at = month(form);
      const amountMinor = amount(form, 1);
      if (amountMinor === null) return WRONG_AMOUNT;
      return kind && at
        ? {
            path: ENTRIES,
            method: "POST",
            body: { flow: "contribution", month: at, kind, amountMinor, note: text(form, "note") },
          }
        : null;
    },
    done: back("added"),
  },
  "ops-cost-add": {
    call: (form) => {
      const kind = COST_KINDS.find((k) => k === text(form, "kind"));
      const at = month(form);
      const amountMinor = amount(form, 1);
      if (amountMinor === null) return WRONG_AMOUNT;
      if (!kind || !at) return null;
      const given = on(form, "given");
      if (given && kind !== "work") {
        return { invalid: "cost_given_work", fields: { given: "cost_given_work" } };
      }
      return {
        path: ENTRIES,
        method: "POST",
        body: {
          flow: "cost",
          month: at,
          kind,
          amountMinor,
          note: text(form, "note"),
          repeats: on(form, "repeats"),
          confirmed: on(form, "confirmed"),
          given,
        },
      };
    },
    done: back("added"),
  },
  // One tap: the bill was what was expected.
  "ops-cost-confirm": {
    call: (form) => {
      const amountMinor = Number(text(form, "amountMinor"));
      return Number.isSafeInteger(amountMinor) ? put(form, { amountMinor, confirmed: true }) : null;
    },
    done: back("saved"),
  },
  "ops-cost-save": {
    call: (form) => {
      const amountMinor = amount(form, id(form, "repeats") ? 0 : 1);
      if (amountMinor === null) return WRONG_AMOUNT;
      return put(form, {
        amountMinor,
        confirmed: on(form, "confirmed"),
        note: text(form, "note"),
        changesLater: on(form, "changesLater"),
      });
    },
    done: back("saved"),
  },
  "ops-cost-end": {
    call: (form) => {
      const entryId = id(form, "entryId");
      const lastMonth = text(form, "lastMonth") === "" ? null : month(form, "lastMonth");
      return entryId && (lastMonth || text(form, "lastMonth") === "")
        ? { path: `${ENTRIES}/${entryId}`, method: "PATCH", body: { lastMonth } }
        : null;
    },
    done: back("ended"),
  },
  "ops-cost-remove": {
    call: (form) => {
      const entryId = id(form, "entryId");
      return entryId ? { path: `${ENTRIES}/${entryId}`, method: "DELETE" } : null;
    },
    done: back("removed"),
  },
  "ops-cost-settings": {
    call: (form) => {
      const parsed = UpdateCostSettingsSchema.safeParse({
        warnFirstMonths: Number(text(form, "warnFirstMonths")),
        warnSecondMonths: Number(text(form, "warnSecondMonths")),
        limitMonths: Number(text(form, "limitMonths")),
        currency: text(form, "currency").toUpperCase(),
      });
      if (parsed.success) {
        return { path: "/api/v1/ops/costs/settings", method: "PUT", body: parsed.data };
      }
      const wrong = parsed.error.issues.map((i) => ({
        name: String(i.path[0]),
        code: i.code === "custom" ? "cost_warnings_order" : "invalid",
      }));
      return {
        invalid: "invalid_input",
        fields: Object.fromEntries(wrong.map(({ name, code }) => [name, code])),
      };
    },
    done: back("saved"),
  },
};
