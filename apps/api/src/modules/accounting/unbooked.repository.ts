// SPDX-License-Identifier: AGPL-3.0-only
// Which of the other modules' money was not booked for want of a fiscal year
// (issue 69): the modules' own rows (unbooked.ts) held against the years'
// dates, when each year was made, and the vouchers there are.
import { type SQL, sql, type Tx } from "@laganda/db";
import type { AccountingMethod, UnbookedKind, UnbookedState } from "@laganda/shared";

export interface YearFacts {
  startsOn: string;
  endsOn: string;
  currency: string;
  method: AccountingMethod;
  open: boolean;
  createdAt: Date;
}

/** When the club began to keep its books here, and its years, oldest first. */
export async function bookFacts(
  tx: Tx,
): Promise<{ since: Date; timeZone: string; years: YearFacts[] } | null> {
  const { rows } = await tx.execute<{
    since: Date | string;
    time_zone: string;
    starts_on: string | null;
    ends_on: string;
    currency: string;
    method: AccountingMethod;
    open: boolean;
    created_at: Date | string;
  }>(sql`
    SELECT s.created_at AS since, c.time_zone, y.starts_on::text, y.ends_on::text, y.currency,
      y.method, y.status = 'open' AS open, y.created_at
    FROM public.accounting_settings s
    JOIN public.clubs c ON c.id = s.club_id
    LEFT JOIN public.accounting_fiscal_years y ON y.club_id = s.club_id
    WHERE s.club_id = app.current_club_id() ORDER BY y.starts_on`);
  const first = rows[0];
  if (!first) return null;
  return {
    since: new Date(first.since),
    timeZone: first.time_zone,
    years: rows.flatMap((r) =>
      r.starts_on === null
        ? []
        : [
            {
              startsOn: r.starts_on,
              endsOn: r.ends_on,
              currency: r.currency,
              method: r.method,
              open: r.open,
              createdAt: new Date(r.created_at),
            },
          ],
    ),
  };
}

/**
 * Two transactions at once: what was recorded while the year (or the claim's
 * voucher) was being made did not see it, though its time is a moment later.
 */
export const MARGIN_MS = 60_000;

/** Dates that had no year when something was recorded, up to `until`. */
export interface Gap {
  from: string;
  /** The last day the gap can have reached; "infinity" while no year follows. */
  farTo: string;
  /** The year was made then; null: no year follows yet. */
  until: Date | null;
  currency: string;
  method: AccountingMethod;
}

/**
 * What was missed, one row per thing recorded:
 * - recorded after the club began its books and before the year that covers
 *   its date was made, in the books' currency, not zero, and with no voucher;
 * - a claim (an invoice, an approved expense) only with the accrual method;
 * - what corrects or reverses another posting only when that one is booked,
 *   or was missed too: also when it was recorded after the year was made,
 *   since the ordinary posting left it out for want of the first.
 */
const missed = (rows: readonly SQL[], gaps: readonly Gap[], since: Date): SQL => sql`
  WITH gaps (from_day, far_to, until, currency, method) AS (VALUES ${sql.join(
    gaps.map(
      (g) => sql`(${g.from}::date, ${g.farTo}::date,
        ${g.until?.toISOString() ?? "infinity"}::timestamptz, ${g.currency}::text, ${g.method}::text)`,
    ),
    sql`, `,
  )}),
  found AS MATERIALIZED (${sql.join(
    rows.map((r) => sql`(${r})`),
    sql` UNION ALL `,
  )}),
  unbooked AS MATERIALIZED (
    SELECT f.*, g.from_day IS NOT NULL AS due
    FROM found f
    LEFT JOIN gaps g ON f.day BETWEEN g.from_day AND g.far_to AND f.at < g.until
      AND f.currency = g.currency AND (NOT f.claim OR g.method = 'accrual')
    WHERE f.amount_minor <> 0 AND f.at_latest >= ${since.toISOString()}::timestamptz
      AND NOT EXISTS (SELECT 1 FROM public.accounting_vouchers v
        WHERE v.club_id = app.current_club_id() AND v.source = f.source
          AND v.source_id = f.source_id)
  ),
  missed AS (
    SELECT u.kind, u.source, u.item_id, u.at, u.day, u.amount_minor, u.currency, u.by_hand,
      p.id AS missed_claim, greatest(u.day, p.day) AS after_day,
      CASE WHEN u.claim THEN 0 WHEN u.needs_parent THEN 2 ELSE 1 END AS place,
      EXISTS (SELECT 1 FROM public.accounting_fiscal_years y
        WHERE y.club_id = app.current_club_id() AND u.day BETWEEN y.starts_on AND y.ends_on
      ) AS covered
    FROM unbooked u
    LEFT JOIN unbooked p ON p.id = u.parent_id AND p.due AND NOT p.needs_parent
    WHERE CASE WHEN NOT u.needs_parent THEN u.due
      ELSE p.id IS NOT NULL OR (u.parent_voucher_id IS NOT NULL AND (u.due OR u.at < (
        SELECT v.created_at + ${`${MARGIN_MS} ms`}::interval FROM public.accounting_vouchers v
        WHERE v.club_id = app.current_club_id() AND v.id = u.parent_voucher_id)))
      END
  )`;

