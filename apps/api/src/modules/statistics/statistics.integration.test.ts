// SPDX-License-Identifier: AGPL-3.0-only
// Statistics for the operator (P3.48 part A, ADR 0109): read with
// `maintenance` and a second factor only; a number under five is never in the
// answer, nor to be worked out from it; the API's own counting costs a request
// nothing and stores a day, a platform and a sum.
import { sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type { OpsStatistics, StatisticsDay } from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { countRequest, takeRequestCounts } from "../../platform/http/request-counts.ts";
import { buildPerson, type BuiltPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";
import { shares, StatisticsService } from "./statistics.service.ts";

let t: TestDatabase;
let app: TestApp;
let operator: BuiltPerson;
/** Every capability but `maintenance`. */
let other: BuiltPerson;

beforeAll(async () => {
  t = await createTestDatabase();
  const s = createCoreServices(t.db);
  operator = await buildPerson(s);
  await addOperator(t, operator.id, { label: "Drift", capabilities: ["maintenance"] });
  other = await buildPerson(s);
  await addOperator(t, other.id, {
    label: "Annan",
    capabilities: ["support", "clubs", "messages", "billing", "operators"],
  });
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
  });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

async function read(period = "day", { person = operator, mfa = true, headers = {} } = {}) {
  const res = await app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method: "GET",
      url: `/api/v1/ops/statistics?period=${period}`,
      headers: { authorization: `Bearer ${await devToken(person.id, { mfa })}`, ...headers },
    });
  return { status: res.statusCode, json: res.json<OpsStatistics>(), text: res.body };
}
const stored = async (table: string) =>
  (await t.query("admin", `SELECT * FROM ops.${table} ORDER BY 1, 2`)).rows;

