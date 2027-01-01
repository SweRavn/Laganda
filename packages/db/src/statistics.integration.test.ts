// SPDX-License-Identifier: AGPL-3.0-only
// Statistics for the operator (P3.48, ADR 0109 point 2): nothing that is
// stored can be tied to a person or a club. Every table whose name begins
// with ops.statistics_ may hold times, days, numbers and a word from a closed
// list, and nothing else: no ID, no address, no free text, no document, and no
// reference to another table. Part B's functions and controls are two long
// lists that the API holds (apps/api/src/modules/statistics/use-names.ts) and
// not the database: here a format stands in for them, in which no ID, number,
// address or name of a person can be written, and the API's own test shows
// that nothing outside the lists is stored.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase, type TestDatabase } from "./testing/index.ts";

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t?.drop();
});

const NUMBERS = ["smallint", "integer", "bigint", "real", "double precision", "numeric"];
const TIMES = ["date", "timestamp with time zone"];
/** Columns of text, each with the only words it may hold. */
const WORDS: Record<string, string[]> = {
  "statistics_samples.source": ["host", "worker"],
  "statistics_requests.platform": ["web", "ios", "android", "other"],
  "statistics_use.platform": ["web", "ios", "android"],
  "statistics_presses.platform": ["web", "ios", "android"],
};
/** Columns of text held to a format: small letters in words, at most 60 of them. */
const NAMES = ["statistics_use.topic", "statistics_presses.topic", "statistics_presses.control"];
/** What must never fit in one. */
const NOT_NAMES = [
  "00000000-0000-7000-8000-000000000001",
  "019b0000000070008000000000000001",
  "person.019b0000-0000-7000-8000-000000000001",
  "20140312-1234",
  "0701234567",
  "chat.room2",
  "maja@example.org",
  "maja.lind@example.org",
  "Maja Lind",
  "maja lind",
  "https://example.org/a",
  "/clubs/riverside/members",
  "203.0.113.7",
  "a.b.c",
  "-a",
  "a-",
  "a--b",
  "",
  `${"a".repeat(30)}.${"b".repeat(30)}`,
  "chat.mine\n",
];

