// SPDX-License-Identifier: AGPL-3.0-only
// The account of what running the installation costs (D.1, ADR 0099), as the
// API (after each change) and the worker (every night) both read and count
// it. Amounts and months only: no club and no person.

import {
  costAccount,
  type CostEntryRow,
  costMonth,
  type CostSettings,
  type CostStanding,
  nextCostWarning,
} from "@laganda/shared";
import { sql } from "drizzle-orm";

import type { Database, Tx } from "./database.ts";
import { outbox } from "./outbox.ts";

interface CostRows {
  settings: CostSettings;
  entries: CostEntryRow[];
  /** What clubs paid per month, in the account's currency. */
  income: Map<string, number>;
  /** Clubs have also paid in these. */
  otherCurrencies: string[];
}

const month = (column: string) => sql.raw(`to_char(${column}, 'YYYY-MM')`);

/**
 * Everything the account is counted from, in one statement: a row per cost
 * and confirmed month, and one per month that clubs paid in.
 */
async function read(tx: Tx): Promise<CostRows> {
  const { rows } = await tx.execute<{
    settings: CostSettings;
    entries: CostEntryRow[] | null;
    income: { month: string; currency: string; amountMinor: number }[] | null;
  }>(sql`
    SELECT
      (SELECT jsonb_build_object('warnFirstMonths', warn_first_months,
          'warnSecondMonths', warn_second_months, 'limitMonths', limit_months, 'currency', currency)
        FROM ops.cost_settings) AS settings,
      (SELECT jsonb_agg(jsonb_build_object('id', id, 'month', ${month("month")}, 'flow', flow,
          'kind', kind, 'amountMinor', amount_minor, 'state', state, 'given', given, 'note', note,
          'repeatMinor', repeat_minor, 'repeatsFrom', repeats_from,
          'repeatsUntil', ${month("repeats_until")}) ORDER BY month, id)
        FROM ops.cost_entries) AS entries,
      (SELECT jsonb_agg(jsonb_build_object('month', ${month("month")}, 'currency', currency,
          'amountMinor', amount_minor)) FROM ops.cost_income) AS income`);
  const { settings, entries, income } = rows[0]!;
  const own = (income ?? []).filter((i) => i.currency === settings.currency);
  return {
    settings,
    entries: entries ?? [],
    income: new Map(own.map((i) => [i.month, i.amountMinor])),
    otherCurrencies: [
      ...new Set((income ?? []).map((i) => i.currency).filter((c) => c !== settings.currency)),
    ].sort(),
  };
}

/** Keeps the margin for the console's first page; says which warnings are sent. */
async function keep(tx: Tx, standing: CostStanding): Promise<{ first: boolean; second: boolean }> {
  const { rows } = await tx.execute<{ first: boolean; second: boolean }>(sql`
    UPDATE ops.cost_status SET margin_tenths = ${standing.marginTenths},
      limit_month = ${standing.limitMonth ? `${standing.limitMonth}-01` : null}::date
    RETURNING first_warned_at IS NOT NULL AS first, second_warned_at IS NOT NULL AS second`);
  return rows[0]!;
}

/**
 * First in every change, so that two at the same time are counted one after
 * the other. Not a lock on the status row: that asks its policies twice who this is.
 */
async function lock(tx: Tx): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('open_costs', 0))`);
}

/** Counts again after a change. In the change's transaction. */
async function recount(tx: Tx, now: Date): Promise<void> {
  const { settings, entries, income } = await read(tx);
  await keep(tx, costAccount(entries, income, costMonth(now), settings.limitMonths).standing);
}

/**
 * What clubs have paid, per month and without VAT, from the latest month that
 * is stored: a month that is over does not change, as a payment or a credit
 * note belongs to the month it was written in. A credit note counts only for
 * what had been paid and is to be given back.
 */
async function refreshIncome(tx: Tx): Promise<void> {
  const { rows } = await tx.execute<{ since: string | null }>(sql`
    SELECT set_config('app.lookup', 'open_costs', true),
      (SELECT max(month)::text FROM ops.cost_income) AS since`);
  const since = rows[0]?.since ?? "-infinity";
  const from = sql`(${since}::timestamp AT TIME ZONE 'UTC')`;
  await tx.execute(sql`DELETE FROM ops.cost_income WHERE month >= ${since}::date`);
  await tx.execute(sql`
    INSERT INTO ops.cost_income (month, currency, amount_minor)
    SELECT date_trunc('month', at AT TIME ZONE 'UTC')::date, currency, sum(amount)
    FROM (
      SELECT p.recorded_at AS at, p.currency,
        round(p.amount_minor::numeric * i.subtotal_minor / i.total_minor) AS amount
      FROM billing.payments p JOIN billing.invoices i ON i.id = p.invoice_id
      WHERE p.status = 'succeeded' AND p.recorded_at >= ${from} AND i.total_minor > 0
      UNION ALL
      SELECT c.issued_at, c.currency,
        round((greatest(0, paid.sum + credited.sum + c.total_minor - i.total_minor)
          - greatest(0, paid.sum + credited.sum - i.total_minor))
          * i.subtotal_minor / i.total_minor)
      FROM billing.invoices c JOIN billing.invoices i ON i.id = c.credited_invoice_id
      CROSS JOIN LATERAL (
        SELECT coalesce(sum(p.amount_minor), 0) AS sum FROM billing.payments p
        WHERE p.invoice_id = i.id AND p.status = 'succeeded') paid
      -- What is credited up to and with this note; its own total is below zero.
      CROSS JOIN LATERAL (
        SELECT -sum(n.total_minor) AS sum FROM billing.invoices n
        WHERE n.credited_invoice_id = i.id AND n.status <> 'void'
          AND (n.issued_at, n.id) <= (c.issued_at, c.id)) credited
      WHERE c.kind = 'credit_note' AND c.status <> 'void' AND c.issued_at >= ${from}
        AND i.total_minor > 0
    ) AS money
    GROUP BY 1, 2 HAVING sum(amount) <> 0`);
  await tx.execute(sql`SELECT set_config('app.lookup', '', true)`);
}

/**
 * Every night: what clubs have paid, the margin, and the warning to the
 * operators when it has come down to a level. Each is sent once, and again
 * only when the margin has been above the level in between.
 */
function nightly(db: Database, now = new Date()): Promise<void> {
  return db.withSystem("ops:console_numbers", {}, async (tx) => {
    await lock(tx);
    await refreshIncome(tx);
    const { settings, entries, income } = await read(tx);
    const { standing } = costAccount(entries, income, costMonth(now), settings.limitMonths);
    const sent = await keep(tx, standing);
    const next = nextCostWarning(standing.marginTenths, settings, sent);
    if (next.first === sent.first && next.second === sent.second) return;
    await tx.execute(sql`
      UPDATE ops.cost_status SET
        first_warned_at = CASE WHEN ${next.first}::boolean THEN coalesce(first_warned_at, now()) END,
        second_warned_at = CASE WHEN ${next.second}::boolean THEN coalesce(second_warned_at, now()) END`);
    if (next.send) await outbox.publish(tx, "ops.costs.low", { warning: next.send });
  });
}

export const openCosts = { read, lock, recount, nightly };
