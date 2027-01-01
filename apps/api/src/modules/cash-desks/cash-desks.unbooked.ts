// SPDX-License-Identifier: AGPL-3.0-only
// The desks' money that no fiscal year covered when it was recorded (issue
// 69). Entries and transfers may be dated ahead; costs charged for a claim
// are booked with the claim, and an entry without a category never was.
import { type SQL, sql, type Tx } from "@laganda/db";

import {
  dayFrom,
  unbookedColumns,
  type UnbookedWindow,
} from "../../platform/domain/unbooked-rows.ts";
import { entry, type EntryRow } from "./cash-desks.repository.ts";

const entryRow = (o: {
  kind: "cash_desks" | "duty_buyouts";
  source: SQL;
  sourceId: SQL;
  itemId?: SQL;
  needsParent: boolean;
  byHand?: SQL;
}): SQL =>
  unbookedColumns({
    kind: o.kind,
    source: o.source,
    sourceId: o.sourceId,
    id: sql`e.id`,
    ...(o.itemId ? { itemId: o.itemId } : {}),
    at: sql`e.created_at`,
    day: sql`e.entry_date`,
    amountMinor: sql`abs(e.amount_minor)`,
    currency: sql`e.currency`,
    ...(o.needsParent
      ? { parentId: sql`o.id`, parentVoucherId: sql`o.voucher_id`, needsParent: true }
      : {}),
    ...(o.byHand ? { byHand: o.byHand } : {}),
  });

/** As the partial index has it. */
const unbookedEntries = (w: UnbookedWindow): SQL => sql`
  e.club_id = app.current_club_id() AND e.voucher_id IS NULL AND e.transfer_id IS NULL
  AND e.claim_id IS NULL AND e.kind <> 'opening' AND ${dayFrom(sql`e.entry_date`, w)}`;

export function rows(w: UnbookedWindow): SQL[] {
  return [
    sql`SELECT ${entryRow({
      kind: "cash_desks",
      source: sql`CASE WHEN e.payment_id IS NULL THEN 'cash_desk_entry'
        ELSE 'cash_desk_contribution' END`,
      sourceId: sql`e.id`,
      needsParent: false,
    })}
      FROM public.cash_desk_entries e
      WHERE ${unbookedEntries(w)} AND e.buyout_id IS NULL AND e.reverses_entry_id IS NULL
        AND (e.category_id IS NOT NULL OR e.payment_id IS NOT NULL)`,
    sql`SELECT ${entryRow({
      kind: "cash_desks",
      source: sql`CASE WHEN e.refund_id IS NULL THEN 'cash_desk_reversal'
        ELSE 'cash_desk_contribution_refund' END`,
      sourceId: sql`e.id`,
      needsParent: true,
    })}
      FROM public.cash_desk_entries e
      JOIN public.cash_desk_entries o ON o.id = e.reverses_entry_id
      WHERE ${unbookedEntries(w)} AND e.buyout_id IS NULL
        AND (e.category_id IS NOT NULL OR e.payment_id IS NOT NULL)`,
    sql`SELECT ${unbookedColumns({
      kind: "cash_desks",
      source: "cash_desk_transfer",
      sourceId: sql`t.id`,
      id: sql`t.id`,
      at: sql`t.created_at`,
      day: sql`t.transfer_date`,
      amountMinor: sql`t.amount_minor`,
      currency: sql`t.currency`,
    })}
      FROM public.cash_desk_transfers t
      WHERE t.club_id = app.current_club_id() AND t.voucher_id IS NULL
        AND ${dayFrom(sql`t.transfer_date`, w)}`,
  ];
}

/** Bought-out duties deposited in a desk, and what was paid back of them. */
export function buyoutRows(w: UnbookedWindow, received: (buyoutId: SQL) => SQL): SQL[] {
  return [
    sql`SELECT ${entryRow({
      kind: "duty_buyouts",
      source: sql`'duty_buyout'`,
      sourceId: sql`e.buyout_id`,
      itemId: sql`e.buyout_id`,
      needsParent: false,
      byHand: sql`${received(sql`e.buyout_id`)} IS NULL`,
    })}
      FROM public.cash_desk_entries e
      WHERE ${unbookedEntries(w)} AND e.buyout_id IS NOT NULL AND e.reverses_entry_id IS NULL`,
    sql`SELECT ${entryRow({
      kind: "duty_buyouts",
      source: sql`'duty_buyout_refund'`,
      sourceId: sql`e.refund_id`,
      itemId: sql`e.refund_id`,
      needsParent: true,
    })}
      FROM public.cash_desk_entries e
      JOIN public.cash_desk_entries o ON o.id = e.reverses_entry_id
      WHERE ${unbookedEntries(w)} AND e.buyout_id IS NOT NULL AND e.refund_id IS NOT NULL`,
  ];
}

export async function entryOfRefund(tx: Tx, refundId: string): Promise<EntryRow | null> {
  const { rows: found } = await tx.execute<{ id: string }>(sql`
    SELECT id FROM public.cash_desk_entries
    WHERE club_id = app.current_club_id() AND refund_id = ${refundId}::uuid`);
  return found[0] ? entry(tx, found[0].id) : null;
}
