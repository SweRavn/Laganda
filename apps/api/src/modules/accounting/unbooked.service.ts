// SPDX-License-Identifier: AGPL-3.0-only
// What was not booked because no fiscal year covered its date, and booking it
// once the year exists (issue 69, ADR 0063 "As built: the next fiscal year").
// The modules tell what they have (unbooked.ts); which of it was missed is
// worked out here, never stored.
import {
  audit,
  type Database,
  databaseError,
  savepoint,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import type { Logger } from "@laganda/server-kit";
import {
  addDays,
  type BookedAfterwards,
  type BookUnbookedInput,
  BookUnbookedSchema,
  localDate,
  nextFiscalYear,
  type Unbooked,
  type UnbookedKind,
  yearEndStage,
} from "@laganda/shared";

import { type DomainError, isDomainError } from "../../platform/domain/domain-error.ts";
import { parseInput } from "../../platform/domain/run.ts";
import type { UnbookedWindow } from "../../platform/domain/unbooked-rows.ts";
import type { AccountingService } from "./accounting.service.ts";
import * as repo from "./unbooked.repository.ts";

/** Postings made in one request, in one transaction; the caller asks for the rest. */
export const UNBOOKED_PORTION = 100;

export class UnbookedService {
  private readonly db: Database;
  private readonly accounting: AccountingService;
  private readonly logger: Pick<Logger, "warn"> | null;
  private readonly now: () => Date;

  constructor(
    db: Database,
    accounting: AccountingService,
    logger: Pick<Logger, "warn"> | null = null,
    now: () => Date = () => new Date(),
  ) {
    this.db = db;
    this.accounting = accounting;
    this.logger = logger;
    this.now = now;
  }

  /** The year to create next, when it is time, and what is not booked. */
  unbooked(context: TenantContext): Promise<Unbooked> {
    return this.db.withTenant(context, async (tx) => {
      const books = await repo.bookFacts(tx);
      const last = books?.years.at(-1);
      if (!books || !last) return { nextYear: null, items: [] };
      const stage = yearEndStage(last.endsOn, localDate(this.now(), books.timeZone));
      const query = this.query(books);
      return {
        nextYear: stage ? { ...nextFiscalYear(last), stage, lastEndsOn: last.endsOn } : null,
        items: query ? await repo.totals(tx, query) : [],
      };
    });
  }

  /**
   * Books a portion of what was missed, each under a savepoint of its own:
   * one that cannot be booked is told with its reason and stays for later.
   * The settings' lock lets one at a time do it for a club.
   */
  book(context: TenantContext, input: BookUnbookedInput): Promise<BookedAfterwards> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(BookUnbookedSchema, input);
      await this.accounting.lockSettingsInTx(tx);
      const books = await repo.bookFacts(tx);
      const query = books && this.query(books);
      if (!query) return { booked: 0, refused: [], next: null };
      const found = await repo.ready(tx, {
        ...query,
        after: data.after ?? null,
        limit: UNBOOKED_PORTION + 1,
      });
      const portion = found.slice(0, UNBOOKED_PORTION);
      // After the settings, which are locked first everywhere: whoever holds an
      // invoice or a desk and waits for the voucher series is never waited for.
      await repo.shortWaits(tx);
      let booked = 0;
      const refused = new Map<string, { kind: UnbookedKind; code: string; count: number }>();
      for (const entry of portion) {
        const code = await this.bookOne(tx, entry);
        if (code === "booked") booked += entry.count;
        else if (code !== null) {
          const key = `${entry.kind}|${code}`;
          const before = refused.get(key)?.count ?? 0;
          refused.set(key, { kind: entry.kind, code, count: before + entry.count });
        }
      }
      if (booked > 0) {
        await audit.record(tx, {
          action: "accounting.unbooked.booked",
          resourceType: "club",
          resourceId: context.clubId,
          changedFields: ["vouchers"],
        });
      }
      return {
        booked,
        refused: [...refused.values()],
        next: found.length > UNBOOKED_PORTION ? portion.at(-1)!.place : null,
      };
    });
  }

  /** "booked", why not (an error code), or null when there was nothing to do. */
  private async bookOne(
    tx: Tx,
    entry: repo.UnbookedEntry,
  ): Promise<"booked" | DomainError["code"] | null> {
    const source = this.accounting.unbookedSourceOf(entry.source);
    if (!source) return null;
    try {
      const voucherId = await savepoint(tx, () =>
        source.book(tx, {
          source: entry.source,
          itemId: entry.itemId,
          missedClaims: entry.missedClaims,
        }),
      );
      return voucherId ? "booked" : null;
    } catch (error) {
      if (isDomainError(error)) return error.code;
      // Busy (55P03), or a constraint (class 23): this one stays, the rest goes on.
      const state = databaseError(error)?.code ?? "";
      if (state !== "55P03" && !state.startsWith("23")) throw error;
      this.logger?.warn(
        { source: entry.source, sourceId: entry.itemId, state },
        "not booked afterwards",
      );
      return state === "55P03" ? "unbooked_busy" : "unbooked_failed";
    }
  }

  /**
   * The dates that had no year: after the last one, and in each open year that
   * was made after the one before it. A year made before it began can only
   * have missed what was dated ahead. A closed year is the club's word that
   * it is complete.
   */
  private query(books: NonNullable<Awaited<ReturnType<typeof repo.bookFacts>>>) {
    const { years, timeZone, since } = books;
    const today = localDate(this.now(), timeZone);
    const gaps: repo.Gap[] = [];
    const reached: { from: string; to: string }[] = [];
    years.forEach((year, i) => {
      const before = years[i - 1];
      if (!before || !year.open || before.createdAt >= year.createdAt) return;
      const until = new Date(year.createdAt.getTime() + repo.MARGIN_MS);
      gaps.push({
        from: year.startsOn,
        farTo: year.endsOn,
        until,
        currency: year.currency,
        method: year.method,
      });
      const to = localDate(until, timeZone);
      if (to >= year.startsOn) reached.push({ from: year.startsOn, to });
    });
    const last = years.at(-1);
    if (last) {
      const from = addDays(last.endsOn, 1);
      gaps.push({
        from,
        farTo: "infinity",
        until: null,
        currency: last.currency,
        method: last.method,
      });
      if (today >= from) reached.push({ from, to: today });
    }
    const first = gaps[0];
    if (!first) return null;
    const window: UnbookedWindow = {
      timeZone,
      // Years are in order, so the first begins first and the last reaches furthest.
      days: reached[0] ? { from: reached[0].from, to: reached.at(-1)!.to } : null,
      aheadFrom: first.from,
      accrual: gaps.some((g) => g.method === "accrual"),
    };
    const rows = this.accounting.unbookedRows(window);
    return rows.length > 0 ? { rows, gaps, since } : null;
  }
}
