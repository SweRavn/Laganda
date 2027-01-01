// SPDX-License-Identifier: AGPL-3.0-only
// The statistics' jobs (P3.48 part A): one figure of the server per five
// minutes however many workers run, never over the host's own; the sums per
// hour and day; the night's numbers of clubs and people, as numbers; and the
// deletion of what is older than ADR 0109 point 6 says.
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { statisticsLoginsKey } from "@laganda/shared";
import type { JobHelpers } from "graphile-worker";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type MachineReading, statisticsDailyTask, statisticsTask } from "./statistics.ts";

let t: TestDatabase;
const helpers = {} as JobHelpers;

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t?.drop();
});
beforeEach(async () => {
  await t.query(
    "admin",
    `TRUNCATE ops.statistics_samples, ops.statistics_hours, ops.statistics_days,
       ops.statistics_counts, ops.statistics_requests, ops.statistics_use, ops.statistics_presses`,
  );
});

/** A machine whose processors work a third of the time. */
function machine() {
  let at = Date.now() - 600_000;
  let total = 1000;
  return (): Promise<MachineReading> => {
    at += 300_000;
    total += 3000;
    return Promise.resolve({
      at,
      cpu: { total, idle: Math.round((total * 2) / 3) },
      cores: 4,
      load: 1.25,
      memory: { total: 8_000_000_000, available: 3_000_000_000 },
      disk: { total: 100_000_000_000, free: 40_000_000_000 },
    });
  };
}
const samples = async () =>
  (
    await t.query(
      "admin",
      `SELECT source, seconds, round(cpu_percent)::int AS cpu, cores::int AS cores,
         memory_available_bytes::float8 AS memory, disk_free_bytes::float8 AS disk,
         network_in_bytes AS "in" FROM ops.statistics_samples`,
    )
  ).rows;

describe("the server's figures", () => {
  it("are one row per five minutes, whoever writes, with sums per hour and day", async () => {
    // Two workers, each with its own reading of the same machine.
    await statisticsTask(t.db, machine())({}, helpers);
    await statisticsTask(t.db, machine())({}, helpers);
    expect(await samples()).toEqual([
      {
        source: "worker",
        seconds: 300,
        cpu: 33,
        cores: 4,
        memory: 3_000_000_000,
        disk: 40_000_000_000,
        // Only the host knows.
        in: null,
      },
    ]);
    for (const table of ["hours", "days"]) {
      const { rows } = await t.query(
        "admin",
        `SELECT samples::int AS samples, host_samples::int AS host, seconds, round(cpu_percent)::int AS cpu,
           round(cpu_percent_max)::int AS max, network_in_bytes AS "in" FROM ops.statistics_${table}`,
      );
      expect(rows, table).toEqual([
        { samples: 1, host: 0, seconds: 300, cpu: 33, max: 33, in: null },
      ]);
    }
  });

  it("are the host's when it has sent some, and the worker leaves them", async () => {
    const session = await t.connect("admin");
    try {
      await session.query("SET SESSION AUTHORIZATION laganda_host");
      await session.query("SELECT ops.host_figures($1)", [
        JSON.stringify({
          seconds: 300,
          cpuPercent: 80,
          cores: 8,
          networkInBytes: 5000,
          networkOutBytes: 7000,
        }),
      ]);
    } finally {
      await session.end();
    }
    await statisticsTask(t.db, machine())({}, helpers);
    expect(await samples()).toMatchObject([{ source: "host", cpu: 80, cores: 8, in: "5000" }]);
    const { rows } = await t.query(
      "admin",
      "SELECT host_samples::int AS host, network_out_bytes::int AS out FROM ops.statistics_days",
    );
    expect(rows).toEqual([{ host: 1, out: 7000 }]);
    // The other way round: the host's figures replace the worker's for the same five minutes.
    await t.query(
      "admin",
      "UPDATE ops.statistics_samples SET source = 'worker', network_in_bytes = NULL",
    );
    const again = await t.connect("admin");
    try {
      await again.query("SET SESSION AUTHORIZATION laganda_host");
      await again.query("SELECT ops.host_figures($1)", [
        JSON.stringify({ seconds: 300, cpuPercent: 10, networkInBytes: 1, networkOutBytes: 2 }),
      ]);
    } finally {
      await again.end();
    }
    expect(await samples()).toMatchObject([{ source: "host", seconds: 300, cpu: 10, in: "1" }]);
  });
});

