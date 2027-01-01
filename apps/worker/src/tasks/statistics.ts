// SPDX-License-Identifier: AGPL-3.0-only
// Statistics for the operator (P3.48 part A, ADR 0109): the server's figures
// every five minutes, summed per hour and per day, the numbers of clubs and
// people once a night, and the deletion of what is older than ADR 0109 point 6
// says. Nobody is in any of it.
//
// Where the server's figures come from. The host's service
// (scripts/host-figures.sh) sends them when it is on, and its row replaces
// ours. Otherwise this job reads what the worker can read where it runs,
// without any right it does not already have:
//   - the processor (/proc/stat), the load (/proc/loadavg) and the memory
//     (/proc/meminfo) are the kernel's own, so in a container with Docker's
//     ordinary runtime they are the whole server's, not the container's;
//   - the disk (statfs of /) is the file system the worker's container lies
//     on: the host's disk where Docker keeps its data, which is also where the
//     database and the files are unless they were moved to another disk;
//   - data in and out (/proc/net/dev) would be the container's own network
//     only, so it is never read here: only the host knows it.

import { readFile, statfs } from "node:fs/promises";
import os from "node:os";
import { setTimeout as sleep } from "node:timers/promises";

import { type Database, sql } from "@laganda/db";
import {
  personSessionsKey,
  STATISTICS_RETENTION,
  STATISTICS_SAMPLE_MINUTES,
  statisticsLoginsKey,
} from "@laganda/shared";
import type { Task } from "graphile-worker";
import type { Redis } from "ioredis";

const JOB = "ops:statistics";
const DAY_MS = 86_400_000;

/** The processors' time so far, in the kernel's ticks: all of it, and what was idle or waiting for a disk. */
export interface CpuTimes {
  total: number;
  idle: number;
}

/** The first line of /proc/stat: user nice system idle iowait irq softirq steal. */
export function parseCpu(stat: string): CpuTimes | null {
  const line = stat.split("\n").find((l) => l.startsWith("cpu "));
  const times = line?.trim().split(/\s+/).slice(1, 9).map(Number) ?? [];
  if (times.length < 4 || times.some((n) => !Number.isFinite(n))) return null;
  return {
    total: times.reduce((sum, n) => sum + n, 0),
    idle: (times[3] ?? 0) + (times[4] ?? 0),
  };
}

/** How many processors /proc/stat lists. */
export function parseCores(stat: string): number | null {
  return stat.split("\n").filter((l) => /^cpu\d+ /.test(l)).length || null;
}

/** MemTotal and MemAvailable of /proc/meminfo, in bytes. */
export function parseMemory(meminfo: string): { total: number; available: number } | null {
  const kb = (name: string) => {
    const found = new RegExp(`^${name}:\\s+(\\d+) kB`, "m").exec(meminfo);
    return found ? Number(found[1]) * 1024 : null;
  };
  const total = kb("MemTotal");
  const available = kb("MemAvailable");
  return total === null || available === null ? null : { total, available };
}

export interface MachineReading {
  at: number;
  cpu: CpuTimes | null;
  cores: number | null;
  load: number | null;
  memory: { total: number; available: number } | null;
  disk: { total: number; free: number } | null;
}

const text = (path: string) => readFile(path, "utf8").catch(() => null);

/** What the machine says now; on a system without /proc, what Node knows of it. */
export async function readMachine(proc = "/proc"): Promise<MachineReading> {
  const [stat, meminfo, loadavg, disk] = await Promise.all([
    text(`${proc}/stat`),
    text(`${proc}/meminfo`),
    text(`${proc}/loadavg`),
    statfs("/").then(
      ({ bavail, blocks, bsize }) => ({ total: blocks * bsize, free: bavail * bsize }),
      () => null,
    ),
  ]);
  const cpus = stat === null ? os.cpus() : [];
  const load = loadavg === null ? os.loadavg()[0] : Number(loadavg.split(" ")[0]);
  return {
    at: Date.now(),
    cpu:
      stat !== null
        ? parseCpu(stat)
        : cpus.length > 0
          ? cpus.reduce(
              (sum, { times }) => ({
                total: sum.total + times.user + times.nice + times.sys + times.idle + times.irq,
                idle: sum.idle + times.idle,
              }),
              { total: 0, idle: 0 },
            )
          : null,
    cores: stat !== null ? parseCores(stat) : cpus.length || null,
    load: load !== undefined && Number.isFinite(load) ? load : null,
    memory:
      meminfo !== null ? parseMemory(meminfo) : { total: os.totalmem(), available: os.freemem() },
    disk,
  };
}

