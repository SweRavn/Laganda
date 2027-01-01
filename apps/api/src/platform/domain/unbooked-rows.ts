// SPDX-License-Identifier: AGPL-3.0-only
// The rows a module tells the accounting module it could not book because no
// fiscal year covered the date (issue 69, modules/accounting/unbooked.ts).
// Here, not there: the duties module says so too, and accounting reaches it
// through the meetings and the activities.
import { type SQL, sql } from "@laganda/db";
import type { UnbookedKind } from "@laganda/shared";

/** The dates asked about; the accounting module sorts out the rest. */
export interface UnbookedWindow {
  timeZone: string;
  /**
   * The first and last day that had no year when they came; null: none, and
   * only what is dated ahead (a desk's entry, a payment registered) counts.
   */
  days: { from: string; to: string } | null;
  /** The first day from which something dated ahead can have been missed; never after `days`. */
  aheadFrom: string;
  /** Whether claims are booked before they are paid. */
  accrual: boolean;
}

export interface UnbookedRow {
  kind: UnbookedKind;
  /** The voucher's source and source ID: with such a voucher the row is booked. */
  source: string | SQL;
  sourceId: SQL;
  /** What a row that depends on this one names as its `parentId`. */
  id: SQL;
  /** What `book` is called with; rows with the same one are booked together. */
  itemId?: SQL;
  /** When it was recorded. */
  at: SQL;
  /** Where only the day is kept: the last moment it can have been (`at` is the first). */
  atLatest?: SQL;
  /** The day it is booked on. */
  day: SQL;
  amountMinor: SQL;
  currency: SQL;
  /** Booked with the accrual method only. */
  claim?: boolean;
  /** The claim or posting this one settles, corrects or reverses, and its voucher. */
  parentId?: SQL;
  parentVoucherId?: SQL;
  /** Only booked when its parent is. */
  needsParent?: boolean;
  /** True: what is needed to book it was never kept. */
  byHand?: SQL;
}

/** The columns every module selects, in the order the accounting module reads them. */
export const unbookedColumns = (r: UnbookedRow): SQL => sql`
  ${r.kind}::text AS kind, ${r.source}::text AS source, ${r.sourceId} AS source_id, ${r.id} AS id,
  ${r.itemId ?? r.id} AS item_id, ${r.at} AS at, ${r.atLatest ?? r.at} AS at_latest, ${r.day} AS day,
  (${r.amountMinor})::bigint AS amount_minor, ${r.currency} AS currency,
  ${r.claim ?? false}::boolean AS claim, ${r.parentId ?? sql`NULL`}::uuid AS parent_id,
  ${r.parentVoucherId ?? sql`NULL`}::uuid AS parent_voucher_id,
  ${r.needsParent ?? false}::boolean AS needs_parent, ${r.byHand ?? sql`false`} AS by_hand`;

/** The day an instant is on in the club. */
export const dayIn = (instant: SQL, timeZone: string): SQL =>
  sql`(${instant} AT TIME ZONE ${timeZone})::date`;
/** Within the days: of an instant, of a date, and of a date that may be ahead. */
export const instantIn = (
  column: SQL,
  days: { from: string; to: string },
  timeZone: string,
): SQL => sql`(${column} >= (${days.from}::date::timestamp AT TIME ZONE ${timeZone})
  AND ${column} < ((${days.to}::date + 1)::timestamp AT TIME ZONE ${timeZone}))`;
/**
 * What corrects or reverses another posting is asked for from the first day
 * and on: it may have been left out also after the year was made, as long as
 * the first was not booked.
 */
export const instantFrom = (column: SQL, days: { from: string }, timeZone: string): SQL =>
  sql`${column} >= (${days.from}::date::timestamp AT TIME ZONE ${timeZone})`;
/** A date that may be ahead of the day it was recorded. */
export const dayFrom = (column: SQL, w: UnbookedWindow): SQL =>
  sql`${column} >= ${w.aheadFrom}::date`;
export const dayWithin = (column: SQL, days: { from: string; to: string }): SQL =>
  sql`${column} BETWEEN ${days.from}::date AND ${days.to}::date`;
