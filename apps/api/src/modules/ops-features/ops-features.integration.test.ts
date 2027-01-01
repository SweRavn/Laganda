// SPDX-License-Identifier: AGPL-3.0-only
// The installation's functions, on or off in the console (P3.46, ADR 0107):
// only an operator with `features`, a second factor and a recent login
// chooses; a choice reaches this process at once, another by the message and
// one that hears no messages by reading again; and without a choice every
// function is as FEATURE_* says.
import { sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type { ClientInfoResponse, OpsFeatureList } from "@laganda/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import {
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

const VALKEY_URL = process.env.VALKEY_URL ?? "redis://127.0.0.1:6379";
const OFF = Object.fromEntries(
  ["MY_TRAINING", "TRAINING_FRIENDS", "FORUM", "DEVELOPMENT_PLANS", "FILM"].map((f) => [
    `FEATURE_${f}`,
    "false",
  ]),
);

let t: TestDatabase;
let operator: BuiltPerson;
/** Every capability but `features`. */
let other: BuiltPerson;
let club: BuiltClub;
/** Two that share a Valkey, and one that hears nothing. */
let one: TestApp;
let two: TestApp;
let deaf: TestApp;

const start = (env: Record<string, string> = {}) =>
  createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
    ...OFF,
    ...env,
  });

beforeAll(async () => {
  t = await createTestDatabase();
  const s = createCoreServices(t.db);
  operator = await buildPerson(s);
  await addOperator(t, operator.id, { label: "Drift", capabilities: ["features"] });
  other = await buildPerson(s);
  await addOperator(t, other.id, {
    label: "Annan",
    capabilities: ["support", "clubs", "messages", "billing", "operators", "maintenance", "forum"],
  });
  club = await buildClub(s);
  await subscribeToFeatures(t, [club.id], ["sponsors"]);
  one = await start({ VALKEY_URL });
  two = await start({ VALKEY_URL });
  deaf = await start();
});
afterAll(async () => {
  for (const app of [one, two, deaf]) await app?.close();
  await t?.drop();
});
beforeEach(async () => {
  await t.query("admin", "DELETE FROM ops.installation_features");
  await t.query("admin", "DELETE FROM outbox.events WHERE type = 'ops.feature.changed'");
  // What another test left is forgotten in every process: one real change tells them.
  await set("documents", "off");
  await set("documents", "env");
  await t.query("admin", "DELETE FROM outbox.events WHERE type = 'ops.feature.changed'");
});

