// SPDX-License-Identifier: AGPL-3.0-only
// What the statistics page reads (ops.statistics_*, migrations 0237 and
// 0240): small rows per day, whatever the installation holds.
import { sql, type Tx } from "@laganda/db";
import { STATISTICS_FEWEST, type StatisticsPeriod, type StatisticsSource } from "@laganda/shared";

import type { RequestCount } from "../../platform/http/request-counts.ts";
import type { UseSums } from "./use-counts.ts";

export interface ServerRow extends Record<string, unknown> {
  at: string;
  seconds: number;
  source: StatisticsSource;
  cpuPercent: number | null;
  cpuPercentMax: number | null;
  load: number | null;
  memoryTotalBytes: number | null;
  memoryAvailableBytes: number | null;
  diskTotalBytes: number | null;
  diskFreeBytes: number | null;
  networkInBytes: number | null;
  networkOutBytes: number | null;
}

export interface NowRow extends Record<string, unknown> {
  at: string | null;
  source: StatisticsSource | null;
  cpuPercent: number | null;
  load: number | null;
  cores: number | null;
  memoryTotalBytes: number | null;
  memoryAvailableBytes: number | null;
  diskTotalBytes: number | null;
  diskFreeBytes: number | null;
  hostReportedAt: string | null;
}

/** The newest figure if it is at most a quarter of an hour old, and when the host last sent one. */
export async function now(tx: Tx): Promise<NowRow> {
  const { rows } = await tx.execute<NowRow>(sql`
    SELECT s.sampled_at AS at, s.source, s.cpu_percent::float8 AS "cpuPercent",
      s.load::float8 AS load, s.cores::int AS cores,
      s.memory_total_bytes::float8 AS "memoryTotalBytes",
      s.memory_available_bytes::float8 AS "memoryAvailableBytes",
      s.disk_total_bytes::float8 AS "diskTotalBytes", s.disk_free_bytes::float8 AS "diskFreeBytes",
      (SELECT h.sampled_at FROM ops.statistics_samples h WHERE h.source = 'host'
       ORDER BY h.sampled_at DESC LIMIT 1) AS "hostReportedAt"
    FROM (SELECT 1) one
    LEFT JOIN LATERAL (SELECT * FROM ops.statistics_samples
      WHERE sampled_at > now() - interval '15 minutes'
      ORDER BY sampled_at DESC LIMIT 1) s ON true`);
  return rows[0]!;
}

const SUMS = sql`sum(seconds)::int AS seconds,
  CASE WHEN sum(host_samples) = sum(samples) THEN 'host' ELSE 'worker' END AS source,
  (sum(cpu_percent * seconds) / nullif(sum(seconds) FILTER (WHERE cpu_percent IS NOT NULL), 0))::float8
    AS "cpuPercent",
  max(cpu_percent_max)::float8 AS "cpuPercentMax", avg(load)::float8 AS load,
  max(memory_total_bytes)::float8 AS "memoryTotalBytes",
  min(memory_available_bytes)::float8 AS "memoryAvailableBytes",
  max(disk_total_bytes)::float8 AS "diskTotalBytes", min(disk_free_bytes)::float8 AS "diskFreeBytes",
  sum(network_in_bytes)::float8 AS "networkInBytes",
  sum(network_out_bytes)::float8 AS "networkOutBytes"`;

/** Every five minutes for a day, every hour for 14 days, six hours for 90 days, a week for three years. */
export async function server(tx: Tx, period: StatisticsPeriod): Promise<ServerRow[]> {
  const query =
    period === "day"
      ? sql`
        SELECT sampled_at AS at, seconds, source, cpu_percent::float8 AS "cpuPercent",
          cpu_percent::float8 AS "cpuPercentMax", load::float8 AS load,
          memory_total_bytes::float8 AS "memoryTotalBytes",
          memory_available_bytes::float8 AS "memoryAvailableBytes",
          disk_total_bytes::float8 AS "diskTotalBytes", disk_free_bytes::float8 AS "diskFreeBytes",
          network_in_bytes::float8 AS "networkInBytes", network_out_bytes::float8 AS "networkOutBytes"
        FROM ops.statistics_samples WHERE sampled_at > now() - interval '24 hours'
        ORDER BY sampled_at`
      : period === "fortnight"
        ? sql`
        SELECT hour AS at, ${SUMS} FROM ops.statistics_hours
        WHERE hour > now() - interval '14 days' GROUP BY hour ORDER BY hour`
        : period === "quarter"
          ? sql`
        SELECT date_bin('6 hours', hour, '2000-01-01') AS at, ${SUMS} FROM ops.statistics_hours
        WHERE hour > now() - interval '90 days' GROUP BY 1 ORDER BY 1`
          : sql`
        SELECT date_bin('7 days', day::timestamp AT TIME ZONE 'UTC', '2000-01-03') AS at, ${SUMS}
        FROM ops.statistics_days
        WHERE day > (now() AT TIME ZONE 'UTC')::date - 1096 GROUP BY 1 ORDER BY 1`;
  const { rows } = await tx.execute<ServerRow>(query);
  return rows;
}

