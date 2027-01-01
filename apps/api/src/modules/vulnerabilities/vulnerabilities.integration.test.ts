// SPDX-License-Identifier: AGPL-3.0-only
// Known vulnerabilities for the operator (S.8, ADR 0111): read with
// `maintenance` and a second factor only; what may matter first and counted
// apart; a judgement with its reason, and one whose day has come; when the
// last look was and whether it got through; and nothing at the address when
// the watch is turned off.
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type { OpsVulnerabilities } from "@laganda/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { buildPerson, type BuiltPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

let t: TestDatabase;
let app: TestApp;
let operator: BuiltPerson;
/** Every capability but `maintenance`. */
let other: BuiltPerson;

const env = () => ({
  NODE_ENV: "development",
  DATABASE_URL: t.url("app"),
  DEV_AUTH: "true",
  DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
  ...NO_RATE_LIMITS,
});

beforeAll(async () => {
  t = await createTestDatabase();
  const s = createCoreServices(t.db);
  operator = await buildPerson(s);
  await addOperator(t, operator.id, { label: "Drift", capabilities: ["maintenance"] });
  other = await buildPerson(s);
  await addOperator(t, other.id, {
    label: "Annan",
    capabilities: ["support", "clubs", "messages", "billing", "operators", "features"],
  });
  app = await createTestApp(env());
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});
beforeEach(async () => {
  await t.query("admin", "TRUNCATE ops.vulnerabilities, ops.vulnerability_look");
});

async function read(query = "", { person = operator, mfa = true, to = app } = {}) {
  const res = await to.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method: "GET",
      url: `/api/v1/ops/vulnerabilities${query}`,
      headers: { authorization: `Bearer ${await devToken(person.id, { mfa })}` },
    });
  return { status: res.statusCode, json: res.json<OpsVulnerabilities>() };
}

/** What the worker's look leaves (its own test: the worker's vulnerabilities.integration.test.ts). */
const found = (
  advisory: string,
  library: string,
  severity: string,
  places: string,
  sort: number,
  more: { fixed?: string; judgement?: string; until?: number; aliases?: string } = {},
) =>
  t.query(
    "admin",
    `INSERT INTO ops.vulnerabilities (advisory, aliases, library, version, severity, places,
       summary, fixed_in, judgement, judged_until, sort)
     VALUES ($1, $2::text[], $3, '1.0.0', $4, $5::text[], 'About ' || $3, $6, $7,
       (now() AT TIME ZONE 'UTC')::date + $8::int, $9)`,
    [
      advisory,
      more.aliases ?? "{}",
      library,
      severity,
      places,
      more.fixed ?? null,
      more.judgement ?? null,
      more.until ?? null,
      sort,
    ],
  );
const looked = (failure: string | null, succeeded = true) =>
  t.query(
    "admin",
    `INSERT INTO ops.vulnerability_look (one, looked_at, succeeded_at, failure, advisories, libraries)
     VALUES (true, '2027-01-02T01:43:00Z', $1, $2, $3, $4)`,
    [
      succeeded ? "2027-01-01T01:43:00Z" : null,
      failure,
      succeeded ? 235_096 : null,
      succeeded ? 1596 : null,
    ],
  );