export interface UnbookedTotal {
  kind: UnbookedKind;
  state: UnbookedState;
  currency: string;
  count: number;
  amountMinor: number;
}

export async function totals(
  tx: Tx,
  q: { rows: readonly SQL[]; gaps: readonly Gap[]; since: Date },
): Promise<UnbookedTotal[]> {
  const { rows } = await tx.execute<{
    kind: UnbookedKind;
    state: UnbookedState;
    currency: string;
    count: number;
    amount: string;
  }>(sql`
    ${missed(q.rows, q.gaps, q.since)}
    SELECT kind, currency, count(*)::int AS count, sum(amount_minor)::text AS amount,
      CASE WHEN by_hand THEN 'by_hand' WHEN covered THEN 'ready' ELSE 'no_year' END AS state
    FROM missed GROUP BY kind, state, currency`);
  return rows.map((r) => ({
    kind: r.kind,
    state: r.state,
    currency: r.currency,
    count: r.count,
    amountMinor: Number(r.amount),
  }));
}

export interface UnbookedEntry {
  /** Its place in the order of booking. */
  place: string;
  kind: UnbookedKind;
  source: string;
  itemId: string;
  missedClaims: string[];
  /** How many of the kind it books (the invoices of a run). */
  count: number;
}

/**
 * What can be booked now, in the order it is booked and so numbered: by date,
 * a claim before what is paid on it, and a correction after what it corrects.
 */
export async function ready(
  tx: Tx,
  q: {
    rows: readonly SQL[];
    gaps: readonly Gap[];
    since: Date;
    after: string | null;
    limit: number;
  },
): Promise<UnbookedEntry[]> {
  const { rows } = await tx.execute<{
    place: string;
    kind: UnbookedKind;
    source: string;
    item_id: string;
    missed_claims: string[];
    count: number;
  }>(sql`
    ${missed(q.rows, q.gaps, q.since)},
    items AS (
      SELECT kind, source, item_id, 
        array_remove(array_agg(DISTINCT missed_claim), NULL)::text[] AS missed_claims, count(*)::int AS count,
        to_char(max(after_day), 'YYYYMMDD') || min(place)
          || to_char(min(at) AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS') || item_id || source AS place
      FROM missed GROUP BY kind, source, item_id
      HAVING bool_and(covered) AND NOT bool_or(by_hand)
    )
    SELECT * FROM items
    WHERE ${q.after}::text IS NULL OR place COLLATE "C" > ${q.after}::text COLLATE "C"
    ORDER BY place COLLATE "C" LIMIT ${q.limit}`);
  return rows.map((r) => ({
    place: r.place,
    kind: r.kind,
    source: r.source,
    itemId: r.item_id,
    missedClaims: r.missed_claims,
    count: r.count,
  }));
}

/** From here a lock is waited for only a moment: what is busy is left for the next time. */
export const shortWaits = async (tx: Tx): Promise<void> => {
  await tx.execute(sql`SET LOCAL lock_timeout = '500ms'`);
};