/** Share of the processors that worked between two readings, 0–100; null when the counters started over. */
export function cpuPercent(before: CpuTimes | null, after: CpuTimes | null): number | null {
  if (!before || !after) return null;
  const total = after.total - before.total;
  const idle = after.idle - before.idle;
  if (total <= 0 || idle < 0 || idle > total) return null;
  return Math.round(((total - idle) / total) * 1000) / 10;
}

/** Each worker process remembers its own last reading; only one row per five minutes is kept. */
let previous: MachineReading | null = null;

/** The sums per hour of the last two hours, and per day of the last two days: the same rows again. */
async function sumUp(db: Database): Promise<void> {
  await db.withSystem(JOB, {}, async (tx) => {
    await tx.execute(sql`
      INSERT INTO ops.statistics_hours (hour, samples, host_samples, seconds, cpu_percent,
        cpu_percent_max, load, memory_total_bytes, memory_available_bytes, disk_total_bytes,
        disk_free_bytes, network_in_bytes, network_out_bytes)
      SELECT date_trunc('hour', sampled_at, 'UTC'), count(*), count(*) FILTER (WHERE source = 'host'),
        sum(seconds),
        sum(cpu_percent * seconds) / nullif(sum(seconds) FILTER (WHERE cpu_percent IS NOT NULL), 0),
        max(cpu_percent), avg(load), max(memory_total_bytes), min(memory_available_bytes),
        max(disk_total_bytes), min(disk_free_bytes), sum(network_in_bytes), sum(network_out_bytes)
      FROM ops.statistics_samples
      WHERE sampled_at >= date_trunc('hour', now(), 'UTC') - interval '1 hour'
      GROUP BY 1
      ON CONFLICT (hour) DO UPDATE SET samples = excluded.samples,
        host_samples = excluded.host_samples, seconds = excluded.seconds,
        cpu_percent = excluded.cpu_percent, cpu_percent_max = excluded.cpu_percent_max,
        load = excluded.load, memory_total_bytes = excluded.memory_total_bytes,
        memory_available_bytes = excluded.memory_available_bytes,
        disk_total_bytes = excluded.disk_total_bytes, disk_free_bytes = excluded.disk_free_bytes,
        network_in_bytes = excluded.network_in_bytes, network_out_bytes = excluded.network_out_bytes`);
    await tx.execute(sql`
      INSERT INTO ops.statistics_days (day, samples, host_samples, seconds, cpu_percent,
        cpu_percent_max, load, memory_total_bytes, memory_available_bytes, disk_total_bytes,
        disk_free_bytes, network_in_bytes, network_out_bytes)
      SELECT (hour AT TIME ZONE 'UTC')::date, sum(samples), sum(host_samples), sum(seconds),
        sum(cpu_percent * seconds) / nullif(sum(seconds) FILTER (WHERE cpu_percent IS NOT NULL), 0),
        max(cpu_percent_max), avg(load), max(memory_total_bytes), min(memory_available_bytes),
        max(disk_total_bytes), min(disk_free_bytes), sum(network_in_bytes), sum(network_out_bytes)
      FROM ops.statistics_hours
      WHERE hour >= date_trunc('day', now(), 'UTC') - interval '1 day'
      GROUP BY 1
      ON CONFLICT (day) DO UPDATE SET samples = excluded.samples,
        host_samples = excluded.host_samples, seconds = excluded.seconds,
        cpu_percent = excluded.cpu_percent, cpu_percent_max = excluded.cpu_percent_max,
        load = excluded.load, memory_total_bytes = excluded.memory_total_bytes,
        memory_available_bytes = excluded.memory_available_bytes,
        disk_total_bytes = excluded.disk_total_bytes, disk_free_bytes = excluded.disk_free_bytes,
        network_in_bytes = excluded.network_in_bytes, network_out_bytes = excluded.network_out_bytes`);
  });
}

/**
 * Every five minutes: what this machine says, unless the host has said it for
 * these five minutes already, and the sums. Three statements whatever the
 * installation holds.
 */
export function statisticsTask(
  db: Database,
  read: () => Promise<MachineReading> = readMachine,
): Task {
  return async () => {
    let before = previous;
    // A reading older than three runs says nothing about these five minutes.
    if (before && Date.now() - before.at > 3 * STATISTICS_SAMPLE_MINUTES * 60_000) before = null;
    if (!before) {
      before = await read();
      await sleep(1000);
    }
    const now = await read();
    previous = now;
    const seconds = Math.max(1, Math.round((now.at - before.at) / 1000));
    await db.withSystem(JOB, {}, (tx) =>
      tx.execute(sql`
        INSERT INTO ops.statistics_samples (sampled_at, source, seconds, cpu_percent, load, cores,
          memory_total_bytes, memory_available_bytes, disk_total_bytes, disk_free_bytes)
        VALUES (date_bin(make_interval(mins => ${STATISTICS_SAMPLE_MINUTES}), now(), '2000-01-01'),
          'worker', ${seconds}, ${cpuPercent(before.cpu, now.cpu)}::real, ${now.load}::real,
          ${now.cores}::smallint, ${now.memory?.total ?? null}::bigint,
          ${now.memory?.available ?? null}::bigint, ${now.disk?.total ?? null}::bigint,
          ${now.disk?.free ?? null}::bigint)
        ON CONFLICT (sampled_at) DO NOTHING`),
    );
    await sumUp(db);
  };
}