describe("the night's numbers", () => {
  it("are numbers of clubs, people, active people and logins, and nothing of who", async () => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const person = "00000000-0000-7000-8000-00000000abcd";
    const valkey = {
      scan: () => Promise.resolve(["0", [`bff:person-sessions:${person}`]]),
      pipeline: () => {
        const pipeline = {
          hvals: () => pipeline,
          exec: () =>
            Promise.resolve([
              [null, [JSON.stringify({ id: "handle-1", lastSeenAt: new Date().toISOString() })]],
            ]),
        };
        return pipeline;
      },
      get: (key: string) => Promise.resolve(key === statisticsLoginsKey(yesterday) ? "12" : null),
    } as unknown as Redis;
    await statisticsDailyTask(t.db, valkey)({}, helpers);
    const { rows } = await t.query("admin", "SELECT * FROM ops.statistics_counts");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ clubs: 0, accounts: 0, active_people: 1, logins: 12 });
    expect(Object.keys(rows[0]!).sort()).toEqual([
      "accounts",
      "active_people",
      "clubs",
      "day",
      "logins",
    ]);
    expect(JSON.stringify(rows)).not.toContain("abcd");
    expect(JSON.stringify(rows)).not.toContain("handle");

    // Without Valkey: what the database knows, and the rest is left as it was.
    await statisticsDailyTask(t.db)({}, helpers);
    expect((await t.query("admin", "SELECT * FROM ops.statistics_counts")).rows[0]).toMatchObject({
      clubs: 0,
      active_people: 1,
      logins: 12,
    });
  });

  it("delete what is older than it may be, and nothing newer", async () => {
    await t.query(
      "admin",
      `INSERT INTO ops.statistics_samples (sampled_at, source, seconds)
         SELECT now() - d, 'host', 300 FROM (VALUES (interval '13 days'), (interval '15 days')) v(d);
       INSERT INTO ops.statistics_hours (hour, samples, host_samples, seconds)
         SELECT now() - d, 12, 12, 3600 FROM (VALUES (interval '89 days'), (interval '91 days')) v(d);
       INSERT INTO ops.statistics_days (day, samples, host_samples, seconds)
         SELECT (now() - d)::date, 288, 288, 86400
         FROM (VALUES (interval '3 years' - interval '2 days'), (interval '3 years' + interval '2 days')) v(d);
       INSERT INTO ops.statistics_counts (day, clubs)
         SELECT (now() - d)::date, 9
         FROM (VALUES (interval '3 years' - interval '2 days'), (interval '3 years' + interval '2 days')) v(d);
       INSERT INTO ops.statistics_requests (day, platform, requests)
         SELECT (now() - d)::date, 'web', 9
         FROM (VALUES (interval '24 months' - interval '2 days'), (interval '24 months' + interval '2 days')) v(d);
       INSERT INTO ops.statistics_use (day, platform, topic, times)
         SELECT (now() - d)::date, 'ios', 'chat.mine', 9
         FROM (VALUES (interval '24 months' - interval '2 days'), (interval '24 months'), (interval '24 months' + interval '2 days')) v(d);
       INSERT INTO ops.statistics_presses (day, platform, topic, control, times)
         SELECT (now() - d)::date, 'web', 'chat.mine', 'chat-send', 9
         FROM (VALUES (interval '24 months' - interval '2 days'), (interval '24 months'), (interval '24 months' + interval '2 days')) v(d)`,
    );
    await statisticsDailyTask(t.db)({}, helpers);
    const { rows } = await t.query(
      "admin",
      `SELECT (SELECT count(*)::int FROM ops.statistics_samples) AS samples,
         (SELECT count(*)::int FROM ops.statistics_hours) AS hours,
         (SELECT count(*)::int FROM ops.statistics_days) AS days,
         (SELECT count(*)::int FROM ops.statistics_counts WHERE clubs = 9) AS counts,
         (SELECT count(*)::int FROM ops.statistics_requests) AS requests,
         (SELECT count(*)::int FROM ops.statistics_use) AS use,
         (SELECT count(*)::int FROM ops.statistics_presses) AS presses`,
    );
    expect(rows[0]).toEqual({
      samples: 1,
      hours: 1,
      days: 1,
      counts: 1,
      requests: 1,
      use: 1,
      presses: 1,
    });
  });
});
