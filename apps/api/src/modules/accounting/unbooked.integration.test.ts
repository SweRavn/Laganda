// SPDX-License-Identifier: AGPL-3.0-only
// The next fiscal year and booking afterwards (issue 69). Two clubs live
// through the same day of money: one whose year covered it from the start,
// and one whose last year had ended, that makes the next one afterwards and
// books. Their vouchers must be the same. Then what is never booked: from
// before the books, another currency, a claim whose money is already booked;
// what cannot be booked is told with its reason, and nothing is booked twice.

import type {
  BookedAfterwards,
  CashDesk,
  CashDeskCategoryList,
  CashDeskContribution,
  CashDeskContributionPreview,
  CashDeskEntry,
  DutyBuyout,
  FeeInvoicePage,
  FeePlan,
  FeeReminderRun,
  FiscalYear,
  PayoutBatchPreview,
  Unbooked,
} from "@laganda/shared";
import { localDate, yearEndStage } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { buildClub } from "../../testing/builders.ts";
import { type ApiResponse, at, DAY, HOUR, useConcurrencyTest } from "../../testing/concurrency.ts";
import {
  approve,
  buyoutSeason,
  claimPurchase,
  clubAuditOf,
  type MoneyClub,
  moneyClub,
  payRequest,
  putAccount,
  THIS_YEAR,
} from "../../testing/money.ts";

const c = useConcurrencyTest();
const LAST_YEAR = THIS_YEAR - 1;
const today = () => localDate(new Date(), "Europe/Stockholm");

const ok = <T>(res: ApiResponse): T => {
  expect(res.statusCode, res.body).toBeLessThan(300);
  return (res.body ? res.json<T>() : undefined) as T;
};
const by = async <T>(
  personId: string,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  body?: unknown,
): Promise<T> => ok<T>(await c.api(personId, method, url, { body, mfa: true }));

const unbooked = (x: MoneyClub) =>
  by<Unbooked>(x.treasurer.id, "GET", `${x.url}/accounting/unbooked`);
const book = (x: MoneyClub, after?: string) =>
  by<BookedAfterwards>(
    x.treasurer.id,
    "POST",
    `${x.url}/accounting/unbooked/book`,
    after ? { after } : {},
  );
const nextYear = (x: MoneyClub, over: Partial<FiscalYear> = {}) =>
  by<FiscalYear>(x.treasurer.id, "POST", `${x.url}/accounting/fiscal-years`, {
    startsOn: `${THIS_YEAR}-01-01`,
    endsOn: `${THIS_YEAR}-12-31`,
    currency: "SEK",
    method: "accrual",
    ...over,
  });
const sql = (text: string, values: unknown[]) => c.t.query<{ id: string }>("admin", text, values);

async function invoiced(x: MoneyClub, name: string, amountMinor: number) {
  const plan = await by<FeePlan>(x.treasurer.id, "POST", `${x.url}/fee-plans`, {
    name,
    kind: "training",
    targets: { groupIds: [x.groupId] },
    amountMinor,
    period: { kind: "dates", startsOn: `${THIS_YEAR}-01-01`, endsOn: `${THIS_YEAR}-12-31` },
  });
  await by(x.treasurer.id, "POST", `${x.url}/invoice-runs`, {
    name,
    planIds: [plan.id],
    onDate: `${THIS_YEAR}-03-01`,
    confirm: true,
  });
  const page = await by<FeeInvoicePage>(x.treasurer.id, "GET", `${x.url}/fee-invoices?limit=100`);
  return page.items.reduce((a, b) => (a.number > b.number ? a : b));
}
const payInvoice = (x: MoneyClub, id: string, amountMinor: number) =>
  by(x.treasurer.id, "POST", `${x.url}/fee-invoices/${id}/payments`, {
    amountMinor,
    paidOn: today(),
  });
const credit = (x: MoneyClub, id: string, body: Record<string, unknown>) =>
  by(x.treasurer.id, "POST", `${x.url}/fee-invoices/${id}/credit-notes`, body);
