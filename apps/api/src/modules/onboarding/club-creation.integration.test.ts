// SPDX-License-Identifier: AGPL-3.0-only
// Who may start a club, chosen in the operators' console while the API runs
// (ADR 0018): only an operator with `clubs`, a second factor and a recent
// login chooses; the policy, the profile and POST /clubs follow at once, here
// and in the other process; and what waits can still be decided.
import { sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type { CreateClubResult, MeResponse, MyProfile, OpsClubCreation } from "@laganda/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { defaultToday } from "../../platform/domain/default-day.ts";
import { buildPerson, type BuiltPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

const VALKEY_URL = process.env.VALKEY_URL ?? "redis://127.0.0.1:6379";
const URL = "/ops/club-creation";

let t: TestDatabase;
let s: ReturnType<typeof createCoreServices>;
let operator: BuiltPerson;
/** Every capability but `clubs`. */
let other: BuiltPerson;
let one: TestApp;
let two: TestApp;

const start = (env: Record<string, string> = {}) =>
  createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    CLUB_CREATION: "open",
    VALKEY_URL,
    ...NO_RATE_LIMITS,
    ...env,
  });

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  operator = await buildPerson(s);
  await addOperator(t, operator.id, { label: "Drift", capabilities: ["clubs"] });
  other = await buildPerson(s);
  await addOperator(t, other.id, {
    label: "Annan",
    capabilities: ["support", "messages", "billing", "operators", "maintenance", "features"],
  });
  one = await start();
  two = await start();
});
afterAll(async () => {
  for (const app of [one, two]) await app?.close();
  await t?.drop();
});

