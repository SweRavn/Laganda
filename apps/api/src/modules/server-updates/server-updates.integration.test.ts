// SPDX-License-Identifier: AGPL-3.0-only
// Updates of the server (P3.26 part E, ADR 0084): who may ask, what is asked
// for, that two presses are one, and what the host's database role can do.

import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type { MeResponse, ServerUpdateRequest, ServerUpdates } from "@laganda/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { buildPerson, type BuiltPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

let t: TestDatabase;
let app: TestApp;
let operator: BuiltPerson;
let volunteer: BuiltPerson;

const start = (env: Record<string, string> = {}) =>
  createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    BILLING_ENABLED: "false",
    APP_VERSION: "v1.0.0",
    ...NO_RATE_LIMITS,
    ...env,
  });

beforeAll(async () => {
  t = await createTestDatabase();
  const s = createCoreServices(t.db);
  app = await start();
  operator = await buildPerson(s);
  await addOperator(t, operator.id, { label: "Drift" });
  volunteer = await buildPerson(s);
  await addOperator(t, volunteer.id, {
    label: "Support",
    capabilities: ["support"],
    agreementSignedOn: "2026-12-01",
  });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});
beforeEach(async () => {
  await t.query("admin", "DELETE FROM ops.requests");
  await t.query("admin", "DELETE FROM ops.server_updates");
  await t.query("admin", "DELETE FROM ops.host_state");
  await t.query("admin", "DELETE FROM outbox.events WHERE type = 'platform.server.updated'");
});

/** As the host's service: its own role, in a session of its own. */
async function host<R extends object>(text: string, values: unknown[] = []): Promise<R[]> {
  const session = await t.connect("admin");
  try {
    await session.query("SET SESSION AUTHORIZATION laganda_host");
    return (await session.query(text, values)).rows as R[];
  } finally {
    await session.end();
  }
}
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const release = (version: string, more: object = {}) => ({
  version,
  releasedAt: daysAgo(9),
  notes: "What is new",
  migrations: 2,
  large: false,
  signed: true,
  testedSince: daysAgo(8),
  ...more,
});
const RELEASES = [
  release("v1.3.0", { signed: false }),
  release("v1.2.0", { testedSince: daysAgo(2) }),
  release("v1.1.1", { testedSince: null }),
  release("v1.1.0"),
];
const report = (more: object = {}) =>
  host("SELECT ops.host_report($1)", [
    JSON.stringify({ onHold: false, version: "v1.0.0", releases: RELEASES, updates: [], ...more }),
  ]);