/** Reminds of one invoice today, as if it had been due 15 days ago. */
async function remind(x: MoneyClub, id: string) {
  await sql(
    "UPDATE fee_invoices SET issue_date = current_date - 45, due_date = current_date - 15 WHERE id = $1",
    [id],
  );
  const sent = await by<FeeReminderRun>(x.treasurer.id, "POST", `${x.url}/invoice-reminders`, {
    send: true,
    invoiceIds: [id],
  });
  expect(sent.items).toMatchObject([{ feeMinor: 6_000 }]);
  await sql("UPDATE fee_invoices SET issue_date = $2, due_date = $2 WHERE id = $1", [id, today()]);
}
const refund = async (x: MoneyClub, paymentId: string, amountMinor: number) => {
  await by(x.treasurer.id, "POST", `${x.url}/payments/${paymentId}/refunds`, {
    amountMinor,
    reason: "Fel",
  });
  await by(x.treasurer.id, "POST", `${x.url}/payments/${paymentId}/refresh`, {});
};

async function event(x: MoneyClub, title: string): Promise<{ id: string; requestId: string }> {
  const { id } = await by<{ id: string }>(x.coach.id, "POST", `${x.url}/events`, {
    title,
    audience: "groups",
    groupIds: [x.groupId],
    startsAt: at(10 * DAY),
    endsAt: at(10 * DAY + 8 * HOUR),
    registrationClosesAt: at(7 * DAY),
    publish: true,
    priceMinor: 15_000,
  });
  await by(x.parent.id, "PUT", `/events/${id}/registrations/${x.child.id}`, { answers: {} });
  const { rows } = await sql("SELECT id FROM payment_requests WHERE event_id = $1", [id]);
  return { id, requestId: rows[0]!.id };
}

async function desk(x: MoneyClub): Promise<string> {
  const made = await by<CashDesk>(x.treasurer.id, "POST", `${x.url}/cash-desks`, {
    groupId: x.groupId,
    holding: "own_account",
    openingBalanceMinor: 100_000,
    openingDate: today(),
  });
  return made.id;
}
async function entry(
  x: MoneyClub,
  deskId: string,
  kind: string,
  key: string,
  amountMinor: number,
  date = today(),
) {
  const { items } = await by<CashDeskCategoryList>(
    x.treasurer.id,
    "GET",
    `${x.url}/cash-desk-categories`,
  );
  return by<CashDeskEntry>(x.keeper.id, "POST", `${x.url}/cash-desks/${deskId}/entries`, {
    kind,
    date,
    amountMinor,
    categoryId: items.find((i) => i.packKey === key)!.id,
    text: "Kiosk",
  });
}