/**
 * How many people used a session during the last 24 hours: from the list of
 * sessions that each person already has in Valkey (the one they see under
 * "Where you are logged in"). Read and counted here; who it was is neither
 * written down nor logged. Null without Valkey.
 */
export async function countActivePeople(
  valkey: Redis | undefined,
  now = Date.now(),
): Promise<number | null> {
  if (!valkey) return null;
  const since = new Date(now - DAY_MS).toISOString();
  let active = 0;
  let cursor = "0";
  do {
    const [next, keys] = await valkey.scan(cursor, "MATCH", personSessionsKey("*"), "COUNT", 500);
    cursor = next;
    if (keys.length === 0) continue;
    const pipeline = valkey.pipeline();
    for (const key of keys) pipeline.hvals(key);
    for (const [error, sessions] of (await pipeline.exec()) ?? []) {
      if (error || !Array.isArray(sessions)) continue;
      // The time is an ISO string in each session's JSON: compared as text, nothing else is read.
      const used = (sessions as string[]).some((session) => {
        const seen = /"lastSeenAt":"([^"]+)"/.exec(session)?.[1];
        return seen !== undefined && seen >= since;
      });
      if (used) active += 1;
    }
  } while (cursor !== "0");
  return active;
}

/** The sessions begun during a day: the bare number the web and the API add to (no person). */
async function logins(valkey: Redis | undefined, day: string): Promise<number | null> {
  if (!valkey) return null;
  return Number((await valkey.get(statisticsLoginsKey(day))) ?? 0) || 0;
}

/**
 * Once a night, for the day that ended (UTC): the numbers of clubs and people,
 * and the deletion. The accounts are counted whole, which is what grows with
 * the installation: once a night, from their index.
 */
export function statisticsDailyTask(db: Database, valkey?: Redis): Task {
  return async () => {
    const now = Date.now();
    const day = new Date(now - DAY_MS).toISOString().slice(0, 10);
    const [active, begun] = await Promise.all([
      countActivePeople(valkey, now).catch(() => null),
      logins(valkey, day).catch(() => null),
    ]);
    await db.withSystem(JOB, {}, async (tx) => {
      await tx.execute(sql`
        INSERT INTO ops.statistics_counts (day, clubs, accounts, active_people, logins)
        VALUES (${day}::date,
          (SELECT count(*) FROM public.clubs WHERE status = 'active'),
          (SELECT count(*) FROM public.accounts), ${active}::int, ${begun}::int)
        ON CONFLICT (day) DO UPDATE SET clubs = excluded.clubs, accounts = excluded.accounts,
          active_people = coalesce(excluded.active_people, ops.statistics_counts.active_people),
          logins = coalesce(excluded.logins, ops.statistics_counts.logins)`);
      await tx.execute(sql`
        DELETE FROM ops.statistics_samples
        WHERE sampled_at < now() - make_interval(days => ${STATISTICS_RETENTION.samplesDays})`);
      await tx.execute(sql`
        DELETE FROM ops.statistics_hours
        WHERE hour < now() - make_interval(days => ${STATISTICS_RETENTION.hoursDays})`);
      await tx.execute(sql`
        DELETE FROM ops.statistics_days
        WHERE day < (now() - make_interval(years => ${STATISTICS_RETENTION.daysYears}))::date`);
      await tx.execute(sql`
        DELETE FROM ops.statistics_counts
        WHERE day < (now() - make_interval(years => ${STATISTICS_RETENTION.daysYears}))::date`);
      await tx.execute(sql`
        DELETE FROM ops.statistics_requests
        WHERE day < (now() - make_interval(months => ${STATISTICS_RETENTION.useMonths}))::date`);
      // Part B's counters go on being deleted after the function is turned off. At
      // 24 months, not the day after: the privacy notice says "at most".
      await tx.execute(sql`
        DELETE FROM ops.statistics_use
        WHERE day <= (now() - make_interval(months => ${STATISTICS_RETENTION.useMonths}))::date`);
      await tx.execute(sql`
        DELETE FROM ops.statistics_presses
        WHERE day <= (now() - make_interval(months => ${STATISTICS_RETENTION.useMonths}))::date`);
    });
  };
}