async function call(
  method: "GET" | "POST",
  url: string,
  body?: object,
  {
    by = operator.id,
    on = app,
    ...token
  }: Record<string, unknown> & { by?: string; on?: TestApp } = {},
) {
  return on.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(by, { mfa: true, ...token })}` },
      ...(body ? { payload: body } : {}),
    });
}
const reason = "The new version for the season";
const ask = (body: object, options = {}) =>
  call("POST", "/ops/server-updates", { reason, ...body }, options);
const read = async () => (await call("GET", "/ops/server-updates")).json<ServerUpdates>();

describe("the page", () => {
  it("says when the host is not there, and when it has gone silent", async () => {
    expect(await read()).toMatchObject({
      host: { answers: false, onHold: false, reportedAt: null },
      server: { version: "v1.0.0", updatedAt: null, last: null },
      testServer: null,
      releases: [],
      request: null,
    });
    await report();
    expect((await read()).host.answers).toBe(true);
    await t.query("admin", "UPDATE ops.host_state SET reported_at = now() - interval '11 minutes'");
    expect((await read()).host.answers).toBe(false);
  });

  it("shows both servers and what can be asked for", async () => {
    const [ok, back] = [daysAgo(3), daysAgo(0.5)];
    await report({
      testServer: {
        checkedAt: daysAgo(0),
        answers: true,
        version: "sha-0123456789ab",
        updatedAt: ok,
      },
      updates: [
        { server: "this", finishedAt: ok, from: "v0.9.0", version: "v1.0.0", result: "ok" },
        {
          server: "this",
          finishedAt: back,
          version: "v1.1.0",
          result: "rolled_back",
          detail: "no answer",
        },
        { server: "test", finishedAt: ok, version: "sha-0123456789ab", result: "ok" },
      ],
    });
    const page = await read();
    expect(page.server).toEqual({
      version: "v1.0.0",
      followsMain: false,
      updatedAt: ok,
      last: { version: "v1.1.0", result: "rolled_back", finishedAt: back, detail: "no answer" },
    });
    expect(page.testServer).toMatchObject({ answers: true, version: "sha-0123456789ab" });
    expect(page.releases.map((r) => [r.version, r.status])).toEqual([
      ["v1.3.0", "unsigned"],
      ["v1.2.0", "testing"],
      ["v1.1.1", "testing"],
      ["v1.1.0", "ready"],
    ]);
    expect(page.releases[2]!.readyFrom).toBeNull();

    // The test server has stopped answering: what it ran last is kept.
    await report({ testServer: { checkedAt: daysAgo(0), answers: false } });
    expect((await read()).testServer).toMatchObject({
      answers: false,
      version: "sha-0123456789ab",
    });
  });
});

describe("asking for an update", () => {
  it("writes one request with who and why, however many times one presses", async () => {
    await report();
    const [first, second] = await Promise.all([
      ask({ version: "v1.1.0" }),
      ask({ version: "v1.1.0" }),
    ]);
    expect(first.statusCode, first.body).toBe(200);
    expect(second.statusCode, second.body).toBe(200);
    const request = first.json<ServerUpdateRequest>();
    expect(second.json<ServerUpdateRequest>().id).toBe(request.id);
    expect(request).toMatchObject({ version: "v1.1.0", urgent: false, state: "waiting" });
    // Another version while one is open.
    const other = await ask({ version: "v1.2.0", urgent: true });
    expect(other.json()).toMatchObject({ status: 409, detail: "server_update_under_way" });

    const { rows } = await t.query(
      "admin",
      `SELECT a.operator_person_id AS who, a.reason,
         (SELECT count(*)::int FROM audit.events e WHERE e.action = a.action
          AND e.resource_id = a.resource_id AND e.actor_person_id = a.operator_person_id) AS events
       FROM ops.operator_actions a WHERE a.resource_id = $1`,
      [request.id],
    );
    expect(rows).toEqual([{ who: operator.id, reason, events: 1 }]);
    expect(await host("SELECT * FROM ops.host_request()")).toEqual([
      { id: request.id, version: "v1.1.0", urgent: false, state: "waiting" },
    ]);
  });

  it("is refused for what is not offered", async () => {
    const refusal = async (body: object) => (await ask(body)).json<{ detail: string }>().detail;
    expect(await refusal({ version: "v1.1.0" })).toBe("server_updates_silent");
    await report({ onHold: true });
    expect(await refusal({ version: "v1.1.0" })).toBe("server_updates_on_hold");
    await report();
    expect(await refusal({ version: "v9.9.9" })).toBe("server_update_not_offered");
    expect(await refusal({ version: "v1.3.0", urgent: true })).toBe("server_update_not_offered");
    expect(await refusal({ version: "v1.2.0" })).toBe("server_update_not_tested");
    expect((await ask({ version: "v1.2.0", urgent: true, reason: "" })).statusCode).toBe(400);
    for (const version of ["main", "v1.1.0; id", "v1.1.0\n", "--build", "sha-0123456789ab"]) {
      expect((await ask({ version })).statusCode, version).toBe(400);
    }
    const urgent = await ask({ version: "v1.2.0", urgent: true });
    expect(urgent.json()).toMatchObject({ version: "v1.2.0", urgent: true });
  });

  it("carries a passkey's yes to the host, which alone knows whether it holds", async () => {
    const approval = {
      credentialId: "aWQ",
      authenticatorData: "YXV0aA",
      clientData: "Y2xpZW50",
      signature: "c2ln",
      time: "2027-01-01T10:00:00Z",
    };
    const key = {
      name: "Phone",
      addedAt: "2027-01-01T09:00:00Z",
      id: "aWQ",
      fingerprint: "0123 4567 89ab cdef",
    };
    const version = "v1.1.0";
    const carried = (id: string) =>
      host<{ approval: object | null }>("SELECT ops.host_approval($1) AS approval", [id]);

    // A host that does not ask for it, or is older than this: as before.
    await report();
    expect((await read()).approval).toEqual({ on: false, keys: [] });
    const without = (await ask({ version, approval })).json<ServerUpdateRequest>();
    expect(await carried(without.id)).toEqual([{ approval: null }]);
    await host("SELECT ops.host_progress($1, 'refused', NULL, 'on_hold')", [without.id]);

    await report({
      approval: { on: true, keys: [key] },
      releases: [release(version, { commit: "ab".repeat(20) })],
    });
    const page = await read();
    expect(page.approval).toEqual({ on: true, keys: [key] });
    expect(page.releases[0]?.commit).toBe("ab".repeat(20));
    const refused = await ask({ version });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ detail: "server_update_not_approved" });
    for (const wrong of [
      {},
      { ...approval, time: "now" },
      { ...approval, signature: "a b" },
      { ...approval, clientData: "a".repeat(3001) },
      { ...approval, more: "x" },
    ]) {
      expect((await ask({ version, approval: wrong })).statusCode).toBe(400);
    }
    const { id } = (await ask({ version, approval })).json<ServerUpdateRequest>();
    expect(await carried(id)).toEqual([{ approval }]);
    await host("SELECT ops.host_progress($1, 'refused', NULL, 'not_approved')", [id]);
    expect((await read()).request).toMatchObject({ state: "refused", refusal: "not_approved" });
    // Over: it is handed out no more.
    expect(await carried(id)).toEqual([{ approval: null }]);
  });

  it("needs the capability, a second factor and a recent login", async () => {
    await report();
    const version = "v1.1.0";
    expect((await ask({ version }, { by: volunteer.id })).statusCode).toBe(403);
    expect(
      (await call("GET", "/ops/server-updates", undefined, { by: volunteer.id })).statusCode,
    ).toBe(403);
    expect((await ask({ version }, { mfa: false })).statusCode).toBe(403);
    const late = await ask({ version }, { authAgeSeconds: 3 * 3600 });
    expect(late.statusCode).toBe(403);
    expect(late.body).toContain("reauthentication");
    expect(await host("SELECT * FROM ops.host_request()")).toEqual([]);
    const me = async (by: string) =>
      (await call("GET", "/me", undefined, { by })).json<MeResponse>().operatorCapabilities;
    expect(await me(operator.id)).toContain("maintenance");
    expect(await me(volunteer.id)).toEqual(["support"]);
  });
});

describe("the host's role", () => {
  it("has three functions and nothing else", async () => {
    for (const table of [
      "ops.requests",
      "ops.operator_actions",
      "ops.host_state",
      "public.people",
      "outbox.events",
      "audit.events",
    ]) {
      await expect(host(`SELECT 1 FROM ${table}`), table).rejects.toThrow(/permission denied/);
    }
    await expect(host("INSERT INTO ops.requests (version) VALUES ('v1.1.0')")).rejects.toThrow(
      /permission denied/,
    );
  });

  it("carries a request through, and never opens one that is over", async () => {
    await report();
    const { id } = (await ask({ version: "v1.1.0" })).json<ServerUpdateRequest>();
    const step = (state: string, name: string | null = null, refusal: string | null = null) =>
      host("SELECT ops.host_progress($1, $2, $3, $4)", [id, state, name, refusal]);
    await step("running", "images");
    expect((await read()).request).toMatchObject({ state: "running", step: "images" });
    await step("rolled_back");
    expect((await read()).request).toMatchObject({ state: "rolled_back", step: "images" });
    await step("running", "checking");
    expect((await read()).request!.state).toBe("rolled_back");
    // The next one can be asked for.
    expect((await ask({ version: "v1.1.0" })).json<ServerUpdateRequest>().id).not.toBe(id);
  });

  it("is not shown a request without a reason, or one nobody fetched within an hour", async () => {
    await report();
    await t.query("admin", "INSERT INTO ops.requests (version) VALUES ('v1.1.0')");
    expect(await host("SELECT * FROM ops.host_request()")).toEqual([]);
    await t.query("admin", "DELETE FROM ops.requests");
    await ask({ version: "v1.1.0" });
    await t.query("admin", "UPDATE ops.requests SET created_at = now() - interval '61 minutes'");
    expect(await host("SELECT * FROM ops.host_request()")).toEqual([]);
    expect((await read()).request!.state).toBe("expired");
  });

  it("tells of each update once, and not of old ones", async () => {
    const updates = [
      { server: "this", finishedAt: daysAgo(0.01), version: "v1.0.0", result: "ok" },
      { server: "test", finishedAt: daysAgo(0.02), version: "sha-0123456789ab", result: "failed" },
      { server: "this", finishedAt: daysAgo(4), version: "v0.9.0", result: "ok" },
    ];
    await report({ updates });
    await report({ updates });
    const { rows } = await t.query<{ payload: object }>(
      "admin",
      "SELECT payload FROM outbox.events WHERE type = 'platform.server.updated'",
    );
    expect(rows).toHaveLength(2);
    expect(Object.keys(rows[0]!.payload)).toEqual(["updateId"]);
  });

  it("the app's own role cannot say how an update went", async () => {
    await expect(
      t.query("app", "UPDATE ops.requests SET state = 'ok', finished_at = now()"),
    ).rejects.toThrow(/permission denied/);
    await expect(t.query("app", "SELECT ops.host_report('{}')")).rejects.toThrow(
      /permission denied/,
    );
  });
});

it("a test server says what it runs, to anybody; every other server says nothing", async () => {
  const get = (on: TestApp) =>
    on.app.getHttpAdapter().getInstance().inject({ url: "/api/v1/meta/test-server" });
  expect((await get(app)).statusCode).toBe(404);
  await report({
    updates: [
      {
        server: "this",
        finishedAt: daysAgo(1),
        version: "sha-0123456789ab",
        result: "failed",
        detail: "disk",
      },
    ],
  });
  const test = await start({
    TEST_SERVER: "true",
    MAIL_ALLOWED_RECIPIENTS: "tester@example.test",
    APP_VERSION: "sha-ba9876543210",
  });
  try {
    const res = await get(test);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({
      version: "sha-ba9876543210",
      updatedAt: null,
      last: { version: "sha-0123456789ab", result: "failed" },
    });
    // Why it failed is for the operators.
    expect(res.body).not.toContain("disk");
    // It follows main by itself.
    const asked = await ask({ version: "v1.1.0" }, { on: test });
    expect(asked.json()).toMatchObject({ detail: "server_update_not_offered" });
  } finally {
    await test.close();
  }
});

it("a test server that lies cannot fill the operators' inboxes", async () => {
  const told = async () =>
    Number(
      (
        await t.query<{ n: string }>(
          "admin",
          "SELECT count(*) AS n FROM outbox.events WHERE type = 'platform.server.updated'",
        )
      ).rows[0]!.n,
    );
  const before = await told();
  for (let i = 1; i <= 20; i += 1)
    await report({
      updates: [
        {
          server: "test",
          finishedAt: new Date(Date.now() - i * 1000).toISOString(),
          version: "sha-0123456789ab",
          result: "failed",
        },
      ],
    });
  const after = (await told()) - before;
  expect(after).toBeGreaterThan(0);
  expect(after).toBeLessThanOrEqual(12);
});