/** Everything other modules book, in one day; amounts differ so a mix-up shows. */
async function dayOfMoney(x: MoneyClub, buyoutToDesk: boolean): Promise<void> {
  // Event fees: paid and partly paid back; and one place given up.
  const cup = await event(x, "Höstcupen");
  const paid = await payRequest(c, x, x.parent.id, cup.requestId);
  await refund(x, paid, 4_000);
  const camp = await event(x, "Lägret");
  await by(x.parent.id, "DELETE", `/events/${camp.id}/registrations/${x.child.id}`);

  // Invoices: one paid too much; the next takes the credit, is reminded and
  // paid with the fee; one credited in part and then wholly with its fee.
  await by(x.treasurer.id, "PUT", `${x.url}/fee-settings`, {
    bankAccount: { kind: "bankgiro", number: "5050-1055" },
    reminderFeeMinor: 6_000,
    terms: "Påminnelseavgift 60 kr tas ut vid försenad betalning.",
    reminderDays: [10],
  });
  const first = await invoiced(x, "Avgift 1", 30_000);
  await payInvoice(x, first.id, 40_000);
  const second = await invoiced(x, "Avgift 2", 21_000);
  await remind(x, second.id);
  await payInvoice(x, second.id, 9_000);
  await payInvoice(x, second.id, 8_000);
  const third = await invoiced(x, "Avgift 3", 33_000);
  const [line] = (
    await by<{ lines: { id: string }[] }>(
      x.treasurer.id,
      "GET",
      `${x.url}/fee-invoices/${third.id}`,
    )
  ).lines;
  await credit(x, third.id, {
    reason: "Sjuk",
    lines: [{ lineId: line!.id, amountMinor: 5_000 }],
  });
  await remind(x, third.id);
  await credit(x, third.id, { reason: "Slutat" });
  // Paid through the provider, and part of it back; then what is kept paid out.
  const fourth = await invoiced(x, "Avgift 4", 17_000);
  const provider = await payRequest(c, x, x.parent.id, fourth.paymentRequestId!);
  await refund(x, provider, 2_500);
  const fifth = await invoiced(x, "Avgift 5", 11_000);
  await payInvoice(x, fifth.id, 12_100);
  const { items: kept } = await by<{ items: { id: string }[] }>(
    x.treasurer.id,
    "GET",
    `${x.url}/fee-credits`,
  );
  await by(x.treasurer.id, "POST", `${x.url}/fee-credits/${kept[0]!.id}/refund`, {
    refundedOn: today(),
  });

  // Claims: one paid by hand from the till, two in a batch.
  const single = await claimPurchase(c, x, x.keeper.id, { amountMinor: 64_900 });
  await approve(c, x, single, x.treasurer.id);
  await by(x.treasurer.id, "POST", `${x.url}/expense-claims/${single}/paid`, {
    paidOn: today(),
    note: "Kontant",
    from: "cash",
  });
  ok(await putAccount(c, x, x.keeper.id));
  const claims = [];
  for (const amountMinor of [10_100, 20_200]) {
    const id = await claimPurchase(c, x, x.keeper.id, { amountMinor });
    await approve(c, x, id, x.treasurer.id);
    claims.push(id);
  }
  const { batch } = await by<PayoutBatchPreview>(
    x.treasurer.id,
    "POST",
    `${x.url}/payout-batches`,
    {
      method: "manual",
      claimIds: claims,
      confirm: true,
    },
  );
  await by(x.treasurer.id, "POST", `${x.url}/payout-batches/${batch!.id}/paid`, {
    paidOn: today(),
  });

  // The team's desk: money in and out, one taken back, a contribution paid and
  // partly paid back, and money moved both ways.
  const deskId = await desk(x);
  await entry(x, deskId, "deposit", "income.sales", 18_500);
  await entry(x, deskId, "cost", "cost.cups", 7_700);
  const wrong = await entry(x, deskId, "deposit", "income.sales", 900);
  await by(x.keeper.id, "POST", `${x.url}/cash-desks/${deskId}/entries/${wrong.id}/reversal`, {
    reason: "Fel belopp",
  });
  const collected = await by<CashDeskContributionPreview>(
    x.keeper.id,
    "POST",
    `${x.url}/cash-desks/${deskId}/contributions`,
    { title: "Cup", amountMinor: 30_000, dueDate: `${THIS_YEAR + 1}-01-31`, confirm: true },
  );
  const { shareList } = await by<CashDeskContribution>(
    x.keeper.id,
    "GET",
    `${x.url}/cash-desks/${deskId}/contributions/${collected.contributionId!}`,
  );
  const share = shareList.find((s) => s.person.id === x.child.id)!;
  const { rows } = await sql(
    "SELECT payment_request_id AS id FROM cash_desk_contribution_shares WHERE id = $1",
    [share.id],
  );
  const contribution = await payRequest(c, x, x.parent.id, rows[0]!.id);
  await refund(x, contribution, 1_300);
  for (const move of [
    { fromDeskId: null, toDeskId: deskId, amountMinor: 20_000, held: true },
    { fromDeskId: deskId, toDeskId: null, amountMinor: 3_300 },
  ]) {
    await by(x.treasurer.id, "POST", `${x.url}/cash-desk-transfers`, {
      ...move,
      date: today(),
      text: "Flytt",
    });
  }

  // Bought-out duties: through the provider and partly back, and in cash.
  const seasonId = await buyoutSeason(c, x, { priceMinor: 5_000, toCashDesk: buyoutToDesk });
  const bought = await by<DutyBuyout>(x.parent.id, "POST", `${x.url}/duty-buyouts`, {
    groupId: x.groupId,
    seasonId,
    countsForPersonId: x.child.id,
    shares: 1,
    amountMinor: 5_000,
  });
  const duty = await payRequest(c, x, x.parent.id, bought.paymentRequestId!);
  await refund(x, duty, 1_100);
  await by(x.coach.id, "POST", `${x.url}/groups/${x.groupId}/duty-buyouts`, {
    seasonId,
    countsForPersonId: x.child.id,
    shares: 1,
    amountMinor: 2_200,
    paidOn: today(),
    received: "cash",
  });
}