export interface DayRow extends Record<string, unknown> {
  day: string;
  clubs: number | null;
  accounts: number | null;
  activePeople: number | null;
  logins: number | null;
  web: number | null;
  ios: number | null;
  android: number | null;
  other: number | null;
}

/** A period's first day is the one after this. */
const before = (days: number) => sql`(now() AT TIME ZONE 'UTC')::date - ${days}::int`;

/** Every day that has a figure: the night's counts, and the requests by platform. */
export async function days(tx: Tx, period: number): Promise<DayRow[]> {
  const { rows } = await tx.execute<DayRow>(sql`
    SELECT day::text AS day, c.clubs, c.accounts, c.active_people AS "activePeople", c.logins,
      r.web, r.ios, r.android, r.other
    FROM (SELECT * FROM ops.statistics_counts WHERE day > ${before(period)}) c
    FULL JOIN (
      SELECT day,
        (sum(requests) FILTER (WHERE platform = 'web'))::float8 AS web,
        (sum(requests) FILTER (WHERE platform = 'ios'))::float8 AS ios,
        (sum(requests) FILTER (WHERE platform = 'android'))::float8 AS android,
        (sum(requests) FILTER (WHERE platform = 'other'))::float8 AS other
      FROM ops.statistics_requests WHERE day > ${before(period)} GROUP BY day) r USING (day)
    ORDER BY day`);
  return rows;
}

export interface UseRow extends Record<string, unknown> {
  topic: string;
  /** Null: the function was opened; else the control was pressed again and again. */
  control: string | null;
  web: number | null;
  ios: number | null;
  android: number | null;
}

const BY_PLATFORM = sql`
  (sum(times) FILTER (WHERE platform = 'web'))::float8 AS web,
  (sum(times) FILTER (WHERE platform = 'ios'))::float8 AS ios,
  (sum(times) FILTER (WHERE platform = 'android'))::float8 AS android`;

/**
 * How many times each function was opened, and the controls most often pressed
 * again and again of those that reached five on one platform. The primary keys
 * give the period's days and nothing else; a day has at most a row per
 * function and platform, however many people there are.
 */
export async function use(tx: Tx, period: number, mostPressed: number): Promise<UseRow[]> {
  const { rows } = await tx.execute<UseRow>(sql`
    SELECT topic, NULL::text AS control, ${BY_PLATFORM} FROM ops.statistics_use
    WHERE day > ${before(period)} GROUP BY topic
    UNION ALL (
      SELECT topic, control, ${BY_PLATFORM} FROM ops.statistics_presses
      WHERE day > ${before(period)} GROUP BY topic, control
      HAVING greatest(sum(times) FILTER (WHERE platform = 'web'),
        sum(times) FILTER (WHERE platform = 'ios'),
        sum(times) FILTER (WHERE platform = 'android')) >= ${STATISTICS_FEWEST}::int
      ORDER BY greatest(sum(times) FILTER (WHERE platform = 'web'),
        sum(times) FILTER (WHERE platform = 'ios'),
        sum(times) FILTER (WHERE platform = 'android')) DESC, topic, control
      LIMIT ${mostPressed}::int)`);
  return rows;
}

/**
 * Adds this process's use to the days': one statement for both tables, in the
 * order of their keys, so that two processes never wait for each other.
 */
export async function addUse(tx: Tx, use: UseSums): Promise<void> {
  await tx.execute(sql`
    WITH opened AS (
      INSERT INTO ops.statistics_use AS u (day, platform, topic, times)
      SELECT day, platform, topic, times FROM jsonb_to_recordset(${JSON.stringify(use.opened)}::jsonb)
        AS c(day date, platform text, topic text, times bigint)
      ORDER BY day, platform, topic
      ON CONFLICT (day, platform, topic) DO UPDATE SET times = u.times + excluded.times)
    INSERT INTO ops.statistics_presses AS p (day, platform, topic, control, times)
    SELECT day, platform, topic, control, times
    FROM jsonb_to_recordset(${JSON.stringify(use.presses)}::jsonb)
      AS c(day date, platform text, topic text, control text, times bigint)
    ORDER BY day, platform, topic, control
    ON CONFLICT (day, platform, topic, control) DO UPDATE SET times = p.times + excluded.times`);
}

/** Adds this process's sums to the days': one statement however many rows. */
export async function addRequests(tx: Tx, rows: readonly RequestCount[]): Promise<void> {
  await tx.execute(sql`
    INSERT INTO ops.statistics_requests AS r (day, platform, requests)
    SELECT day, platform, requests FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
      AS c(day date, platform text, requests bigint)
    ON CONFLICT (day, platform) DO UPDATE SET requests = r.requests + excluded.requests`);
}
