// SPDX-License-Identifier: AGPL-3.0-only
// Statistics for operators with `maintenance` (P3.48 part A, ADR 0109). The
// worker and the host write the figures; this reads them, gives no number of
// people, clubs or requests under five, and hands over what the API itself
// has counted: requests per platform, from memory, about once a minute.
import type { ActorContext, Database } from "@laganda/db";
import {
  masked,
  type OpsStatistics,
  STATISTICS_PLATFORMS,
  type StatisticsCount,
  type StatisticsDay,
  type StatisticsPeriod,
} from "@laganda/shared";

import {
  type RequestCount,
  returnRequestCounts,
  takeRequestCounts,
} from "../../platform/http/request-counts.ts";
import * as repo from "./statistics.repository.ts";

const FLUSH_MS = 60_000;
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

export class StatisticsService {
  private readonly db: Database;
  private timer: NodeJS.Timeout | undefined;
  /** What a failed write left, tried once more and then dropped. */
  private retried = false;

  constructor(db: Database) {
    this.db = db;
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
    if (rows.length === 0) return;
    try {
      await this.db.withSystem("ops:statistics", {}, (tx) => repo.addRequests(tx, rows));
      this.retried = false;
    } catch {
      if (!this.retried) returnRequestCounts(rows);
      this.retried = !this.retried;
    }
  }

  read(operator: ActorContext, period: StatisticsPeriod): Promise<OpsStatistics> {
    return this.db.withActor(operator, async (tx) => {
      const now = await repo.now(tx);
      const server = await repo.server(tx, period);
      const counts = await repo.counts(tx, DAYS[period]);
      const requests = await repo.requests(tx, DAYS[period]);
      const byDay = new Map<string, StatisticsDay>();
      const day = (at: string) => {
        let found = byDay.get(at);
        if (!found) {
          found = {
            day: at,
            clubs: null,
            accounts: null,
            activePeople: null,
            logins: null,
            requests: { web: null, ios: null, android: null, other: null },
          };
          byDay.set(at, found);
        }
        return found;
      };
      for (const row of counts) {
        Object.assign(day(row.day), {
          clubs: count(row.clubs),
          accounts: count(row.accounts),
          activePeople: count(row.activePeople),
          logins: count(row.logins),
        });
      }
      for (const row of requests) {
        day(row.day).requests = {
          web: count(row.web),
          ios: count(row.ios),
          android: count(row.android),
          other: count(row.other),
        };
      }
      const days = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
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
      };
    });
  }
}