interface Booked {
  voucher: string;
  source: string;
  series: string;
  number: number;
}
/** The club's vouchers in the order of their numbers, each with its lines. */
async function vouchers(x: MoneyClub): Promise<Booked[]> {
  const { rows } = await c.t.query<Booked>(
    "admin",
    `SELECT v.source, s.code AS series, v.number,
        concat_ws(' | ', s.code, v.source, v.date, v.text, v.status, (
          SELECT string_agg(concat_ws(' ', a.number, l.amount_minor, l.vat_code, o.name, p.name), ', '
            ORDER BY a.number, l.amount_minor)
          FROM accounting_voucher_lines l
          JOIN accounting_accounts a ON a.id = l.account_id
          LEFT JOIN accounting_objects o ON o.id = l.cost_centre_id
          LEFT JOIN accounting_objects p ON p.id = l.project_id
          WHERE l.voucher_id = v.id)) AS voucher
       FROM accounting_vouchers v JOIN accounting_series s ON s.id = v.series_id
      WHERE v.club_id = $1 ORDER BY s.code, v.number`,
    [x.club.id],
  );
  return rows;
}

/** Rows of the money's tables that say which voucher they are on, by table. */
async function linked(x: MoneyClub): Promise<Record<string, number>> {
  const { rows } = await c.t.query<{ name: string; n: number }>(
    "admin",
    [
      "payment_requests",
      "payments",
      "payment_refunds",
      "fee_invoices",
      "fee_invoice_payments",
      "fee_invoice_reminders",
      "fee_payer_credits",
      "cash_desk_entries",
      "cash_desk_transfers",
      "duty_buyouts",
      "expense_claims",
      "expense_payout_batches",
    ]
      .map(
        (table) =>
          `SELECT '${table}' AS name, count(voucher_id)::int AS n FROM ${table} WHERE club_id = $1`,
      )
      .join(" UNION ALL "),
    [x.club.id],
  );
  return Object.fromEntries(rows.map((r) => [r.name, r.n]));
}

