// SPDX-License-Identifier: AGPL-3.0-only
// Shared parts of the payout pages (P3.9): what the caller may do in the
// club, and what the treasurer should see before paying someone (no
// account, an account changed since the claim was approved, a mileage rate
// above the tax-free one), and a payout the provider has not answered about.
import { enumKey } from "@laganda/i18n";
import type { PayoutNote } from "@laganda/shared";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { getMyClubs } from "../server/data.ts";
import { ActionForm, secondaryButtonClass } from "./action-form.tsx";

/** The club and what the caller may do with its payouts (the API decides in the end). */
export async function payoutAccess(clubId: string) {
  const mine = await getMyClubs();
  const found = mine.clubs.find((c) => c.club.id === clubId);
  if (!found) notFound();
  const permissions = found.permissions as readonly string[];
  return {
    club: found.club,
    read: permissions.includes("club.payout_batches.read"),
    pay: permissions.includes("club.expenses.pay"),
    expenses: permissions.includes("club.expenses.read"),
    accounting: permissions.includes("club.accounting.read"),
  };
}

export async function PayoutNotes({ notes }: { notes: readonly PayoutNote[] }) {
  if (notes.length === 0) return null;
  const t = await getTranslations();
  return (
    <ul className="space-y-1 text-sm" data-testid="payout-notes">
      {notes.map((n) => (
        <li key={n} className="rounded bg-protected-soft px-2 py-1" data-note={n}>
          {t(enumKey("payouts.notes", n))}
        </li>
      ))}
    </ul>
  );
}

/** Why a payout waits or failed: the host's own codes in words, a provider's as they are. */
export async function PayoutReason({ code }: { code: string }) {
  const t = await getTranslations();
  const key = enumKey("payouts.reason", code);
  return (
    <p className="max-w-prose text-sm text-muted" data-testid="payout-error-code" data-code={code}>
      {key === "common.other" ? code : t(key)}
    </p>
  );
}

/**
 * A payout the provider has not given a certain answer about (ADR 0064,
 * "Unanswered calls"): asking again, and saying how it ended.
 */
export async function SettlePayout({
  facts,
  payoutId,
  canSettle,
}: {
  /** The hidden fields that name the batch. */
  facts: ReactNode;
  payoutId: string;
  canSettle: boolean;
}) {
  const t = await getTranslations();
  const answer = (outcome: "paid" | "not_paid") => (
    <ActionForm action="payout-settle">
      {facts}
      <input type="hidden" name="payoutId" value={payoutId} />
      <input type="hidden" name="outcome" value={outcome} />
      <button
        type="submit"
        className={secondaryButtonClass}
        data-testid={`payout-settle-${outcome}`}
      >
        {t(`payouts.attention.${outcome}`)}
      </button>
    </ActionForm>
  );
  return (
    <div className="max-w-prose space-y-2 text-sm" data-testid="payout-attention">
      <p className="font-medium">{t("payouts.attention.title")}</p>
      {canSettle ? (
        <>
          <p>{t("payouts.attention.help")}</p>
          <div className="flex flex-wrap gap-2">
            <ActionForm action="payout-start">
              {facts}
              <button type="submit" className={secondaryButtonClass} data-testid="payout-ask-again">
                {t("payouts.attention.check")}
              </button>
            </ActionForm>
            {answer("paid")}
            {answer("not_paid")}
          </div>
        </>
      ) : null}
    </div>
  );
}
