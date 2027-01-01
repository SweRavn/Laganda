// SPDX-License-Identifier: AGPL-3.0-only
// The geometry and the sums behind the charts of /ops/statistics (P3.48):
// plain functions, so that the page draws its SVG on the server and the tests
// can read what it draws.
import type {
  StatisticsCount,
  StatisticsDay,
  StatisticsPeriod,
  StatisticsServerPoint,
} from "@laganda/shared";

/** The drawing's own units; the page stretches it to the width it has. */
export const CHART = { width: 300, height: 100 } as const;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** How long each period is, how far apart its points are, and what a row of its table covers. */
export const PERIODS: Record<
  StatisticsPeriod,
  { length: number; step: number; row: "hour" | "day" | "week" | "month"; days: number }
> = {
  day: { length: DAY, step: 5 * 60_000, row: "hour", days: 14 },
  fortnight: { length: 14 * DAY, step: HOUR, row: "day", days: 14 },
  quarter: { length: 90 * DAY, step: 6 * HOUR, row: "week", days: 90 },
  years: { length: 1096 * DAY, step: 7 * DAY, row: "month", days: 1096 },
};

export interface ChartPoint {
  /** Milliseconds since 1970. */
  t: number;
  v: number | null;
}

/** The next of 1, 2 and 5 times a power of `base` that holds the value. */
export function niceMax(value: number, base = 10): number {
  if (!(value > 0)) return 1;
  const unit = base ** Math.floor(Math.log(value) / Math.log(base));
  const steps = base === 10 ? [1, 2, 5, 10] : [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024];
  return unit * (steps.find((step) => step * unit >= value) ?? base);
}

/** As many points as a line gets: about four units of the drawing each, a phone's pixels. */
const MOST_POINTS = 80;

/**
 * Fewer points for a long line: the highest of each piece of the time, so
 * that a peak stays a peak. (The page's size is part of its budget, and a
 * line cannot show more points than it has pixels.)
 */
function thinned(points: readonly ChartPoint[], from: number, width: number): ChartPoint[] {
  const pieces = new Map<number, ChartPoint>();
  for (const { t, v } of points) {
    if (v === null) continue;
    const piece = Math.floor((t - from) / width);
    const has = pieces.get(piece);
    if (!has) pieces.set(piece, { t: from + (piece + 0.5) * width, v });
    else if (v > (has.v ?? 0)) has.v = v;
  }
  return [...pieces.values()].sort((a, b) => a.t - b.t);
}

const short = (value: number) => value.toFixed(1).replace(/\.0$/, "");

/**
 * The line through the points that have a value, from `from` to `to` along
 * the width and from 0 to `max` up the height. A time without a figure is a
 * break in the line, never a line drawn across it; a point alone is a dot.
 */
export function linePath(
  points: readonly ChartPoint[],
  { from, to, max, gap }: { from: number; to: number; max: number; gap: number },
): string {
  const width = (to - from) / MOST_POINTS;
  if (points.length > MOST_POINTS) {
    points = thinned(points, from, width);
    gap = Math.max(gap, width * 1.5);
  }
  const parts: string[] = [];
  let run = 0;
  let last: number | null = null;
  const close = () => {
    if (run === 1) parts.push("h0.01");
    run = 0;
  };
  for (const { t, v } of points) {
    if (v === null || t < from || t > to) {
      close();
      last = null;
      continue;
    }
    if (last !== null && t - last > gap) close();
    const x = ((t - from) / (to - from)) * CHART.width;
    const y = CHART.height - (Math.min(v, max) / max) * CHART.height;
    parts.push(`${run === 0 ? "M" : "L"}${short(x)} ${short(y)}`);
    run += 1;
    last = t;
  }
  close();
  return parts.join("");
}

