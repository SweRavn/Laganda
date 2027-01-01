// SPDX-License-Identifier: AGPL-3.0-only
// What the statistics page reads (ops.statistics_*, migration 0237): a few
// hundred small rows per period, whatever the installation holds.
import { sql, type Tx } from "@laganda/db";
import type { StatisticsPeriod, StatisticsSource } from "@laganda/shared";

import type { RequestCount } from "../../platform/http/request-counts.ts";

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

export interface CountsRow extends Record<string, unknown> {
  day: string;
  clubs: number | null;
  accounts: number | null;
  activePeople: number | null;
  logins: number | null;
}

export async function counts(tx: Tx, days: number): Promise<CountsRow[]> {
  const { rows } = await tx.execute<CountsRow>(sql`
    SELECT day::text AS day, clubs, accounts, active_people AS "activePeople", logins
    FROM ops.statistics_counts
    WHERE day > (now() AT TIME ZONE 'UTC')::date - ${days}::int ORDER BY day`);
  return rows;
}

export interface RequestsRow extends Record<string, unknown> {
  day: string;
  web: number | null;
  ios: number | null;
  android: number | null;
  other: number | null;
}

export async function requests(tx: Tx, days: number): Promise<RequestsRow[]> {
  const { rows } = await tx.execute<RequestsRow>(sql`
    SELECT day::text AS day,
      (sum(requests) FILTER (WHERE platform = 'web'))::float8 AS web,
      (sum(requests) FILTER (WHERE platform = 'ios'))::float8 AS ios,
      (sum(requests) FILTER (WHERE platform = 'android'))::float8 AS android,
      (sum(requests) FILTER (WHERE platform = 'other'))::float8 AS other
    FROM ops.statistics_requests
    WHERE day > (now() AT TIME ZONE 'UTC')::date - ${days}::int GROUP BY day ORDER BY day`);
  return rows;
}

/** Adds this process's sums to the days': one statement however many rows. */
export async function addRequests(tx: Tx, rows: readonly RequestCount[]): Promise<void> {
  await tx.execute(sql`
    INSERT INTO ops.statistics_requests AS r (day, platform, requests)
    SELECT day, platform, requests FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
      AS c(day date, platform text, requests bigint)
    ON CONFLICT (day, platform) DO UPDATE SET requests = r.requests + excluded.requests`);
}