describe("known vulnerabilities for the operator", () => {
  it("are nobody's without `maintenance` or a second factor", async () => {
    expect((await read("", { person: other })).status).toBe(403);
    expect((await read("", { mfa: false })).status).toBe(403);
    expect((await read("?limit=0")).status).toBe(400);
    expect((await read("?cursor=x")).status).toBe(400);
  });

  it("says that nothing is known before the first look, and that the source has no list", async () => {
    expect(await read()).toEqual({
      status: 200,
      // The tests run from the source, which has no list of its libraries.
      json: { hasList: false, look: null, found: 0, matter: 0, items: [], nextCursor: null },
    });
  });

  it("gives what may matter first, each with its advisory, fix and judgement", async () => {
    await looked(null);
    await found("GHSA-low", "image-tool", "low", "{server}", 4);
    await found("GHSA-app", "app-widget", "critical", "{app}", 10);
    await found("GHSA-matters", "web-server", "high", "{server}", 1, {
      fixed: "1.0.1",
      aliases: "{CVE-2026-0001}",
    });
    await found("GHSA-judged", "template", "critical", "{server,app}", 0, {
      judgement: "template 1.0.0: only our own templates.",
      until: 30,
    });
    await found("GHSA-lapsed", "old-judged", "high", "{server}", 1, {
      judgement: "Looked at a year ago.",
      until: 0,
    });
    await found("GHSA-for-good", "parser", "high", "{server}", 1, { judgement: "Never reached." });
    await found("MAL-2026-1", "test-runner", "critical", "{tools}", 20);
    await found("GHSA-no-word", "no-word", "unknown", "{server}", 2);

    const { status, json } = await read();
    expect(status).toBe(200);
    expect(json.look).toEqual({
      lookedAt: "2027-01-02T01:43:00.000Z",
      succeededAt: "2027-01-01T01:43:00.000Z",
      failure: null,
      advisories: 235_096,
      libraries: 1596,
    });
    expect({ found: json.found, matter: json.matter, next: json.nextCursor }).toEqual({
      found: 8,
      matter: 3,
      next: null,
    });
    const day = (offset: number) =>
      new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    expect(
      json.items.map((v) => [v.advisory, v.severity, v.places.join("+"), v.mayMatter, v.judgement]),
    ).toEqual([
      // Judged harmless: never among what may matter, and the reason is there.
      [
        "GHSA-judged",
        "critical",
        "server+app",
        false,
        { reason: "template 1.0.0: only our own templates.", until: day(30), lapsed: false },
      ],
      ["GHSA-matters", "high", "server", true, null],
      // The day has come: it counts again, and says so.
      [
        "GHSA-lapsed",
        "high",
        "server",
        true,
        { reason: "Looked at a year ago.", until: day(0), lapsed: true },
      ],
      [
        "GHSA-for-good",
        "high",
        "server",
        false,
        { reason: "Never reached.", until: null, lapsed: false },
      ],
      ["GHSA-no-word", "unknown", "server", true, null],
      ["GHSA-low", "low", "server", false, null],
      ["GHSA-app", "critical", "app", false, null],
      ["MAL-2026-1", "critical", "tools", false, null],
    ]);
    expect(json.items[1]).toMatchObject({
      library: "web-server",
      version: "1.0.0",
      aliases: ["CVE-2026-0001"],
      summary: "About web-server",
      fixedIn: "1.0.1",
      link: "https://osv.dev/vulnerability/GHSA-matters",
    });
    expect(json.items[0]!.fixedIn).toBeNull();
  });

  it("gives the rest a page at a time, each once", async () => {
    await looked(null);
    for (let i = 0; i < 7; i += 1) {
      await found(`GHSA-${i}`, `library-${i}`, "moderate", "{server}", i < 3 ? 3 : 13);
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 4; page += 1) {
      const { json } = await read(`?limit=3${cursor ? `&cursor=${cursor}` : ""}`);
      expect(json.found).toBe(7);
      seen.push(...json.items.map((v) => v.advisory));
      cursor = json.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6].map((i) => `GHSA-${i}`));
    expect(cursor).toBeNull();
  });

  it("says when the last look failed, and keeps what the one before found", async () => {
    await looked("cut_off");
    await found("GHSA-matters", "web-server", "high", "{server}", 1);
    const { json } = await read();
    expect(json.look).toMatchObject({
      lookedAt: "2027-01-02T01:43:00.000Z",
      succeededAt: "2027-01-01T01:43:00.000Z",
      failure: "cut_off",
    });
    expect(json.items).toHaveLength(1);
    // No look has ever got through: nothing is known, which is not "nothing found".
    await t.query("admin", "TRUNCATE ops.vulnerabilities, ops.vulnerability_look");
    await looked("fetch", false);
    expect((await read()).json).toMatchObject({
      look: { succeededAt: null, failure: "fetch", advisories: null },
      found: 0,
      items: [],
    });
  });

  it("is not there when the watch is turned off, and the console says so", async () => {
    const overview = async (to: TestApp) =>
      (
        await to.app
          .getHttpAdapter()
          .getInstance()
          .inject({
            method: "GET",
            url: "/api/v1/ops/overview",
            headers: { authorization: `Bearer ${await devToken(operator.id, { mfa: true })}` },
          })
      ).json<{ vulnerabilityWatch?: boolean }>();
    expect((await overview(app)).vulnerabilityWatch).toBe(true);
    const off = await createTestApp({ ...env(), FEATURE_VULNERABILITY_WATCH: "false" });
    try {
      await found("GHSA-matters", "web-server", "high", "{server}", 1);
      expect((await read("", { to: off })).status).toBe(404);
      expect((await read("", { to: off, person: other })).status).toBe(403);
      expect((await overview(off)).vulnerabilityWatch).toBeUndefined();
    } finally {
      await off.close();
    }
  });
});