/** The start (UTC) of the hour, day, week (Monday) or month a time is in. */
export function rowStart(t: number, row: "hour" | "day" | "week" | "month"): number {
  if (row === "hour") return Math.floor(t / HOUR) * HOUR;
  if (row === "day") return Math.floor(t / DAY) * DAY;
  // 1970-01-05 was a Monday.
  if (row === "week") return Math.floor((t - 4 * DAY) / (7 * DAY)) * 7 * DAY + 4 * DAY;
  const date = new Date(t);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

export interface ServerRow {
  t: number;
  cpu: number | null;
  cpuMax: number | null;
  memoryUsed: number | null;
  memoryTotal: number | null;
  diskFree: number | null;
  diskTotal: number | null;
  networkIn: number | null;
  networkOut: number | null;
}

const most = (a: number | null, b: number | null) =>
  a === null ? b : b === null ? a : Math.max(a, b);
const least = (a: number | null, b: number | null) =>
  a === null ? b : b === null ? a : Math.min(a, b);
const sum = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : a + b);

/** The table's rows: the points of each hour, day, week or month together, oldest first. */
export function serverRows(
  points: readonly StatisticsServerPoint[],
  row: "hour" | "day" | "week" | "month",
): ServerRow[] {
  const rows = new Map<number, ServerRow & { cpuSeconds: number; cpuSum: number }>();
  for (const p of points) {
    const t = rowStart(Date.parse(p.at), row);
    let r = rows.get(t);
    if (!r) {
      r = {
        t,
        cpu: null,
        cpuMax: null,
        memoryUsed: null,
        memoryTotal: null,
        diskFree: null,
        diskTotal: null,
        networkIn: null,
        networkOut: null,
        cpuSeconds: 0,
        cpuSum: 0,
      };
      rows.set(t, r);
    }
    if (p.cpuPercent !== null) {
      r.cpuSeconds += p.seconds;
      r.cpuSum += p.cpuPercent * p.seconds;
      r.cpu = r.cpuSum / r.cpuSeconds;
    }
    r.cpuMax = most(r.cpuMax, p.cpuPercentMax);
    if (p.memoryTotalBytes !== null && p.memoryAvailableBytes !== null) {
      r.memoryUsed = most(r.memoryUsed, p.memoryTotalBytes - p.memoryAvailableBytes);
      r.memoryTotal = most(r.memoryTotal, p.memoryTotalBytes);
    }
    r.diskFree = least(r.diskFree, p.diskFreeBytes);
    r.diskTotal = most(r.diskTotal, p.diskTotalBytes);
    r.networkIn = sum(r.networkIn, p.networkInBytes);
    r.networkOut = sum(r.networkOut, p.networkOutBytes);
  }
  return [...rows.values()]
    .sort((a, b) => a.t - b.t)
    .map(({ cpuSeconds: _seconds, cpuSum: _sum, ...r }) => r);
}

export type DayFigure = "clubs" | "accounts" | "activePeople" | "logins";
export type Platform = keyof StatisticsDay["requests"];

export interface CountRow {
  t: number;
  /** A number, "few" for under five, null for not counted. */
  v: StatisticsCount;
}

/**
 * One figure of the days as the chart's points: each day, or for three years
 * each month (or week). A month of clubs or accounts is its last day's number;
 * a month of active people, logins or requests is the average of the days that
 * have a number. Only what the API gave is used, so a month says nothing about
 * a day under five that the days do not.
 */
export function countRows(
  days: readonly StatisticsDay[],
  read: (day: StatisticsDay) => StatisticsCount,
  weekly: false | "last" | "average",
  row: "week" | "month" = "week",
): CountRow[] {
  const all = days.map((day) => ({ t: Date.parse(`${day.day}T00:00:00Z`), v: read(day) }));
  if (!weekly) return all;
  const weeks = new Map<number, CountRow[]>();
  for (const each of all) {
    const t = rowStart(each.t, row);
    weeks.set(t, [...(weeks.get(t) ?? []), each]);
  }
  return [...weeks].map(([t, rows]) => {
    const counted = rows.filter((r) => r.v !== null);
    if (counted.length === 0) return { t, v: null };
    if (weekly === "last") return { t, v: counted.at(-1)!.v };
    const numbers = counted.flatMap((r) => (typeof r.v === "number" ? [r.v] : []));
    return {
      t,
      v:
        numbers.length === 0
          ? "few"
          : Math.round(numbers.reduce((a, b) => a + b, 0) / numbers.length),
    };
  });
}

/** Only numbers can be drawn: "few" and "not counted" are breaks in the line. */
export const drawn = (rows: readonly CountRow[]): ChartPoint[] =>
  rows.map(({ t, v }) => ({ t, v: typeof v === "number" ? v : null }));