interface Options {
  body?: unknown;
  person?: BuiltPerson;
  mfa?: boolean;
  app?: TestApp;
  authAgeSeconds?: number;
}
async function api<T>(method: "GET" | "PUT", url: string, options: Options = {}) {
  const { body, person = operator, mfa = true, app = one, authAgeSeconds } = options;
  const token = await devToken(person.id, { mfa, ...(authAgeSeconds ? { authAgeSeconds } : {}) });
  const res = await app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${token}` },
      ...(body ? { payload: body } : {}),
    });
  return { status: res.statusCode, body: res.body, json: res.json<T>() };
}
const set = (feature: string, choice: string, options: Options & { confirmed?: boolean } = {}) =>
  api<OpsFeatureList>("PUT", `/ops/features/${feature}`, {
    ...options,
    body: { choice, ...(options.confirmed ? { confirmed: true } : {}) },
  });
const item = (list: OpsFeatureList, feature: string) =>
  list.items.find((i) => i.feature === feature)!;
/** Whether an address of the function exists, in a process. */
const training = async (app: TestApp) =>
  (await api("GET", "/me/workouts", { app, person: other, mfa: false })).status !== 404;
const waitFor = async (holds: () => Promise<boolean>, within: number) => {
  const began = Date.now();
  while (!(await holds())) {
    if (Date.now() - began > within) throw new Error(`not within ${within} ms`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return Date.now() - began;
};

describe("who turns the installation's functions on and off", () => {
  it("is nobody without `features`, a second factor or a recent login", async () => {
    for (const options of [{ person: other }, { mfa: false }]) {
      expect((await api("GET", "/ops/features", options)).status).toBe(403);
      expect((await set("chat", "off", options)).status).toBe(403);
    }
    const late = await set("chat", "off", { authAgeSeconds: 3600 });
    expect(late.status).toBe(403);
    expect(late.body).toContain("reauthentication");
    const seen = await t.db.withActor(
      { personId: other.id, actorKind: "operator" },
      async (tx) =>
        (
          await tx.execute(sql`
            WITH u AS (UPDATE ops.installation_features SET choice = 'on' RETURNING 1)
            SELECT 1 FROM u UNION ALL SELECT 1 FROM ops.installation_features`)
        ).rows,
    );
    expect(seen).toEqual([]);
    expect((await set("everything", "on")).status).toBe(400);
  });
});

describe("a choice in the console", () => {
  it("is not there at first: every function is as .env says", async () => {
    await t.query("admin", "DELETE FROM ops.installation_features");
    const { json } = await api<OpsFeatureList>("GET", "/ops/features");
    const untouched = { choice: "env", changedAt: null, changedBy: null };
    expect(item(json, "chat")).toEqual({
      feature: "chat",
      on: true,
      env: true,
      missing: [],
      ...untouched,
    });
    expect(item(json, "forum")).toMatchObject({ on: false, env: false, ...untouched });
    expect(item(json, "training_friends")).toMatchObject({ missing: ["my_training"] });
  });

  it("counts at once here and in the other process, both ways, and is recorded", async () => {
    expect(await training(two)).toBe(false);
    const turnedOn = await set("my_training", "on", { confirmed: true });
    expect(item(turnedOn.json, "my_training")).toMatchObject({
      on: true,
      env: false,
      choice: "on",
      changedBy: "Drift",
    });
    expect(await training(one)).toBe(true);
    await waitFor(() => training(two), 5_000);
    expect((await api<{ person: unknown }>("GET", "/me", { app: two })).body).toContain(
      '"myTraining":true',
    );
    await set("my_training", "off");
    expect(await training(one)).toBe(false);
    await waitFor(async () => !(await training(two)), 5_000);

    const { rows } = await t.query<{ fields: string[] }>(
      "admin",
      `SELECT changed_fields AS fields FROM audit.events
       WHERE action = 'platform.feature.changed' AND changed_fields[1] = 'my_training' ORDER BY id`,
    );
    expect(rows.map((r) => r.fields)).toEqual([
      ["my_training", "from:env", "to:on", "confirmed"],
      ["my_training", "from:on", "to:off"],
    ]);
    const { rows: events } = await t.query<{ payload: unknown }>(
      "admin",
      "SELECT payload FROM outbox.events WHERE type = 'ops.feature.changed' ORDER BY id",
    );
    expect(events.map((e) => e.payload)).toEqual([
      { feature: "my_training", on: true },
      { feature: "my_training", on: false },
    ]);
    // The same again is no change.
    await set("my_training", "off");
    expect(
      (await t.query("admin", "SELECT 1 FROM outbox.events WHERE type = 'ops.feature.changed'"))
        .rows,
    ).toHaveLength(2);
  });

  it("reaches a process that hears no message within a minute, and one that starts", async () => {
    await set("my_training", "on", { confirmed: true });
    await waitFor(() => training(deaf), 30_000);
    const late = await start();
    expect(await training(late)).toBe(true);
    await late.close();
    await set("my_training", "env");
  }, 45_000);

  it("turns off a club's feature and the app's, and gives them back", async () => {
    const sponsors = () => api("GET", `/clubs/${club.id}/sponsors`, { person: club.manager });
    const features = async () =>
      (await api<ClientInfoResponse>("GET", "/meta/client")).json.features;
    expect((await sponsors()).status).toBe(200);
    expect(await features()).toContain("calendar.feeds");
    await set("sponsors", "off");
    await set("calendar_feeds", "off");
    expect((await sponsors()).status).toBe(404);
    expect(await features()).not.toContain("calendar.feeds");
    await set("sponsors", "env");
    await set("calendar_feeds", "env");
    expect((await sponsors()).status).toBe(200);
    expect(await features()).toContain("calendar.feeds");
  });
});

describe("what cannot be turned on", () => {
  it("is a function whose conditions nobody has confirmed, also through .env", async () => {
    const refused = await set("forum", "on");
    expect([refused.status, refused.body]).toEqual([
      409,
      expect.stringContaining("feature_unconfirmed"),
    ]);
    expect((await set("forum", "on", { confirmed: true })).status).toBe(200);
    expect((await set("forum", "env")).status).toBe(200);

    const configured = await start({ FEATURE_FORUM: "true" });
    expect((await set("forum", "off", { app: configured })).status).toBe(200);
    expect((await set("forum", "env", { app: configured })).status).toBe(409);
    expect((await set("forum", "env", { app: configured, confirmed: true })).status).toBe(200);
    await configured.close();
  });

  it("is a function without what it needs, and it goes and comes with that", async () => {
    const refused = await set("training_friends", "on", { confirmed: true });
    expect([refused.status, refused.body]).toEqual([
      409,
      expect.stringContaining("feature_missing"),
    ]);
    // No storage and no key in this test's server.
    expect((await set("film", "on", { confirmed: true })).body).toContain("feature_missing");
    expect(item((await api<OpsFeatureList>("GET", "/ops/features")).json, "film").missing).toEqual([
      "film_storage",
    ]);

    await set("my_training", "on", { confirmed: true });
    await set("training_friends", "on", { confirmed: true });
    const without = await set("my_training", "off");
    expect(item(without.json, "training_friends")).toMatchObject({
      on: false,
      choice: "on",
      missing: ["my_training"],
    });
    const back = await set("my_training", "on", { confirmed: true });
    expect(item(back.json, "training_friends").on).toBe(true);
    await set("my_training", "env");
  });
});