interface Options {
  body?: unknown;
  person?: BuiltPerson;
  mfa?: boolean;
  app?: TestApp;
  authAgeSeconds?: number;
}
async function api<T>(method: "GET" | "POST" | "PUT", url: string, options: Options = {}) {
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
const set = (choice: string, options: Options = {}) =>
  api<OpsClubCreation>("PUT", URL, { ...options, body: { choice } });
const setAge = (minimumAge: number) => api<OpsClubCreation>("PUT", URL, { body: { minimumAge } });
let clubs = 0;
const startClub = (person: BuiltPerson, options: Options = {}) =>
  api<CreateClubResult>("POST", "/clubs", {
    mfa: false,
    ...options,
    person,
    body: { name: "Ny IF", slug: `ny-if-${(clubs += 1)}`, country: "SE" },
  });
/** What the person is told, on their profile and, for the menu, in /me: always the same. */
const profile = async (person: BuiltPerson, app = one) => {
  const read = { person, mfa: false, app };
  const { clubCreation } = (await api<MyProfile>("GET", "/me/profile", read)).json;
  expect((await api<MeResponse>("GET", "/me", read)).json.clubCreation).toBe(clubCreation);
  return clubCreation;
};

beforeEach(async () => {
  await set("operators_only");
  await set("env");
  await setAge(18);
});

describe("who chooses who may start a club", () => {
  it("is nobody without `clubs`, a second factor or a recent login", async () => {
    for (const options of [{ person: other }, { mfa: false }]) {
      expect((await api("GET", URL, options)).status).toBe(403);
      expect((await set("approval", options)).status).toBe(403);
    }
    const late = await set("approval", { authAgeSeconds: 3600 });
    expect([late.status, late.body]).toEqual([403, expect.stringContaining("reauthentication")]);
    expect((await set("everyone")).status).toBe(400);
    const seen = await t.db.withActor(
      { personId: other.id, actorKind: "operator" },
      async (tx) =>
        (
          await tx.execute(sql`
            WITH u AS (UPDATE ops.club_creation SET choice = 'open' RETURNING 1)
            SELECT 1 FROM u UNION ALL SELECT 1 FROM ops.club_creation`)
        ).rows,
    );
    expect(seen).toEqual([]);
  });
});

describe("the choice", () => {
  it("is not there at first: `.env` decides, and it says who chose and when", async () => {
    await t.query("admin", "DELETE FROM ops.club_creation");
    expect((await api("GET", URL)).json).toEqual({
      mode: "open",
      choice: "env",
      env: "open",
      minimumAge: 18,
      changedAt: null,
      changedBy: null,
    });
    expect((await set("approval")).json).toEqual({
      mode: "approval",
      choice: "approval",
      env: "open",
      minimumAge: 18,
      changedAt: expect.any(String) as unknown,
      changedBy: "Drift",
    });
    expect((await set("env")).json).toMatchObject({ mode: "open", choice: "env" });
  });

  it("counts at once for the policy, the profile and POST /clubs, both ways", async () => {
    const person = await buildPerson(s);
    expect(await profile(person)).toBe("create");
    expect((await startClub(person)).json).toMatchObject({ outcome: "created" });

    await set("operators_only");
    expect((await startClub(person)).status).toBe(403);
    expect(await profile(person)).toBe("not_allowed");
    // An operator with `clubs` still may, and only with the second factor.
    expect((await startClub(operator, { mfa: false })).status).toBe(403);
    expect((await startClub(operator, { mfa: true })).json).toMatchObject({ outcome: "created" });
    // One without `clubs` is anybody.
    expect((await startClub(other, { mfa: true })).status).toBe(403);

    expect([await profile(operator), await profile(other)]).toEqual(["create", "not_allowed"]);

    await set("approval");
    expect(await profile(person)).toBe("request");
    expect(await profile(operator)).toBe("create");
    expect((await startClub(person)).json).toMatchObject({ outcome: "requested" });

    await set("env");
    expect(await profile(person)).toBe("create");
    expect((await startClub(person)).json).toMatchObject({ outcome: "created" });
  });

  it("has an age of its own: 18 until an operator chooses another, to the day", async () => {
    const today = defaultToday();
    const born = async (years: number, days = 0) => {
      const person = await buildPerson(s);
      const day = new Date(`${Number(today.slice(0, 4)) - years}${today.slice(4)}T12:00:00Z`);
      day.setUTCDate(day.getUTCDate() + days);
      await t.query("admin", "UPDATE public.people SET birth_date = $2 WHERE id = $1", [
        person.id,
        day.toISOString().slice(0, 10),
      ]);
      return person;
    };
    const eighteen = await born(18);
    const almost = await born(18, 1);
    const fifteen = await born(15);
    expect([await profile(eighteen), await profile(almost)]).toEqual(["create", "too_young"]);
    expect((await startClub(eighteen)).status).toBe(201);
    const refused = await startClub(almost);
    expect([refused.status, refused.body]).toEqual([
      403,
      expect.stringContaining("club_creation_too_young"),
    ]);

    // Asking is no way round it, and the two choices do not touch each other.
    await set("approval");
    expect((await startClub(almost)).status).toBe(403);
    expect((await setAge(16)).json).toMatchObject({ choice: "approval", minimumAge: 16 });
    expect([await profile(almost), await profile(fifteen)]).toEqual(["request", "too_young"]);
    expect((await startClub(almost)).json).toMatchObject({ outcome: "requested" });
    expect((await set("env")).json).toMatchObject({ choice: "env", minimumAge: 16 });
    // Nobody may: then that is the reason, not the age.
    await set("operators_only");
    expect(await profile(fifteen)).toBe("not_allowed");

    for (const body of [{ minimumAge: 12 }, {}])
      expect((await api("PUT", URL, { body })).status).toBe(400);
    const { rows } = await t.query<{ fields: string[] }>(
      "admin",
      `SELECT changed_fields AS fields FROM audit.events
       WHERE action = 'platform.club_creation.changed' AND 'age_to:16' = ANY (changed_fields)`,
    );
    expect(rows).toEqual([{ fields: ["age_from:18", "age_to:16"] }]);
  });

  it("asks for a birth date that is missing before it says anything of the age", async () => {
    const person = await buildPerson(s);
    await t.query("admin", "UPDATE public.people SET birth_date = NULL WHERE id = $1", [person.id]);
    expect(await profile(person)).toBe("create");
    expect((await startClub(person)).body).toContain("profile_incomplete");
  });

  it("reaches the other process, and one that starts", async () => {
    const person = await buildPerson(s);
    await set("operators_only");
    await expect.poll(() => profile(person, two), { timeout: 5_000 }).toBe("not_allowed");
    expect((await startClub(person, { app: two })).status).toBe(403);
    const late = await start();
    expect(await profile(person, late)).toBe("not_allowed");
    await late.close();
  });

  it("leaves those who wait: they can still be approved", async () => {
    const person = await buildPerson(s);
    await set("approval");
    const asked = (await startClub(person)).json;
    const requestId = asked.outcome === "requested" ? asked.request.id : "";
    await set("operators_only");
    const queue = await api<{ items: { id: string }[] }>("GET", "/ops/club-creation-requests");
    expect(queue.json.items.map((r) => r.id)).toContain(requestId);
    const decided = await api("POST", `/ops/club-creation-requests/${requestId}/decision`, {
      body: { decision: "approve" },
    });
    expect([decided.status, decided.json]).toMatchObject([
      200,
      { items: [{ status: "approved" }] },
    ]);
  });

  it("is recorded, once for each change, and a request tells of itself by ID only", async () => {
    await t.query("admin", "DELETE FROM outbox.events");
    const marks = async () =>
      (
        await t.query<{ audit: string; actions: string }>(
          "admin",
          `SELECT (SELECT count(*) FROM audit.events WHERE action = $1) AS audit,
             (SELECT count(*) FROM ops.operator_actions WHERE action = $1) AS actions`,
          ["platform.club_creation.changed"],
        )
      ).rows[0]!;
    const before = await marks();
    await set("approval");
    await set("approval");
    const after = await marks();
    expect([
      Number(after.audit) - Number(before.audit),
      Number(after.actions) - Number(before.actions),
    ]).toEqual([1, 1]);
    const { rows } = await t.query<{ fields: string[] }>(
      "admin",
      `SELECT changed_fields AS fields FROM audit.events
       WHERE action = 'platform.club_creation.changed' ORDER BY id DESC LIMIT 1`,
    );
    expect(rows[0]!.fields).toEqual(["from:env", "to:approval"]);

    const asked = (await startClub(await buildPerson(s))).json;
    const { rows: events } = await t.query<{ payload: unknown }>(
      "admin",
      "SELECT payload FROM outbox.events WHERE type = 'club_creation_request.created'",
    );
    expect(events).toEqual([
      { payload: { requestId: asked.outcome === "requested" ? asked.request.id : "" } },
    ]);
  });
});
