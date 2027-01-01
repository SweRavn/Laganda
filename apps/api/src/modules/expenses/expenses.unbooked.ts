// SPDX-License-Identifier: AGPL-3.0-only
// Expense claims and their payments that no fiscal year covered (issue 69).
import { type SQL, sql, type Tx } from "@laganda/db";

import {
  dayIn,
  dayWithin,
  instantIn,
  unbookedColumns,
  type UnbookedWindow,
} from "../../platform/domain/unbooked-rows.ts";

/** Approvals (accrual books): not those whose payment is booked, with the costs, already. */
export function approvals(w: UnbookedWindow): SQL[] {
  if (!w.days || !w.accrual) return [];
  return [
    sql`SELECT ${unbookedColumns({
      kind: "expense_claims",
      source: "expense_claim",
      sourceId: sql`c.id`,
      id: sql`c.id`,
      at: sql`c.decided_at`,
      day: dayIn(sql`c.decided_at`, w.timeZone),
      amountMinor: sql`c.amount_minor`,
      currency: sql`c.currency`,
      claim: true,
    })}
      FROM public.expense_claims c
      WHERE c.club_id = app.current_club_id() AND c.status <> 'rejected' AND c.voucher_id IS NULL
        AND ${instantIn(sql`c.decided_at`, w.days, w.timeZone)}
        AND c.paid_voucher_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.expense_payout_batches b
          WHERE b.id = c.payout_batch_id AND b.voucher_id IS NOT NULL)`,
  ];
}

/** Payments, by hand and in batches; a batch is one voucher and counts its claims. */
export function payments(w: UnbookedWindow): SQL[] {
  if (!w.days) return [];
  // When it was marked paid is not kept: within the day it was paid.
  const during = (day: SQL) => ({
    at: sql`(${day}::timestamp AT TIME ZONE ${w.timeZone})`,
    atLatest: sql`((${day} + 1)::timestamp AT TIME ZONE ${w.timeZone})`,
  });
  return [
    sql`SELECT ${unbookedColumns({
      kind: "expense_payouts",
      source: "expense_claim_payment",
      sourceId: sql`c.id`,
      id: sql`NULL::uuid`,
      itemId: sql`c.id`,
      ...during(sql`c.paid_on`),
      day: sql`c.paid_on`,
      amountMinor: sql`c.amount_minor`,
      currency: sql`c.currency`,
      parentId: sql`c.id`,
      parentVoucherId: sql`c.voucher_id`,
      byHand: sql`c.paid_from IS NULL`,
    })}
      FROM public.expense_claims c
      WHERE c.club_id = app.current_club_id() AND c.payout_batch_id IS NULL
        AND c.paid_voucher_id IS NULL AND ${dayWithin(sql`c.paid_on`, w.days)}`,
    sql`SELECT ${unbookedColumns({
      kind: "expense_payouts",
      source: "expense_payout_batch",
      sourceId: sql`b.id`,
      id: sql`NULL::uuid`,
      itemId: sql`b.id`,
      ...during(sql`b.paid_on`),
      day: sql`b.paid_on`,
      amountMinor: sql`c.amount_minor`,
      currency: sql`b.currency`,
      parentId: sql`c.id`,
      parentVoucherId: sql`c.voucher_id`,
    })}
      FROM public.expense_payout_batches b
      JOIN public.expense_claims c ON c.payout_batch_id = b.id AND c.status = 'paid'
      WHERE b.club_id = app.current_club_id() AND b.voucher_id IS NULL
        AND ${dayWithin(sql`b.paid_on`, w.days)}`,
  ];
}

export async function paidInBooks(tx: Tx, claimId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.expense_claims c
    LEFT JOIN public.expense_payout_batches b ON b.id = c.payout_batch_id
    WHERE c.club_id = app.current_club_id() AND c.id = ${claimId}::uuid
      AND (c.paid_voucher_id IS NOT NULL OR b.voucher_id IS NOT NULL)`);
  return rows.length > 0;
}

/** Bank or cash; null: paid before it was kept, or booked already. */
export async function paidFrom(tx: Tx, claimId: string): Promise<"bank" | "cash" | null> {
  const { rows } = await tx.execute<{ paid_from: "bank" | "cash" | null }>(sql`
    SELECT paid_from FROM public.expense_claims
    WHERE club_id = app.current_club_id() AND id = ${claimId}::uuid AND paid_voucher_id IS NULL`);
  return rows[0]?.paid_from ?? null;
}

export async function paidInBatch(tx: Tx, batchId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT id FROM public.expense_claims
    WHERE club_id = app.current_club_id() AND payout_batch_id = ${batchId}::uuid
      AND status = 'paid'`);
  return rows.map((r) => r.id);
}

export async function setBatchVoucher(tx: Tx, batchId: string, voucherId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.expense_payout_batches SET voucher_id = ${voucherId}::uuid
    WHERE club_id = app.current_club_id() AND id = ${batchId}::uuid`);
}