describe("statistics for the operator", () => {
  it("are nobody's without `maintenance` or a second factor", async () => {
    expect((await read("day", { person: other })).status).toBe(403);
    expect((await read("day", { mfa: false })).status).toBe(403);
    expect((await read("decade")).status).toBe(400);
    const seen = await t.db.withActor({ personId: other.id, actorKind: "operator" }, async (tx) => {
      return (
        await tx.execute(sql`
          SELECT 1 FROM ops.statistics_samples UNION ALL SELECT 1 FROM ops.statistics_hours
          UNION ALL SELECT 1 FROM ops.statistics_days UNION ALL SELECT 1 FROM ops.statistics_counts
          UNION ALL SELECT 1 FROM ops.statistics_requests`)
      ).rows;
    });
    expect(seen).toEqual([]);
  });

  it("say so when there is nothing yet", async () => {
    await t.query("admin", "TRUNCATE ops.statistics_requests");
    const { status, json } = await read();
    expect(status).toBe(200);
    expect(json).toMatchObject({
      period: "day",
      now: null,
      hostReportedAt: null,
      server: [],
      days: [],
      shares: null,
    });
  });

  it("count requests in memory by platform and store a day, a platform and a sum", async () => {
    takeRequestCounts();
    await t.query("admin", "TRUNCATE ops.statistics_requests");
    const before = await stored("statistics_requests");
    for (let i = 0; i < 7; i++) await read("day", { headers: { "x-client-platform": "ios" } });
    for (let i = 0; i < 6; i++) {
      await read("day", {
        headers: {
          "x-client-platform": "android",
          "x-client-device": "Pixel 8 (Android 16)",
          "x-client-version": "1.2.3",
          "x-forwarded-for": "203.0.113.7",
        },
      });
    }
    await read("day", { headers: { "x-client-platform": "web" } });
    await read("day", { headers: { "x-client-platform": "my own phone" } });
    // Nothing is written while requests are served.
    expect(await stored("statistics_requests")).toEqual(before);
    const service = app.app.get(StatisticsService);
    await service.flush();
    // Another API process adds its own sums to the same rows.
    for (let i = 0; i < 3; i++) countRequest("ios");
    await service.flush();
    const today = new Date().toISOString().slice(0, 10);
    const rows = await t.query<Record<string, unknown>>(
      "admin",
      "SELECT day::text AS day, platform, requests::int AS requests FROM ops.statistics_requests ORDER BY platform",
    );
    expect(rows.rows).toEqual([
      { day: today, platform: "android", requests: 6 },
      { day: today, platform: "ios", requests: 10 },
      { day: today, platform: "other", requests: 1 },
      { day: today, platform: "web", requests: 1 },
    ]);
    // What the whole row holds: nobody and nothing of the phone.
    const whole = JSON.stringify(await stored("statistics_requests"));
    for (const secret of [operator.id, "Pixel", "1.2.3", "203.0.113.7", "my own phone"]) {
      expect(whole).not.toContain(secret);
    }

    const { json } = await read("fortnight");
    expect(json.days).toEqual([
      {
        day: today,
        clubs: null,
        accounts: null,
        activePeople: null,
        logins: null,
        // One request from the web, and one from something else: under five.
        requests: { web: "few", ios: 10, android: 6, other: "few" },
      },
    ]);
    // The shares are of the numbers given, so the two under five cannot be worked out.
    expect(json.shares).toEqual({ web: 0, ios: 63, android: 38, other: 0 });
  });

  it("never give a number under five, nor a sum to work it out from", async () => {
    await t.query(
      "admin",
      `INSERT INTO ops.statistics_counts (day, clubs, accounts, active_people, logins) VALUES
         ((now() AT TIME ZONE 'UTC')::date - 2, 4, 5, 0, NULL),
         ((now() AT TIME ZONE 'UTC')::date - 1, 5, 120, 3, 17)`,
    );
    const { json } = await read("quarter");
    const counted = json.days.filter((d) => d.clubs !== null);
    expect(
      counted.map(({ clubs, accounts, activePeople, logins }) => [
        clubs,
        accounts,
        activePeople,
        logins,
      ]),
    ).toEqual([
      ["few", 5, "few", null],
      [5, 120, "few", 17],
    ]);
    // No number 0–4 is anywhere among the numbers of people, clubs and requests.
    const numbers = json.days.flatMap((d: StatisticsDay) => [
      d.clubs,
      d.accounts,
      d.activePeople,
      d.logins,
      ...Object.values(d.requests),
    ]);
    expect(numbers.filter((n) => typeof n === "number" && n < 5)).toEqual([]);
    expect(JSON.stringify(json.days)).not.toMatch(
      /"(clubs|accounts|activePeople|logins|web|ios|android|other)":[0-4][,}]/,
    );
    expect(shares([])).toBeNull();
  });

  it("give the server's figures by period, and say whose they are", async () => {
    await t.query(
      "admin",
      `INSERT INTO ops.statistics_samples (sampled_at, source, seconds, cpu_percent, load, cores,
         memory_total_bytes, memory_available_bytes, disk_total_bytes, disk_free_bytes,
         network_in_bytes, network_out_bytes)
       VALUES (date_bin('5 minutes', now(), '2000-01-01') - interval '5 minutes', 'host', 300, 20, 0.5, 4,
           8000000000, 5000000000, 100000000000, 40000000000, 3000, 9000),
         (date_bin('5 minutes', now(), '2000-01-01'), 'worker', 300, 60, 2.5, 4,
           8000000000, 3000000000, 100000000000, 39000000000, NULL, NULL);
       INSERT INTO ops.statistics_hours (hour, samples, host_samples, seconds, cpu_percent,
         cpu_percent_max, load, memory_total_bytes, memory_available_bytes, disk_total_bytes,
         disk_free_bytes, network_in_bytes, network_out_bytes)
       VALUES (date_trunc('hour', now()) - interval '2 hours', 12, 12, 3600, 10, 80, 0.4,
           8000000000, 4000000000, 100000000000, 41000000000, 36000, 72000),
         (date_trunc('hour', now()) - interval '40 days', 12, 6, 3600, 30, 50, 0.4,
           8000000000, 2000000000, 100000000000, 50000000000, NULL, NULL);
       INSERT INTO ops.statistics_days (day, samples, host_samples, seconds, cpu_percent,
         cpu_percent_max, load, memory_total_bytes, memory_available_bytes, disk_total_bytes,
         disk_free_bytes, network_in_bytes, network_out_bytes)
       VALUES ((now() AT TIME ZONE 'UTC')::date - 400, 288, 288, 86400, 15, 90, 0.4,
           8000000000, 1000000000, 100000000000, 60000000000, 1000000, 2000000)`,
    );
    const day = (await read("day")).json;
    expect(day.now).toMatchObject({
      source: "worker",
      cpuPercent: 60,
      cores: 4,
      memoryAvailableBytes: 3_000_000_000,
      diskFreeBytes: 39_000_000_000,
    });
    expect(day.hostReportedAt).toBe(day.server[0]!.at);
    expect(day.server.map((p) => [p.source, p.cpuPercent, p.networkInBytes])).toEqual([
      ["host", 20, 3000],
      ["worker", 60, null],
    ]);
    const fortnight = (await read("fortnight")).json;
    expect(fortnight.server).toHaveLength(1);
    expect(fortnight.server[0]).toMatchObject({
      source: "host",
      seconds: 3600,
      cpuPercent: 10,
      cpuPercentMax: 80,
      networkOutBytes: 72_000,
    });
    const quarter = (await read("quarter")).json;
    expect(quarter.server.map((p) => [p.source, p.memoryAvailableBytes, p.networkInBytes])).toEqual(
      [
        ["worker", 2_000_000_000, null],
        ["host", 4_000_000_000, 36_000],
      ],
    );
    const years = (await read("years")).json;
    expect(years.server).toHaveLength(1);
    expect(years.server[0]).toMatchObject({ source: "host", cpuPercentMax: 90, seconds: 86_400 });
    // A figure older than a quarter of an hour is not "now".
    await t.query(
      "admin",
      "UPDATE ops.statistics_samples SET sampled_at = sampled_at - interval '1 hour'",
    );
    expect((await read("day")).json.now).toBeNull();
  });
});
