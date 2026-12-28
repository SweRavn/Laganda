// SPDX-License-Identifier: AGPL-3.0-only
// The years of "Where the money goes" (D.2, ADR 0083): finished ones that
// never overlap, so that no month can be worked out by comparing two of
// them, and that no longer change, so that nobody sees a single payment as
// the difference between yesterday's figures and today's. With books: the
// fiscal years that are closed. Without: calendar years, a month after they
// ended.

import { budgetMonths, MONEY_FLOW_WAIT_MONTHS, MONEY_FLOW_YEARS } from "@laganda/shared";

import { monthAfter, type Period, periodYears, wholeMonthsOf } from "../budgets/index.ts";

export interface MoneyYear extends Period {
  name: string;
  inBooks: boolean;
  currency: string;
}

const overlap = (a: Period, b: Period) => a.startsOn <= b.endsOn && b.startsOn <= a.endsOn;

/** The latest first. */
export function moneyYears(p: {
  fiscalYears: readonly (Period & { status: string; currency: string })[];
  /** The club's first day here. */
  since: string;
  today: string;
  currency: string;
}): MoneyYear[] {
  const books = p.fiscalYears.map((y) => ({ ...y, ...wholeMonthsOf(y) }));
  const years: MoneyYear[] = books
    .filter((y) => y.status !== "open" && y.endsOn < p.today)
    .map((y) => ({
      startsOn: y.startsOn,
      endsOn: y.endsOn,
      name: periodYears(y),
      inBooks: true,
      currency: y.currency,
    }));
  const first = Number(p.since.slice(0, 4));
  for (
    let y = Number(p.today.slice(0, 4)) - 1, n = 0;
    y >= first && n < MONEY_FLOW_YEARS;
    y--, n++
  ) {
    const year = { startsOn: `${y}-01-01`, endsOn: `${y}-12-31` };
    if (monthAfter(year.endsOn, 1 + MONEY_FLOW_WAIT_MONTHS) > p.today) continue;
    if (books.some((b) => overlap(b, year))) continue;
    years.push({ ...year, name: periodYears(year), inBooks: false, currency: p.currency });
  }
  years.sort((a, b) => b.startsOn.localeCompare(a.startsOn));
  // Years that share a month (a fiscal year that began within one): the later.
  return years
    .filter((y, i) => !years.slice(0, i).some((later) => overlap(later, y)))
    .slice(0, MONEY_FLOW_YEARS);
}

export const monthsOfYear = (y: Period): string[] => budgetMonths(y.startsOn, y.endsOn);
