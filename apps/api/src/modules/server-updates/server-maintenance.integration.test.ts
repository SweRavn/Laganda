// SPDX-License-Identifier: AGPL-3.0-only
// The rest of the server from the console (P3.26 part E2, ADR 0084): who may
// ask, what can be asked for and why not, that one thing happens at a time, and
// what the host's database role is shown.

import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import {
  MAINTENANCE_ACTIONS,
  type MaintenanceRequest,
  type ServerMaintenance,
  type ServerUpdates,
} from "@laganda/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { buildPerson, type BuiltPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

let t: TestDatabase;
let app: TestApp;
let operator: BuiltPerson;
let volunteer: BuiltPerson;

beforeAll(async () => {
  t = await createTestDatabase();
  const s = createCoreServices(t.db);
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    BILLING_ENABLED: "false",
    APP_VERSION: "v1.0.0",
    ...NO_RATE_LIMITS,
  });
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
  for (const table of ["requests", "server_updates", "host_state", "host_machine"]) {
    await t.query("admin", `DELETE FROM ops.${table}`);
  }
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
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const system = (more: object = {}) => ({
  name: "Ubuntu 24.04.1 LTS",
  part: "on",
  packages: { waiting: 7, security: 3, docker: 1, keptBack: 2, listsAt: ago(300) },
  restart: "needed",
  lastInstalledAt: ago(5000),
  bootedAt: ago(6000),
  byItself: { installs: true, restarts: false, restartsAt: null },
  restartBlockers: [],
  ...more,
});
const report = (more: object = {}) =>
  host("SELECT ops.host_machine_report($1)", [
    JSON.stringify({
      turnedOn: true,
      hold: "off",
      weekly: "on",
      weeklyNextAt: "2027-01-06T04:50:00Z",
      busy: null,
      system: system(),
      updates: [],
      ...more,
    }),
  ]);
const work = () =>
  host<{ id: string; action: string; state: string }>("SELECT * FROM ops.host_work()");
const progress = (
  id: string,
  state: string,
  step: string | null = null,
  refusal: string | null = null,
) => host("SELECT ops.host_progress($1, $2, $3, $4)", [id, state, step, refusal]);

