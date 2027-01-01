// SPDX-License-Identifier: AGPL-3.0-only
// Statistics for the operator (P3.48, ADR 0109): read with `maintenance` and a
// second factor only; a number under five is never in the answer, nor to be
// worked out from it; the API's own counting costs a request nothing and stores
// a day, a platform and a sum. Part B: what the web and the app send holds
// nothing of who, where or what somebody wrote, and is kept as sums per day of
// names that the API knows itself; off, nothing is counted.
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
import { takeUse } from "./use-counts.ts";
import { USE_TOPICS } from "./use-names.ts";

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
          UNION ALL SELECT 1 FROM ops.statistics_requests UNION ALL SELECT 1 FROM ops.statistics_use
          UNION ALL SELECT 1 FROM ops.statistics_presses`)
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

describe("statistics of use (part B)", () => {
  const today = new Date().toISOString().slice(0, 10);
  const press = { topic: "chat.room", control: "chat-send", times: 1 };
  const nothing = { opened: [], presses: [] };
  async function send(
    body: unknown,
    { platform = "web", to = app, person = other, headers = {} } = {},
  ): Promise<{ status: number; text: string }> {
    const res = await to.app
      .getHttpAdapter()
      .getInstance()
      .inject({
        method: "POST",
        url: "/api/v1/statistics/use",
        headers: {
          authorization: `Bearer ${await devToken(person.id)}`,
          "x-client-platform": platform,
          ...headers,
        },
        payload: body as object,
      });
    return { status: res.statusCode, text: res.body };
  }
  const rows = async () => ({
    opened: (
      await t.query(
        "admin",
        `SELECT day::text AS day, platform, topic, times::int AS times FROM ops.statistics_use
         ORDER BY day, platform, topic`,
      )
    ).rows,
    presses: (
      await t.query(
        "admin",
        `SELECT day::text AS day, platform, topic, control, times::int AS times
         FROM ops.statistics_presses ORDER BY day, platform, topic, control`,
      )
    ).rows,
  });
  const fresh = async () => {
    takeUse();
    await t.query("admin", "DELETE FROM ops.statistics_use");
    await t.query("admin", "DELETE FROM ops.statistics_presses");
  };

  it("is taken from whoever is logged in, in memory, and stored as sums of known names", async () => {
    await fresh();
    takeRequestCounts();
    const anonymous = await app.app.getHttpAdapter().getInstance().inject({
      method: "POST",
      url: "/api/v1/statistics/use",
      payload: nothing,
    });
    expect(anonymous.statusCode).toBe(401);

    const both = { opened: [{ topic: "chat.room", times: 2 }], presses: [press] };
    expect(await send(both)).toEqual({ status: 204, text: "" });
    expect((await send(both, { person: operator })).status).toBe(204);
    // A name that no page or control of ours has: the function is dropped, the control is "other".
    const made = {
      opened: [{ topic: "maja.lind", times: 3 }],
      presses: [
        { topic: "maja.lind", control: "chat-send", times: 1 },
        { ...press, control: "call-maja-lind" },
      ],
    };
    expect((await send(made, { platform: "ios" })).status).toBe(204);
    // The operators' own pages are not counted, nor anything but the web and the app.
    await send({ ...nothing, opened: [{ topic: "ops.statistics", times: 1 }] });
    await send(both, { platform: "curl" });
    expect(await rows()).toEqual(nothing);

    const service = app.app.get(StatisticsService);
    await service.flush();
    // Another API process adds to the same rows.
    await send({ ...nothing, opened: [{ topic: "chat.room", times: 1 }] });
    await service.flush();
    expect(await rows()).toEqual({
      opened: [{ day: today, platform: "web", topic: "chat.room", times: 5 }],
      presses: [
        { day: today, platform: "ios", topic: "chat.room", control: "other", times: 1 },
        { day: today, platform: "web", topic: "chat.room", control: "chat-send", times: 2 },
      ],
    });
    // Its own calls do not move the shares of web, iPhone and Android.
    const counted = (
      await t.query(
        "admin",
        "SELECT 1 FROM ops.statistics_requests WHERE platform = 'ios' AND day = $1 AND requests > 1000",
        [today],
      )
    ).rows;
    expect(counted).toEqual([]);
    expect(takeRequestCounts()).toEqual([]);
  });

  it("refuses anything that could say who, where or when", async () => {
    await fresh();
    const opened = { topic: "chat.mine", times: 1 };
    const id = operator.id;
    for (const body of [
      { ...nothing, personId: id },
      { ...nothing, clubId: id, at: new Date().toISOString() },
      { ...nothing, page: "/clubs/riverside/members" },
      { opened: [{ ...opened, personId: id }], presses: [] },
      { opened: [{ ...opened, topic: id }], presses: [] },
      { opened: [{ ...opened, topic: `chat.${id}` }], presses: [] },
      { opened: [{ ...opened, topic: "maja@example.org" }], presses: [] },
      { opened: [], presses: [{ ...press, control: "maja@example.org" }] },
      { opened: [], presses: [{ ...press, control: `row-${id}` }] },
      { opened: [], presses: [{ ...press, control: "0701234567" }] },
      { opened: [], presses: [{ ...press, control: "Ring Maja" }] },
      { opened: [], presses: [{ ...press, text: "Ring Maja" }] },
      // Nor numbers that nobody can have made in a minute.
      { opened: [{ ...opened, times: 31 }], presses: [] },
      { opened: [{ ...opened, times: 0 }], presses: [] },
      { opened: [{ ...opened, times: 1.5 }], presses: [] },
      { opened: Array.from({ length: 2 }, () => ({ ...opened, times: 20 })), presses: [] },
      { opened: [], presses: [{ ...press, times: 11 }] },
      { opened: [] },
      [],
    ]) {
      const answer = await send(body);
      expect(answer.status, JSON.stringify(body)).toBe(400);
      expect(answer.text).not.toContain("maja@example.org");
    }
    expect(takeUse()).toEqual(nothing);
  });

  it("gives whole fives, never a number under five nor a sum to work it out from", async () => {
    await fresh();
    await t.query(
      "admin",
      `INSERT INTO ops.statistics_use (day, platform, topic, times) VALUES
         ($1::date, 'web', 'chat.room', 12), ($1::date - 3, 'web', 'chat.room', 2),
         ($1::date, 'ios', 'chat.room', 4), ($1::date - 20, 'ios', 'chat.room', 2),
         ($1::date, 'web', 'chat.mine', 4), ($1::date, 'android', 'chat.mine', 9)`,
      [today],
    );
    await t.query(
      "admin",
      `INSERT INTO ops.statistics_presses (day, platform, topic, control, times) VALUES
         ($1::date, 'web', 'chat.room', 'chat-send', 3), ($1::date - 1, 'web', 'chat.room', 'chat-send', 4),
         ($1::date, 'ios', 'chat.room', 'chat-send', 4),
         -- Ten together, but under five on each: not shown at all.
         ($1::date, 'web', 'chat.mine', 'other', 4), ($1::date, 'ios', 'chat.mine', 'other', 3),
         ($1::date, 'android', 'chat.mine', 'other', 3)`,
      [today],
    );
    const use = (await read("fortnight")).json.use!;
    expect(use.functions.slice(0, 2)).toEqual([
      { topic: "chat.room", web: 10, ios: "few", android: "few" },
      { topic: "chat.mine", web: "few", ios: "few", android: 5 },
    ]);
    // Every function is there: opened four times and never look the same, and are in the order of their names.
    expect(use.functions).toHaveLength(USE_TOPICS.length);
    const rest = use.functions.slice(2);
    expect(rest.every((f) => f.web === "few" && f.ios === "few" && f.android === "few")).toBe(true);
    expect(rest.map((f) => f.topic)).toEqual(rest.map((f) => f.topic).sort());
    expect(use.presses).toEqual([
      { topic: "chat.room", control: "chat-send", web: 5, ios: "few", android: "few" },
    ]);
    // A longer period reaches five where a shorter one did not, in whole fives too.
    const quarter = (await read("quarter")).json.use!;
    expect(quarter.functions[0]).toEqual({ topic: "chat.room", web: 10, ios: 5, android: "few" });
    for (const period of ["fortnight", "quarter", "years"]) {
      const numbers = JSON.stringify((await read(period)).json.use).match(/:\d+/g) ?? [];
      expect(numbers.every((n) => Number(n.slice(1)) >= 5 && Number(n.slice(1)) % 5 === 0)).toBe(
        true,
      );
    }
  });

  it("takes no more from one account than its limit", async () => {
    await fresh();
    const answers = [];
    for (let i = 0; i < 31; i++) {
      answers.push((await send({ ...nothing, presses: [press] }, { person: operator })).status);
    }
    // Earlier tests have used some of the operator's minute.
    expect(answers[0]).toBe(204);
    expect(answers.at(-1)).toBe(429);
  });

  it("counts, stores and shows nothing while it is off, and answers as quietly", async () => {
    await fresh();
    const off = await createTestApp({
      NODE_ENV: "development",
      DATABASE_URL: t.url("app"),
      DEV_AUTH: "true",
      DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
      FEATURE_USE_STATISTICS: "false",
      ...NO_RATE_LIMITS,
    });
    try {
      const body = { opened: [{ topic: "chat.room", times: 1 }], presses: [press] };
      expect(await send(body, { to: off })).toEqual({ status: 204, text: "" });
      expect(takeUse()).toEqual(nothing);
      const get = async (url: string, person: BuiltPerson) =>
        (
          await off.app
            .getHttpAdapter()
            .getInstance()
            .inject({
              method: "GET",
              url,
              headers: { authorization: `Bearer ${await devToken(person.id, { mfa: true })}` },
            })
        ).json<{ use?: unknown; useStatistics?: boolean }>();
      expect((await get("/api/v1/me", other)).useStatistics).toBe(false);
      await t.query(
        "admin",
        "INSERT INTO ops.statistics_use (day, platform, topic, times) VALUES ($1, 'web', 'chat.room', 9)",
        [today],
      );
      expect((await get("/api/v1/ops/statistics", operator)).use).toBeNull();
      // Counted before it was turned off, and not yet stored: dropped.
      await send(body);
      await off.app.get(StatisticsService).flush();
      expect((await rows()).presses).toEqual([]);
      expect(takeUse()).toEqual(nothing);
    } finally {
      await off.close();
    }
  });
});
