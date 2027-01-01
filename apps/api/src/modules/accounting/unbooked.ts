// SPDX-License-Identifier: AGPL-3.0-only
// What a module that posts to the books tells about money it could not book
// because no fiscal year covered the date (issue 69, ADR 0063 "As built: the
// next fiscal year"). Nothing is stored about it: each module answers from
// its own tables, and the accounting module decides what was missed.
import type { SQL, Tx } from "@laganda/db";

import type { UnbookedWindow } from "../../platform/domain/unbooked-rows.ts";

/** One posting to make; its module looks everything up again, locked. */
export interface UnbookedItem {
  source: string;
  itemId: string;
  /**
   * The claims it settles that were missed too and had no voucher when this
   * was read: the module refuses (`unbooked_claim_first`) while one still
   * has none, since what is paid on a claim is booked in another way when
   * the claim never was.
   */
  missedClaims: readonly string[];
}

export interface UnbookedSource {
  /** The vouchers' sources this module books. */
  sources: readonly string[];
  /** SELECTs of `unbookedColumns` over the module's own tables. */
  rows(window: UnbookedWindow): SQL[];
  /**
   * Posts through the same code as the ordinary posting, on the money's own
   * date, and links the voucher. Throws a DomainError when it cannot; null
   * when there is nothing to book any more.
   */
  book(tx: Tx, item: UnbookedItem): Promise<string | null>;
}