describe.each([
  { method: "accrual" as const, buyoutToDesk: false },
  { method: "accrual" as const, buyoutToDesk: true },
  { method: "cash" as const, buyoutToDesk: false },
  { method: "cash" as const, buyoutToDesk: true },
])("a day no fiscal year covered ($method, buy-outs to the desk: $buyoutToDesk)", (o) => {
  it("is booked afterwards just as it would have been, once", async () => {
    const intime = await moneyClub(c, { books: o.method, year: LAST_YEAR });
    await nextYear(intime, { method: o.method });
    await dayOfMoney(intime, o.buyoutToDesk);
    // Nothing was missed, and nothing is offered.
    expect((await unbooked(intime)).items).toEqual([]);
    expect(await book(intime)).toEqual({ booked: 0, refused: [], next: null });

    const late = await moneyClub(c, { books: o.method, year: LAST_YEAR });
    await dayOfMoney(late, o.buyoutToDesk);
    expect(await vouchers(late)).toEqual([]);
    const before = await unbooked(late);
    expect(before.nextYear).toEqual({
      startsOn: `${THIS_YEAR}-01-01`,
      endsOn: `${THIS_YEAR}-12-31`,
      currency: "SEK",
      method: o.method,
      stage: "ended",
      lastEndsOn: `${LAST_YEAR}-12-31`,
    });
    expect(new Set(before.items.map((i) => i.state))).toEqual(new Set(["no_year"]));
    expect(before.items.map((i) => i.kind).sort()).toEqual(
      [
        "cash_desks",
        "duty_buyouts",
        "event_payments",
        "expense_payouts",
        "fee_payments",
        ...(o.method === "accrual"
          ? ["event_fees", "expense_claims", "fee_credit_notes", "fee_invoices", "fee_reminders"]
          : []),
      ].sort(),
    );
    expect(before.items.find((i) => i.kind === "event_payments")).toMatchObject({
      currency: "SEK",
      count: 2,
      amountMinor: 19_000,
    });
    // Nothing to book before the year is there.
    expect(await book(late)).toEqual({ booked: 0, refused: [], next: null });

    await nextYear(late, { method: o.method });
    const ready = await unbooked(late);
    // In December the year after it is already asked for.
    expect(ready.nextYear?.stage ?? null).toBe(yearEndStage(`${THIS_YEAR}-12-31`, today()));
    expect(ready.items.map((i) => ({ ...i, state: "no_year" }))).toEqual(
      expect.arrayContaining(before.items),
    );
    const done = await book(late);
    expect(done).toMatchObject({ refused: [], next: null });
    expect(done.booked).toBe(ready.items.reduce((s, i) => s + i.count, 0));

    const booked = await vouchers(late);
    expect(booked.map((v) => v.voucher).sort()).toEqual(
      (await vouchers(intime)).map((v) => v.voucher).sort(),
    );
    expect(await linked(late)).toEqual(await linked(intime));
    // Gapless from 1 in each series, a claim before what settles or corrects it.
    for (const series of new Set(booked.map((v) => v.series))) {
      const numbers = booked.filter((v) => v.series === series).map((v) => v.number);
      expect(numbers).toEqual(numbers.map((_, i) => i + 1));
    }
    if (o.method === "accrual") {
      const c = booked.filter((v) => v.series === "C").map((v) => v.source);
      expect(c.lastIndexOf("fee_invoice_run")).toBeLessThan(c.indexOf("fee_invoice_payment"));
      expect(c.lastIndexOf("fee_invoice_run")).toBeLessThan(c.indexOf("fee_credit_note"));
    }
    expect((await unbooked(late)).items).toEqual([]);
    expect(await book(late)).toEqual({ booked: 0, refused: [], next: null });
    expect(await vouchers(late)).toEqual(booked);
    expect(
      (await clubAuditOf(c.t, late.club.id)).filter((a) => a === "accounting.unbooked.booked"),
    ).toHaveLength(1);
  });
});

