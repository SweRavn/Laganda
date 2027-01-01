// SPDX-License-Identifier: AGPL-3.0-only
// The fees that no fiscal year covered when they came (issue 69): what the
// accounting module asks for, and what booking them afterwards needs to know
// about how things were then.
import { type SQL, sql, type Tx } from "@laganda/db";

import {
  dayFrom,
  dayWithin,
  unbookedColumns,
  type UnbookedWindow,
} from "../../platform/domain/unbooked-rows.ts";
import type { InvoicePaymentRow, InvoiceRow, LineRow } from "./fees.repository.ts";

export function rows(w: UnbookedWindow): SQL[] {
  const { days } = w;
  const claims = [
    // Invoices issued together are booked together, as the run was.
    sql`SELECT ${unbookedColumns({
      kind: "fee_invoices",
      source: "fee_invoice_run",
      sourceId: sql`i.id`,
      id: sql`i.id`,
      itemId: sql`first_value(i.id) OVER (PARTITION BY i.run_id, i.created_at ORDER BY i.id)`,
      at: sql`i.created_at`,
      day: sql`i.issue_date`,
      amountMinor: sql`i.total_minor`,
      currency: sql`i.currency`,
      claim: true,
    })}
      FROM public.fee_invoices i
      WHERE i.club_id = app.current_club_id() AND i.kind = 'invoice' AND i.voucher_id IS NULL
        AND ${dayFrom(sql`i.issue_date`, w)}
        AND NOT EXISTS (SELECT 1 FROM public.fee_invoice_payments p
          WHERE p.invoice_id = i.id AND p.voucher_id IS NOT NULL)`,
    ...(days
      ? [
          sql`SELECT ${unbookedColumns({
            kind: "fee_credit_notes",
            source: "fee_credit_note",
            sourceId: sql`n.id`,
            id: sql`n.id`,
            at: sql`n.created_at`,
            day: sql`n.issue_date`,
            amountMinor: sql`-n.total_minor`,
            currency: sql`n.currency`,
            parentId: sql`i.id`,
            parentVoucherId: sql`i.voucher_id`,
            needsParent: true,
          })}
            FROM public.fee_invoices n
            JOIN public.fee_invoices i ON i.id = n.credits_invoice_id
            WHERE n.club_id = app.current_club_id() AND n.kind = 'credit_note'
              AND n.voucher_id IS NULL AND n.issue_date >= ${days.from}::date`,
          sql`SELECT ${unbookedColumns({
            kind: "fee_reminders",
            source: "fee_reminder",
            sourceId: sql`r.id`,
            id: sql`r.id`,
            at: sql`r.created_at`,
            day: sql`r.sent_on`,
            amountMinor: sql`r.fee_minor`,
            currency: sql`i.currency`,
            parentId: sql`i.id`,
            parentVoucherId: sql`i.voucher_id`,
            needsParent: true,
          })}
            FROM public.fee_invoice_reminders r
            JOIN public.fee_invoices i ON i.id = r.invoice_id
            WHERE r.club_id = app.current_club_id() AND r.voucher_id IS NULL AND r.fee_minor > 0
              AND r.sent_on >= ${days.from}::date`,
        ]
      : []),
  ];
  return [
    ...(w.accrual ? claims : []),
    sql`SELECT ${unbookedColumns({
      kind: "fee_payments",
      source: sql`CASE WHEN p.source = 'credit' THEN 'fee_invoice_credit'
        WHEN p.amount_minor > 0 THEN 'fee_invoice_payment' ELSE 'fee_invoice_refund' END`,
      sourceId: sql`p.id`,
      id: sql`p.id`,
      at: sql`p.created_at`,
      day: sql`p.paid_on`,
      amountMinor: sql`abs(p.amount_minor)`,
      currency: sql`i.currency`,
      parentId: sql`i.id`,
      parentVoucherId: sql`i.voucher_id`,
    })}
      FROM public.fee_invoice_payments p
      JOIN public.fee_invoices i ON i.id = p.invoice_id
      WHERE p.club_id = app.current_club_id() AND p.voucher_id IS NULL
        AND ${dayFrom(sql`p.paid_on`, w)}`,
    ...(days
      ? [
          sql`SELECT ${unbookedColumns({
            kind: "fee_payments",
            source: "fee_credit_refund",
            sourceId: sql`c.id`,
            id: sql`c.id`,
            at: sql`c.created_at`,
            day: sql`c.refunded_on`,
            amountMinor: sql`-c.amount_minor`,
            currency: sql`c.currency`,
            parentId: sql`k.invoice_payment_id`,
          })}
            FROM public.fee_payer_credits c
            JOIN public.fee_payer_credits k ON k.id = c.credit_id
            WHERE c.club_id = app.current_club_id() AND c.source = 'refunded'
              AND c.voucher_id IS NULL AND ${dayWithin(sql`c.refunded_on`, days)}`,
        ]
      : []),
  ];
}