describe("the statistics' tables", () => {
  it("hold times, numbers and words from a closed list, and nothing else", async () => {
    const { rows } = await t.query<{ table: string; column: string; type: string }>(
      "admin",
      `SELECT table_name AS table, column_name AS column, data_type AS type
       FROM information_schema.columns
       WHERE table_schema = 'ops' AND table_name LIKE 'statistics\\_%' ORDER BY 1, 2`,
    );
    expect(new Set(rows.map((r) => r.table))).toEqual(
      new Set([
        "statistics_samples",
        "statistics_hours",
        "statistics_days",
        "statistics_counts",
        "statistics_requests",
        "statistics_use",
        "statistics_presses",
      ]),
    );
    for (const { table, column, type } of rows) {
      const name = `${table}.${column}`;
      if (type === "text") {
        expect([...Object.keys(WORDS), ...NAMES], name).toContain(name);
        continue;
      }
      expect([...NUMBERS, ...TIMES], `${name} is ${type}`).toContain(type);
      // A number is a sum or a measurement, never somebody's number.
      expect(column, name).not.toMatch(/(^|_)(id|person|club|group|account|member|device|ip)(_|$)/);
    }
  });

  it("let a word be only one of its list", async () => {
    for (const [name, words] of Object.entries(WORDS)) {
      const [table, column] = name.split(".") as [string, string];
      const { rows } = await t.query<{ check: string }>(
        "admin",
        `SELECT pg_get_constraintdef(c.oid) AS check FROM pg_constraint c
         WHERE c.conrelid = ('ops.' || $1)::regclass AND c.contype = 'c'
           AND pg_get_constraintdef(c.oid) LIKE '%' || $2 || '%'`,
        [table, column],
      );
      expect(rows, name).toHaveLength(1);
      const allowed = [...rows[0]!.check.matchAll(/'([^']*)'/g)].map((m) => m[1]);
      expect(allowed.sort(), name).toEqual([...words].sort());
    }
  });

  it("let a function or a control be small letters in words only", async () => {
    const insert = (name: string, value: string) => {
      const [table, column] = name.split(".");
      const row: Record<string, string> = {
        day: "2027-01-01",
        platform: "web",
        topic: "chat.mine",
        ...(table === "statistics_presses" ? { control: "chat-send" } : {}),
        times: "1",
        [column!]: value,
      };
      const columns = Object.keys(row);
      return t.query(
        "admin",
        `INSERT INTO ops.${table} (${columns.join(", ")})
         VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
        Object.values(row),
      );
    };
    for (const name of NAMES) {
      for (const value of NOT_NAMES) {
        await expect(insert(name, value), `${name}: ${value}`).rejects.toThrow(/check constraint/);
      }
    }
    // A word without its function, and a function where a control belongs.
    await expect(insert("statistics_use.topic", "chat")).rejects.toThrow(/check constraint/);
    await expect(insert("statistics_presses.control", "chat.mine")).rejects.toThrow(
      /check constraint/,
    );
    await insert("statistics_use.topic", "account.second-factor");
    await insert("statistics_presses.control", "other");
  });

  it("point at no other table, and no other table points at them", async () => {
    const { rows } = await t.query(
      "admin",
      `SELECT conname FROM pg_constraint c
       JOIN pg_class r ON r.oid IN (c.conrelid, c.confrelid)
       JOIN pg_namespace n ON n.oid = r.relnamespace
       WHERE c.contype = 'f' AND n.nspname = 'ops' AND r.relname LIKE 'statistics\\_%'`,
    );
    expect(rows).toEqual([]);
  });

  it("are read by operators with `maintenance` and written by the system only", async () => {
    const { rows } = await t.query<{ table: string; policy: string; rule: string }>(
      "admin",
      `SELECT c.relname AS table, p.polname AS policy,
         coalesce(pg_get_expr(p.polqual, p.polrelid), '') AS rule
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       LEFT JOIN pg_policy p ON p.polrelid = c.oid
       WHERE n.nspname = 'ops' AND c.relname LIKE 'statistics\\_%' AND c.relkind = 'r'
         AND c.relrowsecurity ORDER BY 1, 2`,
    );
    expect(rows).toHaveLength(14);
    for (const row of rows) {
      if (row.policy === "system_write") expect(row.rule).toBe("app.is_system()");
      else {
        expect(row.policy).toBe("operator_read");
        expect(row.rule).toContain("has_operator_capability('maintenance'");
      }
    }
  });

  it("take the host's figures as numbers within bounds, and nothing else from it", async () => {
    const session = await t.connect("admin");
    try {
      await session.query("SET SESSION AUTHORIZATION laganda_host");
      // The role has the function and no table.
      await expect(session.query("SELECT * FROM ops.statistics_samples")).rejects.toThrow(
        /permission denied/,
      );
      await session.query("SELECT ops.host_figures($1)", [
        JSON.stringify({
          seconds: 300,
          cpuPercent: 30,
          load: 1.5,
          cores: 4,
          memoryTotalBytes: 16_000_000_000,
          memoryAvailableBytes: 6_000_000_000,
          diskTotalBytes: 200_000_000_000,
          diskFreeBytes: "a lot",
          networkInBytes: 4000,
          networkOutBytes: -1,
          person: "00000000-0000-7000-8000-000000000001",
        }),
      ]);
      // Within the same five minutes: one row, with both added together.
      await session.query("SELECT ops.host_figures($1)", [
        JSON.stringify({
          seconds: 100,
          cpuPercent: 70,
          networkInBytes: 1000,
          networkOutBytes: 500,
        }),
      ]);
      // Nothing for what is no figure at all.
      await session.query("SELECT ops.host_figures($1)", [JSON.stringify({ seconds: "x" })]);
      await session.query("SELECT ops.host_figures('[]')");
    } finally {
      await session.end();
    }
    const { rows } = await t.query(
      "admin",
      `SELECT source, seconds, cpu_percent::float8 AS cpu, network_in_bytes::int AS "in",
         network_out_bytes::int AS out, disk_free_bytes AS free, memory_total_bytes::float8 AS memory
       FROM ops.statistics_samples`,
    );
    expect(rows).toEqual([
      { source: "host", seconds: 400, cpu: 40, in: 5000, out: 500, free: null, memory: null },
    ]);
  });
});
