// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of "Vart pengarna går" (D.2, ADR 0083): who sees the figures
// (one tap), the way shared costs are divided after its picture was looked
// at, and the board's comment. The API checks everything again.

import { isUuid, MONEY_FLOW_AUDIENCES, MONEY_FLOW_SHARINGS } from "@laganda/shared";

import type { ApiCall, FormAction } from "./form-action.ts";
import { safeReturnTo } from "./return-to.ts";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const save = (form: FormData, body: Record<string, unknown>): ApiCall | null => {
  const clubId = text(form, "clubId");
  return isUuid(clubId)
    ? { path: `/api/v1/clubs/${clubId}/money-flow/settings`, method: "PUT", body }
    : null;
};
const saved = (form: FormData) =>
  `${safeReturnTo(text(form, "back"), `/clubs/${text(form, "clubId")}/money/settings`)}?saved=1`;

/**
 * The shares among `share.<groupId>` fields, empty ones left out; null when
 * there is no such field. What is not a whole number from 1 to 1000 is left
 * out too: the picture shows what will be used.
 */
export function typedShares(
  fields: Iterable<readonly [string, string]>,
): (readonly [string, number])[] | null {
  const typed = [...fields].filter(([name]) => name.startsWith("share."));
  if (typed.length === 0) return null;
  return typed.flatMap(([name, value]) => {
    const id = name.slice("share.".length);
    const share = /^\d{1,4}$/.test(value.trim()) ? Number(value) : 0;
    return isUuid(id) && share >= 1 && share <= 1000 ? [[id, share] as const] : [];
  });
}

export const MONEY_FLOW_ACTIONS: Record<string, FormAction> = {
  "money-flow-audience": {
    call: (form) => {
      const audience = MONEY_FLOW_AUDIENCES.find((a) => a === text(form, "audience"));
      return audience ? save(form, { audience }) : null;
    },
    done: saved,
  },
  "money-flow-sharing": {
    call: (form) => {
      const sharing = MONEY_FLOW_SHARINGS.find((s) => s === text(form, "sharing"));
      if (!sharing) return null;
      const fields = [...form].map(
        ([name, value]) => [name, typeof value === "string" ? value : ""] as const,
      );
      const shares = sharing === "shares" ? (typedShares(fields) ?? []) : null;
      return save(form, {
        sharing,
        ...(shares ? { shares: shares.map(([groupId, share]) => ({ groupId, share })) } : {}),
      });
    },
    done: saved,
  },
  "money-flow-comment-save": {
    call: (form) => save(form, { comment: text(form, "comment") || null }),
    done: saved,
  },
};