/** The invoices written in the same transaction for the same run. */
const issuedWith = (firstId: string): SQL => sql`
  FROM public.fee_invoices f
  JOIN public.fee_invoices i ON i.club_id = f.club_id AND i.run_id = f.run_id
    AND i.created_at = f.created_at
  WHERE f.club_id = app.current_club_id() AND f.id = ${firstId}::uuid
    AND i.kind = 'invoice' AND i.voucher_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.fee_invoice_payments p
      WHERE p.invoice_id = i.id AND p.voucher_id IS NOT NULL)`;

export async function requestsIssuedWith(tx: Tx, firstId: string): Promise<string[]> {
  const { rows: found } = await tx.execute<{ id: string }>(sql`
    SELECT i.payment_request_id AS id ${issuedWith(firstId)} AND i.payment_request_id IS NOT NULL`);
  return found.map((r) => r.id);
}

export async function lockIssuedWith(
  tx: Tx,
  firstId: string,
): Promise<{ id: string; issueDate: string; totalMinor: number; runName: string }[]> {
  const { rows: found } = await tx.execute<{
    id: string;
    issue_date: string;
    total: string;
    run_name: string;
  }>(sql`
    SELECT i.id, i.issue_date::text, i.total_minor::text AS total,
      (SELECT r.name FROM public.fee_invoice_runs r WHERE r.id = i.run_id) AS run_name
    ${issuedWith(firstId)} ORDER BY i.id FOR UPDATE OF i`);
  return found.map((r) => ({
    id: r.id,
    issueDate: r.issue_date,
    totalMinor: Number(r.total),
    runName: r.run_name,
  }));
}

const uuids = (ids: readonly string[]) => `{${ids.join(",")}}`;

export async function linesOfInvoices(
  tx: Tx,
  invoiceIds: readonly string[],
): Promise<Pick<LineRow, "planId" | "amountMinor" | "vatCode" | "vatMinor" | "groupId">[]> {
  const { rows: found } = await tx.execute<{
    plan_id: string | null;
    amount_minor: number;
    vat_code: string;
    vat_minor: number;
    group_id: string | null;
  }>(sql`
    SELECT plan_id, amount_minor, vat_code, vat_minor, group_id FROM public.fee_invoice_lines
    WHERE club_id = app.current_club_id() AND invoice_id = ANY (${uuids(invoiceIds)}::uuid[])
    ORDER BY id`);
  return found.map((r) => ({
    planId: r.plan_id,
    amountMinor: r.amount_minor,
    vatCode: r.vat_code,
    vatMinor: r.vat_minor,
    groupId: r.group_id,
  }));
}

/** The reminder fee this note took away: it was the last, and credited all. */
export async function waivedBy(tx: Tx, invoice: InvoiceRow, noteId: string): Promise<number> {
  if (invoice.status !== "credited") return 0;
  const { rows: found } = await tx.execute<{ fee: string }>(sql`
    SELECT coalesce(sum(r.fee_minor), 0)::text AS fee FROM public.fee_invoice_reminders r
    WHERE r.club_id = app.current_club_id() AND r.invoice_id = ${invoice.id}::uuid
      AND ${noteId}::uuid = (SELECT n.id FROM public.fee_invoices n
        WHERE n.credits_invoice_id = ${invoice.id}::uuid ORDER BY n.number DESC LIMIT 1)`);
  return Number(found[0]?.fee ?? 0);
}

export async function reminder(
  tx: Tx,
  id: string,
): Promise<{ id: string; invoiceId: string; sentOn: string; feeMinor: number } | null> {
  const { rows: found } = await tx.execute<{
    invoice_id: string;
    sent_on: string;
    fee_minor: number;
  }>(sql`
    SELECT invoice_id, sent_on::text, fee_minor FROM public.fee_invoice_reminders
    WHERE club_id = app.current_club_id() AND id = ${id}::uuid AND voucher_id IS NULL`);
  const r = found[0];
  return r ? { id, invoiceId: r.invoice_id, sentOn: r.sent_on, feeMinor: r.fee_minor } : null;
}