async function call(
  method: "GET" | "POST",
  url: string,
  body?: object,
  { by = operator.id, ...token }: Record<string, unknown> & { by?: string } = {},
) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(by, { mfa: true, ...token })}` },
      ...(body ? { payload: body } : {}),
    });
}
const reason = "A security hole that is in the news";
const ask = (action: string, more: object = {}, options = {}) =>
  call("POST", "/ops/server-maintenance", { action, reason, ...more }, options);
const detail = async (action: string) => (await ask(action)).json<{ detail: string }>().detail;
const read = async () => (await call("GET", "/ops/server-maintenance")).json<ServerMaintenance>();
const blocks = async () =>
  Object.fromEntries(
    Object.entries((await read()).actions).map(([action, a]) => {
      expect(a.available).toBe(a.blockedBy === null);
      return [action, a.blockedBy];
    }),
  );

describe("the page", () => {
  it("says what the server needs, and what can be done about it", async () => {
    await report();
    const page = await read();
    expect(page).toMatchObject({
      host: { answers: true, turnedOn: true, busy: null },
      hold: "off",
      weekly: { state: "on", nextAt: "2027-01-06T04:50:00.000Z" },
      request: null,
      runs: [],
    });
    expect(page.system).toEqual(system(page.system!));
    expect(page.system!.packages).toMatchObject({ waiting: 7, security: 3, docker: 1 });
    expect(await blocks()).toEqual({
      refresh: null,
      weekly_on: "already",
      weekly_off: null,
      hold: null,
      release: "already",
      os_install: null,
      restart: null,
    });
  });

  it("says why something cannot be done, and the same to whoever asks anyway", async () => {
    const all = (why: string) => Object.fromEntries(MAINTENANCE_ACTIONS.map((a) => [a, why]));
    expect(await blocks()).toEqual(all("host_silent"));
    expect(await detail("refresh")).toBe("server_updates_silent");

    await report({ turnedOn: false });
    expect(await blocks()).toEqual(all("turned_off"));
    expect(await detail("hold")).toBe("server_maintenance_off");

    await report({ hold: "console", weekly: "off" });
    expect(await blocks()).toMatchObject({
      refresh: "on_hold",
      os_install: "on_hold",
      restart: "on_hold",
      hold: "already",
      release: null,
      weekly_on: null,
      weekly_off: "already",
    });
    expect(await detail("restart")).toBe("server_updates_on_hold");
    expect(await detail("hold")).toBe("server_maintenance_already");

    await report({ hold: "host", weekly: "not_installed" });
    expect(await blocks()).toMatchObject({
      release: "held_on_server",
      weekly_on: "weekly_not_installed",
      weekly_off: "weekly_not_installed",
    });
    expect(await detail("release")).toBe("server_hold_on_server");
    expect(await detail("weekly_on")).toBe("server_weekly_not_installed");

    await report({ system: null });
    expect(await blocks()).toMatchObject({ refresh: null, os_install: "system_not_supported" });
    await report({ system: system({ part: "off" }) });
    expect(await blocks()).toMatchObject({
      os_install: "system_part_off",
      restart: "system_part_off",
    });
    expect(await detail("os_install")).toBe("server_system_part_off");

    await report({ system: system({ bootedAt: ago(10) }) });
    expect(await blocks()).toMatchObject({ os_install: null, restart: "too_soon" });
    expect(await detail("restart")).toBe("server_restart_too_soon");
    await report({ system: system({ restartBlockers: ["packages_unfinished"] }) });
    expect(await blocks()).toMatchObject({ os_install: null, restart: "packages_unfinished" });
    expect(await detail("restart")).toBe("server_restart_unsafe");
    expect(await work()).toEqual([]);
  });

  it("does not fall over what a script of another version says", async () => {
    await report({ system: { name: "x" } });
    expect((await read()).system).toBeNull();
    await expect(report({ hold: "whatever" })).rejects.toThrow(/host_machine_hold/);
  });
});

describe("asking", () => {
  it("writes one request with who and why, and one thing happens at a time", async () => {
    await report();
    const [first, second] = await Promise.all([ask("os_install"), ask("os_install")]);
    expect(first.statusCode, first.body).toBe(200);
    expect(second.statusCode, second.body).toBe(200);
    const request = first.json<MaintenanceRequest>();
    expect(second.json<MaintenanceRequest>().id).toBe(request.id);
    expect(request).toMatchObject({ action: "os_install", version: null, state: "waiting" });
    expect(await detail("restart")).toBe("server_update_under_way");
    expect((await blocks()).restart).toBe("under_way");

    const { rows } = await t.query(
      "admin",
      `SELECT a.operator_person_id AS who, a.action, a.reason,
         (SELECT count(*)::int FROM audit.events e WHERE e.action = a.action
          AND e.resource_id = a.resource_id AND e.actor_person_id = a.operator_person_id) AS events
       FROM ops.operator_actions a WHERE a.resource_id = $1`,
      [request.id],
    );
    expect(rows).toEqual([
      { who: operator.id, action: "platform.maintenance.os_install", reason, events: 1 },
    ]);
    expect(await work()).toEqual([{ id: request.id, action: "os_install", state: "waiting" }]);
    // The service for versions does not see it.
    expect(await host("SELECT * FROM ops.host_request()")).toEqual([]);
  });

  it("every action on the list reaches the host by its name", async () => {
    for (const action of MAINTENANCE_ACTIONS) {
      await report(
        action === "release"
          ? { hold: "console" }
          : action === "weekly_on"
            ? { weekly: "off" }
            : {},
      );
      const res = await ask(action);
      expect(res.statusCode, `${action}: ${res.body}`).toBe(200);
      const { id } = res.json<MaintenanceRequest>();
      expect(await work()).toEqual([{ id, action, state: "waiting" }]);
      await progress(id, "ok");
    }
  });

  it("takes nothing but a name from the list", async () => {
    await report();
    for (const action of ["deploy", "reboot", "os_install; id", "", "--now"]) {
      expect((await ask(action)).statusCode, action).toBe(400);
    }
    for (const more of [{ version: "v1.1.0" }, { packages: ["x"] }, { reason: "" }]) {
      expect((await ask("os_install", more)).statusCode, JSON.stringify(more)).toBe(400);
    }
    // Nor the database, whoever writes to it.
    const write = (columns: string, values: string) =>
      t.query("admin", `INSERT INTO ops.requests (${columns}) VALUES (${values})`);
    await expect(write("action", "'reboot'")).rejects.toThrow(/requests_action/);
    await expect(write("action, version", "'restart', 'v1.1.0'")).rejects.toThrow(
      /requests_arguments/,
    );
    await expect(write("action", "'deploy'")).rejects.toThrow(/requests_arguments/);
  });

  it("needs the capability, a second factor and a recent login", async () => {
    await report();
    expect((await ask("hold", {}, { by: volunteer.id })).statusCode).toBe(403);
    expect(
      (await call("GET", "/ops/server-maintenance", undefined, { by: volunteer.id })).statusCode,
    ).toBe(403);
    expect((await ask("hold", {}, { mfa: false })).statusCode).toBe(403);
    const late = await ask("hold", {}, { authAgeSeconds: 3 * 3600 });
    expect(late.statusCode).toBe(403);
    expect(late.body).toContain("reauthentication");
    expect(await work()).toEqual([]);
  });

  it("and a new version wait for each other", async () => {
    await report();
    const release = {
      version: "v1.1.0",
      releasedAt: ago(9000),
      notes: "",
      migrations: 0,
      large: false,
      signed: true,
      testedSince: ago(8 * 1440),
    };
    await host("SELECT ops.host_report($1)", [
      JSON.stringify({ onHold: false, version: "v1.0.0", releases: [release], updates: [] }),
    ]);
    const deploy = () => call("POST", "/ops/server-updates", { version: "v1.1.0", reason });
    // An earlier update of the version that is over is not an answer to a new press.
    const old = (await deploy()).json<{ id: string }>();
    await progress(old.id, "ok");
    const { id } = (await ask("refresh")).json<MaintenanceRequest>();
    expect((await deploy()).json()).toMatchObject({
      status: 409,
      detail: "server_update_under_way",
    });
    // The older view goes on showing updates of the version only.
    const updates = (await call("GET", "/ops/server-updates")).json<ServerUpdates>();
    expect(updates.request!.id).toBe(old.id);
    await progress(id, "ok");

    const next = (await deploy()).json<{ id: string }>();
    expect(await detail("refresh")).toBe("server_update_under_way");
    expect((await read()).request).toMatchObject({
      id: next.id,
      action: "deploy",
      version: "v1.1.0",
    });
  });
});

describe("how it goes", () => {
  it("is said step by step, also while the machine is away", async () => {
    await report();
    const { id } = (await ask("restart")).json<MaintenanceRequest>();
    await progress(id, "running", "restarting");
    await t.query(
      "admin",
      "UPDATE ops.host_machine SET reported_at = now() - interval '15 minutes'",
    );
    expect(await read()).toMatchObject({
      host: { answers: true },
      request: { state: "running", step: "restarting", refusal: null },
    });
    await progress(id, "running", "health");
    await progress(id, "ok");
    expect(await read()).toMatchObject({
      host: { answers: false },
      request: { state: "ok", step: "health" },
    });
    // Over is over.
    await progress(id, "running", "checking");
    expect((await read()).request!.state).toBe("ok");
    expect(await work()).toEqual([]);
  });

  it("says why the host refused", async () => {
    await report();
    const { id } = (await ask("restart")).json<MaintenanceRequest>();
    await progress(id, "refused", null, "unhealthy");
    expect((await read()).request).toMatchObject({ state: "refused", refusal: "unhealthy" });
  });

  it("shows the last runs, the weekly ones too, and tells of each once", async () => {
    const updates = [
      {
        kind: "refresh",
        finishedAt: ago(20),
        version: "v1.0.0",
        result: "ok",
        detail: "up to date",
      },
      { kind: "restart", finishedAt: ago(10), version: "v1.0.0", result: "failed", detail: "" },
      {
        kind: "os_install",
        finishedAt: ago(4000),
        version: "v1.0.0",
        result: "ok",
        detail: "3 packages",
      },
      { kind: "deploy", finishedAt: ago(5), version: "v6.6.6", result: "ok", detail: "" },
    ];
    await report({ updates });
    await report({ updates });
    const { runs } = await read();
    expect(runs.map((r) => [r.action, r.result, r.detail])).toEqual([
      ["restart", "failed", null],
      ["refresh", "ok", "up to date"],
      ["os_install", "ok", "3 packages"],
    ]);
    const { rows } = await t.query<{ payload: object }>(
      "admin",
      "SELECT payload FROM outbox.events WHERE type = 'platform.server.updated'",
    );
    expect(rows).toHaveLength(2);
    // They are no updates of the version.
    expect((await call("GET", "/ops/server-updates")).json<ServerUpdates>().server).toMatchObject({
      updatedAt: null,
      last: null,
    });
  });

  it("the host is not shown a request without a reason, or one nobody fetched within an hour", async () => {
    await report();
    await t.query("admin", "INSERT INTO ops.requests (action) VALUES ('restart')");
    expect(await work()).toEqual([]);
    await t.query("admin", "DELETE FROM ops.requests");
    await ask("restart");
    await t.query("admin", "UPDATE ops.requests SET created_at = now() - interval '61 minutes'");
    expect(await work()).toEqual([]);
    expect((await read()).request!.state).toBe("expired");
  });

  it("only the host can say it", async () => {
    await expect(t.query("app", "SELECT ops.host_machine_report('{}')")).rejects.toThrow(
      /permission denied/,
    );
    await expect(t.query("app", "SELECT * FROM ops.host_work()")).rejects.toThrow(
      /permission denied/,
    );
    await expect(t.query("app", "UPDATE ops.host_machine SET hold = 'off'")).rejects.toThrow(
      /permission denied/,
    );
    await expect(host("SELECT 1 FROM ops.host_machine")).rejects.toThrow(/permission denied/);
  });
});
