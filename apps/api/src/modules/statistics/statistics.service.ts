// SPDX-License-Identifier: AGPL-3.0-only
// Statistics for operators with `maintenance` (P3.48, ADR 0109). The worker
// and the host write the figures; this reads them, gives no number of people,
// clubs, requests or uses under five, and hands over what the API itself has
// counted: requests per platform and (part B) use, from memory, about once a
// minute.
import type { ActorContext, Database, Tx } from "@laganda/db";
import {
  type CountUseInput,
  inFives,
  masked,
  type OpsStatistics,
  STATISTICS_PLATFORMS,
  type StatisticsCount,
  type StatisticsDay,
  type StatisticsPeriod,
  type StatisticsUse,
  type UseCount,
} from "@laganda/shared";

import {
  type RequestCount,
  returnRequestCounts,
  takeRequestCounts,
} from "../../platform/http/request-counts.ts";
import * as repo from "./statistics.repository.ts";
import { countUse, returnUse, takeUse } from "./use-counts.ts";
import { USE_TOPICS } from "./use-names.ts";

const FLUSH_MS = 60_000;
/** Controls pressed again and again that the page is given. */
const MOST_PRESSED = 20;
const DAYS: Record<StatisticsPeriod, number> = { day: 14, fortnight: 14, quarter: 90, years: 1096 };

const iso = (value: string) => new Date(value).toISOString();
const count = (value: number | null | undefined): StatisticsCount =>
  value === null || value === undefined ? null : masked(Number(value));

/**
 * Per cent by platform of the numbers that are given: a day under five counts
 * as none, so a share says nothing that the days do not.
 */
export function shares(days: readonly StatisticsDay[]): OpsStatistics["shares"] {
  const sums = { web: 0, ios: 0, android: 0, other: 0 };
  for (const day of days) {
    for (const platform of STATISTICS_PLATFORMS) {
      const value = day.requests[platform];
      if (typeof value === "number") sums[platform] += value;
    }
  }
  const all = sums.web + sums.ios + sums.android + sums.other;
  if (all === 0) return null;
  const percent = (value: number) => Math.round((value / all) * 100);
  return {
    web: percent(sums.web),
    ios: percent(sums.ios),
    android: percent(sums.android),
    other: percent(sums.other),
  };
}

const given = (count: UseCount) => (typeof count === "number" ? count : 0);
const all = (row: { web: UseCount; ios: UseCount; android: UseCount }) =>
  given(row.web) + given(row.ios) + given(row.android);
const byPlatform = (row: repo.UseRow | undefined) => ({
  web: inFives(Number(row?.web ?? 0)),
  ios: inFives(Number(row?.ios ?? 0)),
  android: inFives(Number(row?.android ?? 0)),
});

/**
 * Every function that is counted, the most opened first. In the order of the
 * numbers that are given and then by name, so that the order says nothing that
 * they do not; one nobody has opened is "few" like the one opened four times.
 */
export function usedFunctions(rows: readonly repo.UseRow[]): StatisticsUse["functions"] {
  const found = new Map(rows.map((row) => [row.topic, row]));
  return USE_TOPICS.map((topic) => ({ topic, ...byPlatform(found.get(topic)) })).sort(
    (a, b) => all(b) - all(a) || (a.topic < b.topic ? -1 : 1),
  );
}

export class StatisticsService {
  private readonly db: Database;
  /** FEATURE_USE_STATISTICS: off, no use is counted, kept or shown. */
  private readonly countsUse: () => boolean;
  private timer: NodeJS.Timeout | undefined;
  /** What a failed write left, tried once more and then dropped. */
  private retried = false;

  constructor(db: Database, countsUse: () => boolean) {
    this.db = db;
    this.countsUse = countsUse;
  }

  /** Adds to this process's memory; who sent it is not asked for. */
  countUse(platform: string | string[] | undefined, use: CountUseInput): void {
    if (this.countsUse()) countUse(platform, use);
  }

  start(): void {
    this.timer ??= setInterval(() => void this.flush(), FLUSH_MS);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.timer = undefined;
    await this.flush();
  }

  /** Never throws: statistics must not take the API down. */
  async flush(): Promise<void> {
    const rows: RequestCount[] = takeRequestCounts();
    const taken = takeUse();
    // Turned off since it was counted: nothing more is stored.
    const use = this.countsUse() ? taken : { opened: [], presses: [] };
    const used = use.opened.length + use.presses.length > 0;
    if (rows.length === 0 && !used) return;
    try {
      await this.db.withSystem("ops:statistics", {}, async (tx) => {
        if (rows.length > 0) await repo.addRequests(tx, rows);
        if (used) await repo.addUse(tx, use);
      });
      this.retried = false;
    } catch {
      if (!this.retried) {
        returnRequestCounts(rows);
        returnUse(use);
      }
      this.retried = !this.retried;
    }
  }

  private async use(tx: Tx, days: number): Promise<StatisticsUse> {
    const rows = await repo.use(tx, days, MOST_PRESSED);
    return {
      functions: usedFunctions(rows.filter((row) => row.control === null)),
      presses: rows
        .flatMap((row) =>
          row.control === null
            ? []
            : [{ topic: row.topic, control: row.control, ...byPlatform(row) }],
        )
        // By the numbers given, as the functions; otherwise as they came, by name.
        .sort(
          (a, b) =>
            all(b) - all(a) || (`${a.topic} ${a.control}` < `${b.topic} ${b.control}` ? -1 : 1),
        ),
    };
  }

  read(operator: ActorContext, period: StatisticsPeriod): Promise<OpsStatistics> {
    return this.db.withActor(operator, async (tx) => {
      const now = await repo.now(tx);
      const server = await repo.server(tx, period);
      const days: StatisticsDay[] = (await repo.days(tx, DAYS[period])).map((row) => ({
        day: row.day,
        clubs: count(row.clubs),
        accounts: count(row.accounts),
        activePeople: count(row.activePeople),
        logins: count(row.logins),
        requests: {
          web: count(row.web),
          ios: count(row.ios),
          android: count(row.android),
          other: count(row.other),
        },
      }));
      const use = this.countsUse() ? await this.use(tx, DAYS[period]) : null;
      return {
        period,
        now:
          now.at && now.source
            ? {
                at: iso(now.at),
                source: now.source,
                cpuPercent: now.cpuPercent,
                load: now.load,
                cores: now.cores,
                memoryTotalBytes: now.memoryTotalBytes,
                memoryAvailableBytes: now.memoryAvailableBytes,
                diskTotalBytes: now.diskTotalBytes,
                diskFreeBytes: now.diskFreeBytes,
              }
            : null,
        hostReportedAt: now.hostReportedAt && iso(now.hostReportedAt),
        server: server.map((row) => ({ ...row, at: iso(row.at) })),
        days,
        shares: shares(days),
        use,
      };
    });
  }
}