export async function invoiceOfPayment(tx: Tx, paymentId: string): Promise<string | null> {
  const { rows: found } = await tx.execute<{ invoice_id: string }>(sql`
    SELECT invoice_id FROM public.fee_invoice_payments
    WHERE club_id = app.current_club_id() AND id = ${paymentId}::uuid`);
  return found[0]?.invoice_id ?? null;
}

/** The money on an invoice as it was recorded; in one transaction, money in comes first. */
export async function paymentsInOrder(
  tx: Tx,
  invoiceId: string,
): Promise<Pick<InvoicePaymentRow, "id" | "amountMinor" | "paidOn" | "source" | "voucherId">[]> {
  const { rows: found } = await tx.execute<{
    id: string;
    amount_minor: number;
    paid_on: string;
    source: InvoicePaymentRow["source"];
    voucher_id: string | null;
  }>(sql`
    SELECT id, amount_minor, paid_on::text, source, voucher_id FROM public.fee_invoice_payments
    WHERE club_id = app.current_club_id() AND invoice_id = ${invoiceId}::uuid
    ORDER BY created_at, amount_minor < 0, id`);
  return found.map((r) => ({
    id: r.id,
    amountMinor: r.amount_minor,
    paidOn: r.paid_on,
    source: r.source,
    voucherId: r.voucher_id,
  }));
}

/** What was credited and charged for reminders when a payment was recorded. */
export async function invoiceAt(
  tx: Tx,
  invoice: InvoiceRow,
  paymentId: string,
): Promise<Pick<InvoiceRow, "totalMinor" | "creditedMinor" | "reminderFeeMinor">> {
  const { rows: found } = await tx.execute<{ credited: string; fee: string }>(sql`
    SELECT
      (SELECT coalesce(-sum(n.total_minor), 0) FROM public.fee_invoices n
        WHERE n.credits_invoice_id = p.invoice_id AND n.created_at <= p.created_at)::text AS credited,
      (SELECT coalesce(sum(r.fee_minor), 0) FROM public.fee_invoice_reminders r
        WHERE r.invoice_id = p.invoice_id AND r.created_at <= p.created_at)::text AS fee
    FROM public.fee_invoice_payments p
    WHERE p.club_id = app.current_club_id() AND p.id = ${paymentId}::uuid`);
  const creditedMinor = Number(found[0]?.credited ?? 0);
  return {
    totalMinor: invoice.totalMinor,
    creditedMinor,
    reminderFeeMinor: creditedMinor >= invoice.totalMinor ? 0 : Number(found[0]?.fee ?? 0),
  };
}

export async function creditRefund(
  tx: Tx,
  id: string,
): Promise<{
  id: string;
  payerPersonId: string;
  refundedOn: string;
  amountMinor: number;
  invoiceNumber: number;
} | null> {
  const { rows: found } = await tx.execute<{
    payer_person_id: string;
    refunded_on: string;
    amount: string;
    number: number;
  }>(sql`
    SELECT c.payer_person_id, c.refunded_on::text, (-c.amount_minor)::text AS amount, i.number
    FROM public.fee_payer_credits c
    JOIN public.fee_payer_credits k ON k.id = c.credit_id
    JOIN public.fee_invoices i ON i.id = k.invoice_id
    WHERE c.club_id = app.current_club_id() AND c.id = ${id}::uuid AND c.source = 'refunded'
      AND c.voucher_id IS NULL FOR UPDATE OF c`);
  const r = found[0];
  return r
    ? {
        id,
        payerPersonId: r.payer_person_id,
        refundedOn: r.refunded_on,
        amountMinor: Number(r.amount),
        invoiceNumber: r.number,
      }
    : null;
}

export async function setCreditVoucher(tx: Tx, id: string, voucherId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.fee_payer_credits SET voucher_id = ${voucherId}::uuid
    WHERE club_id = app.current_club_id() AND id = ${id}::uuid`);
}

/** The credit that this money on an invoice was kept as, or taken from. */
export async function setCreditVoucherOfPayment(
  tx: Tx,
  paymentId: string,
  voucherId: string,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.fee_payer_credits SET voucher_id = ${voucherId}::uuid
    WHERE club_id = app.current_club_id() AND invoice_payment_id = ${paymentId}::uuid`);
}