describe("what is booked afterwards", () => {
  it("is not what came before the books, in another currency, or in a club without books", async () => {
    const x = await moneyClub(c, { books: null });
    const early = await event(x, "Före bokföringen");
    await payRequest(c, x, x.parent.id, early.requestId);
    expect(await unbooked(x)).toEqual({ nextYear: null, items: [] });
    expect(
      (await c.api(x.treasurer.id, "POST", `${x.url}/accounting/unbooked/book`, { body: {} }))
        .statusCode,
    ).toBe(409);
    await by(x.treasurer.id, "POST", `${x.url}/accounting/enable`, {
      template: "se.sports_club",
      fiscalYear: {
        startsOn: `${LAST_YEAR}-01-01`,
        endsOn: `${LAST_YEAR}-12-31`,
        currency: "SEK",
        method: "cash",
      },
    });
    expect((await unbooked(x)).items).toEqual([]);
    const later = await event(x, "Efter");
    const euros = await event(x, "Utomlands");
    await payRequest(c, x, x.parent.id, later.requestId);
    await payRequest(c, x, x.parent.id, euros.requestId);
    await sql("UPDATE payments SET currency = 'EUR' WHERE request_id = $1", [euros.requestId]);
    expect((await unbooked(x)).items).toMatchObject([
      { kind: "event_payments", count: 1, amountMinor: 15_000 },
    ]);
    await nextYear(x, { method: "cash" });
    expect(await book(x)).toMatchObject({ booked: 1 });
    expect(await vouchers(x)).toHaveLength(1);
  });

  it("is not a claim whose payment was booked as income meanwhile", async () => {
    const x = await moneyClub(c, { year: LAST_YEAR });
    const cup = await event(x, "Cup");
    const invoice = await invoiced(x, "Avgift", 30_000);
    const claim = await claimPurchase(c, x, x.keeper.id, { amountMinor: 10_000 });
    await approve(c, x, claim, x.treasurer.id);
    await nextYear(x);
    // Paid after the year was made, before anyone pressed the button.
    await payRequest(c, x, x.parent.id, cup.requestId);
    await payInvoice(x, invoice.id, 10_000);
    await by(x.treasurer.id, "POST", `${x.url}/expense-claims/${claim}/paid`, {
      paidOn: today(),
      note: "Betalt",
    });
    const sources = (await vouchers(x)).map((v) => v.source);
    expect(sources.sort()).toEqual(["expense_claim_payment", "fee_invoice_payment", "payment"]);
    expect((await unbooked(x)).items).toEqual([]);
    expect(await book(x)).toMatchObject({ booked: 0 });
  });

  it("includes a correction made after the year of a claim still not booked", async () => {
    const x = await moneyClub(c, { year: LAST_YEAR });
    const invoice = await invoiced(x, "Avgift", 30_000);
    await nextYear(x);
    // Minutes after the year was made: the ordinary posting left it out for want of the claim.
    await sql(
      `UPDATE accounting_fiscal_years SET created_at = created_at
          - CASE starts_on WHEN $2::date THEN interval '90 seconds' ELSE interval '3 minutes' END
        WHERE club_id = $1`,
      [x.club.id, `${THIS_YEAR}-01-01`],
    );
    await sql(
      "UPDATE fee_invoices SET created_at = created_at - interval '2 minutes' WHERE id = $1",
      [invoice.id],
    );
    await sql(
      "UPDATE accounting_settings SET created_at = created_at - interval '3 minutes' WHERE club_id = $1",
      [x.club.id],
    );
    await credit(x, invoice.id, { reason: "Slutat" });
    expect((await unbooked(x)).items.map((i) => i.kind).sort()).toEqual([
      "fee_credit_notes",
      "fee_invoices",
    ]);
    expect(await book(x)).toMatchObject({ booked: 2, refused: [] });
    expect((await vouchers(x)).map((v) => v.source)).toEqual([
      "fee_invoice_run",
      "fee_credit_note",
    ]);
  });

  it("tells what could not be booked and why, and what must be booked by hand", async () => {
    const x = await moneyClub(c, { year: LAST_YEAR });
    const claim = await claimPurchase(c, x, x.keeper.id, { amountMinor: 10_000 });
    await approve(c, x, claim, x.treasurer.id);
    await by(x.treasurer.id, "POST", `${x.url}/expense-claims/${claim}/paid`, {
      paidOn: today(),
      note: "Betalt",
    });
    const old = await claimPurchase(c, x, x.keeper.id, { amountMinor: 5_000 });
    await approve(c, x, old, x.treasurer.id);
    await by(x.treasurer.id, "POST", `${x.url}/expense-claims/${old}/paid`, {
      paidOn: today(),
      note: "Betalt",
    });
    // Paid before it was kept whether from the bank or the till.
    await sql("UPDATE expense_claims SET paid_from = NULL WHERE id = $1", [old]);
    const cup = await event(x, "Cup");
    await payRequest(c, x, x.parent.id, cup.requestId);
    await nextYear(x);
    // The account that is owed the claimants is gone from the rules.
    const { rows } = await c.t.query<{ rules: string }>(
      "admin",
      `UPDATE accounting_settings SET posting_rules = posting_rules - 'member_payables'
        WHERE club_id = $1 RETURNING posting_rules::text AS rules`,
      [x.club.id],
    );
    expect(rows[0]!.rules).not.toContain("member_payables");
    const done = await book(x);
    expect(done.booked).toBe(2);
    expect(done.refused).toEqual(
      expect.arrayContaining([
        { kind: "expense_claims", code: "posting_role_unmapped", count: 2 },
        { kind: "expense_payouts", code: "unbooked_claim_first", count: 1 },
      ]),
    );
    expect((await unbooked(x)).items).toEqual(
      expect.arrayContaining([
        {
          kind: "expense_payouts",
          state: "by_hand",
          currency: "SEK",
          count: 1,
          amountMinor: 5_000,
        },
        { kind: "expense_payouts", state: "ready", currency: "SEK", count: 1, amountMinor: 10_000 },
        { kind: "expense_claims", state: "ready", currency: "SEK", count: 2, amountMinor: 15_000 },
      ]),
    );
  });

  it("keeps its own date, or takes the first open one when that is locked", async () => {
    const x = await moneyClub(c, { books: "cash", year: LAST_YEAR });
    const deskId = await desk(x);
    await entry(x, deskId, "deposit", "income.sales", 1_000, `${THIS_YEAR}-01-01`);
    await entry(x, deskId, "deposit", "income.sales", 2_000, `${THIS_YEAR + 1}-02-03`);
    const year = await nextYear(x, { method: "cash" });
    expect((await unbooked(x)).items.map((i) => [i.state, i.amountMinor]).sort()).toEqual([
      ["no_year", 2_000],
      ["ready", 1_000],
    ]);
    await sql("UPDATE accounting_fiscal_years SET locked_through = $2 WHERE id = $1", [
      year.id,
      `${THIS_YEAR}-01-05`,
    ]);
    expect(await book(x)).toMatchObject({ booked: 1, refused: [] });
    const dates = async () =>
      (
        await c.t.query<{ date: string }>(
          "admin",
          "SELECT date::text FROM accounting_vouchers WHERE club_id = $1 ORDER BY date",
          [x.club.id],
        )
      ).rows.map((r) => r.date);
    expect(await dates()).toEqual([`${THIS_YEAR}-01-06`]);
    // Dated ahead, it waits for the year after that.
    await nextYear(x, {
      startsOn: `${THIS_YEAR + 1}-01-01`,
      endsOn: `${THIS_YEAR + 1}-12-31`,
      method: "cash",
    });
    expect(await book(x)).toMatchObject({ booked: 1 });
    expect(await dates()).toEqual([`${THIS_YEAR}-01-06`, `${THIS_YEAR + 1}-02-03`]);
  });

  it("comes in portions, and once when two press at the same time", async () => {
    const x = await moneyClub(c, { books: "cash", year: LAST_YEAR });
    const deskId = await desk(x);
    const one = await entry(x, deskId, "deposit", "income.sales", 1_000);
    await sql(
      `INSERT INTO cash_desk_entries (club_id, desk_id, number, entry_date, kind, amount_minor,
         currency, category_id, text, receipt_status)
       SELECT club_id, desk_id, 100 + g, entry_date, kind, 1000 + g, currency, category_id, text,
         receipt_status
       FROM cash_desk_entries, generate_series(1, 129) g WHERE id = $1`,
      [one.id],
    );
    await nextYear(x, { method: "cash" });
    const [a, b] = await Promise.all([book(x), book(x)]);
    expect([a.booked, b.booked].sort((m, n) => m - n)).toEqual([30, 100]);
    expect([a.next, b.next].filter((n) => n === null)).toHaveLength(1);
    expect(await book(x, (a.next ?? b.next)!)).toEqual({ booked: 0, refused: [], next: null });
    expect(await vouchers(x)).toHaveLength(130);
  });
});

describe("the next year", () => {
  it("is offered to the club's readers, and never another club's", async () => {
    const x = await moneyClub(c, { books: "cash", year: LAST_YEAR });
    const url = `${x.url}/accounting/unbooked`;
    const other = await buildClub(c.s);
    expect((await c.api(other.manager.id, "GET", url)).statusCode).toBe(404);
    expect((await c.api(other.manager.id, "POST", `${url}/book`, { body: {} })).statusCode).toBe(
      404,
    );
    expect((await c.api(x.parent.id, "GET", url)).statusCode).toBeGreaterThanOrEqual(403);
    expect((await c.api(x.keeper.id, "POST", `${url}/book`, { body: {} })).statusCode).toBe(403);
    const { nextYear: proposal } = await unbooked(x);
    const { stage, lastEndsOn, ...values } = proposal!;
    expect([stage, lastEndsOn]).toEqual(["ended", `${LAST_YEAR}-12-31`]);
    await by(x.treasurer.id, "POST", `${x.url}/accounting/fiscal-years`, values);
    const after = await unbooked(x);
    expect(after.items).toEqual([]);
  });
});
