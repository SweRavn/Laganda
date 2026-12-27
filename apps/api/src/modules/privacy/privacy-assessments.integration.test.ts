// SPDX-License-Identifier: AGPL-3.0-only
// Assessments before a sensitive function is turned on, and personal data
// breaches (P3.31 parts B and C, ADR 0091) through the API: writing, advice
// and decision, going on without one, the 72 hours, whom to tell, the texts,
// and that clubs are kept apart.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { createKeyring, generateKeyBase64, parseMasterKeys } from "@laganda/server-kit/crypto";
import type {
  AssessmentList,
  AssessmentPage,
  AssessmentStatus,
  BreachPage,
  PrivacyBreach,
} from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { subscribeToFeatures } from "../../testing/billing.ts";
import {
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;

type Method = "GET" | "POST" | "PUT" | "PATCH";
async function api(
  person: { id: string },
  method: Method,
  url: string,
  body?: unknown,
  options: { mfa?: boolean } = {},
) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: {
        authorization: `Bearer ${await devToken(person.id, { mfa: options.mfa ?? true })}`,
      },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    });
}
async function ok<T = unknown>(...args: Parameters<typeof api>): Promise<T> {
  const res = await api(...args);
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.json<T>();
}
async function refused(status: number, code: string, ...args: Parameters<typeof api>) {
  const res = await api(...args);
  expect([res.statusCode, res.json<{ detail?: string }>().detail]).toEqual([status, code]);
}
const admin = async <T extends Record<string, unknown>>(text: string, params: unknown[] = []) =>
  (await t.query<T>("admin", text, params)).rows;

interface Setup {
  club: BuiltClub;
  contact: BuiltPerson;
  treasurer: BuiltPerson;
  member: BuiltPerson;
}
async function setup(): Promise<Setup> {
  const club = await buildClub(s);
  await subscribeToFeatures(t, [club.id], ["public_pages"]);
  const join = async () => {
    const person = await buildPerson(s);
    await s.memberships.addMember(club.ctx, person.id);
    return person;
  };
  const [contact, treasurer, member] = [await join(), await join(), await join()];
  await s.roles.assignRole(club.ctx, contact.id, "data_protection_contact");
  await s.roles.assignRole(club.ctx, treasurer.id, "treasurer");
  return { club, contact, treasurer, member };
}
const TEXT = { purpose: "To be found", audience: "Everyone", risks: "Names are copied" };
const site = (club: BuiltClub, path = "") => `/clubs/${club.id}/public-site${path}`;
const assessment = (club: BuiltClub, fn = "public_page", path = "") =>
  `/clubs/${club.id}/privacy/assessments/${fn}${path}`;
const pageOf = (club: BuiltClub, person: { id: string }, fn = "public_page") =>
  ok<AssessmentPage>(person, "GET", assessment(club, fn));
const statusOf = async (club: BuiltClub, fn: string): Promise<AssessmentStatus> =>
  (
    await ok<AssessmentList>(club.manager, "GET", `/clubs/${club.id}/privacy/assessments`)
  ).items.find((i) => i.function === fn)!;
const eventsOf = async (club: BuiltClub, prefix: string) =>
  (
    await admin<{ type: string }>(
      `SELECT type FROM outbox.events WHERE payload->>'clubId' = $1 AND type LIKE $2
       ORDER BY created_at, id`,
      [club.id, `${prefix}%`],
    )
  ).map((e) => e.type);

beforeAll(async () => {
  t = await createTestDatabase();
  const keys = { masterKeys: `test:${generateKeyBase64()}`, blindIndexKey: generateKeyBase64() };
  s = createCoreServices(t.db, {
    encryption: new FieldEncryption(
      createKeyring({
        masterKeys: parseMasterKeys(keys.masterKeys),
        blindIndexKey: keys.blindIndexKey,
      }),
    ),
  });
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    ENCRYPTION_MASTER_KEYS: keys.masterKeys,
    BLIND_INDEX_KEY: keys.blindIndexKey,
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
  });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

describe("assessments", () => {
  it("written, advised and decided, the page is turned on without a question", async () => {
    const { club, contact, treasurer } = await setup();
    await refused(409, "privacy_assessment_needed", club.manager, "POST", site(club, "/on"), {});
    await refused(409, "privacy_assessment_needed", club.manager, "POST", site(club, "/on"));
    await ok(club.manager, "PUT", assessment(club), TEXT);
    const { items } = await pageOf(club, contact);
    const writtenAt = items[0]!.written!.at;
    expect(items[0]).toMatchObject({
      version: 1,
      state: "waiting",
      written: { ...TEXT, measures: null, by: { id: club.manager.id } },
    });
    await ok(contact, "POST", assessment(club, "public_page", "/advice"), {
      advice: "go_ahead",
      writtenAt,
    });
    // The board decides too; no second factor: it is about a function.
    const decide = assessment(club, "public_page", "/decision");
    await ok(treasurer, "POST", decide, { decision: "on", writtenAt }, { mfa: false });
    await refused(409, "privacy_assessment_not_waiting", treasurer, "POST", decide, {
      decision: "off",
      writtenAt,
    });
    await ok(club.manager, "POST", site(club, "/on"));
    expect(await statusOf(club, "public_page")).toEqual({
      function: "public_page",
      on: true,
      cleared: true,
      asked: false,
      waiting: false,
    });
    // Turned off and on again: the decision stands.
    await ok(club.manager, "POST", site(club, "/off"));
    await ok(club.manager, "POST", site(club, "/on"));
    expect(await eventsOf(club, "privacy_assessment.")).toEqual([
      "privacy_assessment.written",
      "privacy_assessment.advised",
      "privacy_assessment.decided",
    ]);
  });

  it("goes on without one with a reason, which is recorded, and asks the club to write", async () => {
    const { club, contact } = await setup();
    await ok(club.manager, "POST", site(club, "/on"), {
      withoutAssessment: { reason: "The cup is tomorrow" },
    });
    expect(await statusOf(club, "public_page")).toMatchObject({
      on: true,
      cleared: false,
      asked: true,
    });
    const { items, hasAdviser, mayAdvise, mayDecide } = await pageOf(club, contact);
    expect([hasAdviser, mayAdvise, mayDecide]).toEqual([true, true, false]);
    expect(items[0]).toMatchObject({
      state: "decided",
      written: null,
      decision: { decision: "on", reason: "The cup is tomorrow", by: { id: club.manager.id } },
    });
    expect(
      await admin("SELECT 1 FROM audit.events WHERE action = $1 AND club_id = $2", [
        "privacy_assessment.skipped",
        club.id,
      ]),
    ).toHaveLength(1);
  });

  it("a reason to go on does not decide the assessment that waits", async () => {
    const { club, contact } = await setup();
    await ok(club.manager, "PUT", assessment(club), TEXT);
    await ok(club.manager, "POST", site(club, "/on"), { withoutAssessment: { reason: "Now" } });
    expect(await statusOf(club, "public_page")).toMatchObject({ cleared: false, waiting: true });
    const { items } = await pageOf(club, contact);
    const waiting = items.find((i) => i.state === "waiting")!;
    await ok(club.manager, "POST", assessment(club, "public_page", "/decision"), {
      decision: "on",
      writtenAt: waiting.written!.at,
    });
    expect(await statusOf(club, "public_page")).toMatchObject({ cleared: true, waiting: false });
  });

  it("against the advice needs a reason, and a changed text loses its advice", async () => {
    const { club, contact } = await setup();
    await ok(club.manager, "PUT", assessment(club), TEXT);
    const first = (await pageOf(club, contact)).items[0]!.written!.at;
    const advice = assessment(club, "public_page", "/advice");
    const decide = assessment(club, "public_page", "/decision");
    // Advice against says why.
    expect(
      (await api(contact, "POST", advice, { advice: "advise_against", writtenAt: first }))
        .statusCode,
    ).toBe(400);
    const against = { advice: "advise_against", text: "Wait for the consents", writtenAt: first };
    await ok(contact, "POST", advice, against);
    await refused(400, "privacy_assessment_reason_needed", club.manager, "POST", decide, {
      decision: "on",
      writtenAt: first,
    });
    // Saved again as it was: the advice stays. Changed: it goes, and stale screens are told.
    await ok(club.manager, "PUT", assessment(club), TEXT);
    expect((await pageOf(club, contact)).items[0]!.advice?.advice).toBe("advise_against");
    await ok(club.manager, "PUT", assessment(club), { ...TEXT, measures: "Only adults" });
    const changed = (await pageOf(club, contact)).items[0]!;
    expect(changed).toMatchObject({
      version: 1,
      advice: null,
      written: { measures: "Only adults" },
    });
    await refused(409, "privacy_assessment_changed", contact, "POST", advice, against);
    await ok(contact, "POST", advice, { ...against, writtenAt: changed.written!.at });
    await ok(club.manager, "POST", decide, {
      decision: "on",
      reason: "We have the consents",
      writtenAt: changed.written!.at,
    });
    expect((await pageOf(club, contact)).items[0]!.decision?.reason).toBe("We have the consents");
  });

  it("a decision against does not turn anything off, but the next turning on asks", async () => {
    const { club } = await setup();
    await ok(club.manager, "POST", site(club, "/on"), { withoutAssessment: { reason: "Now" } });
    await ok(club.manager, "PUT", assessment(club), TEXT);
    const { items } = await pageOf(club, club.manager);
    await ok(club.manager, "POST", assessment(club, "public_page", "/decision"), {
      decision: "off",
      writtenAt: items.find((i) => i.state === "waiting")!.written!.at,
    });
    expect(await statusOf(club, "public_page")).toMatchObject({ on: true, cleared: false });
    await ok(club.manager, "POST", site(club, "/off"));
    await refused(409, "privacy_assessment_needed", club.manager, "POST", site(club, "/on"), {});
  });

  it("names on the page: only showing more people asks, also through the club's settings", async () => {
    const { club } = await setup();
    const squads = (value: string, extra = {}) =>
      [club.manager, "PATCH", site(club), { squads: value, ...extra }] as const;
    await refused(409, "privacy_assessment_needed", ...squads("adults"));
    // The settings of the club are no way around it.
    await refused(
      409,
      "privacy_assessment_needed",
      club.manager,
      "PATCH",
      `/clubs/${club.id}/settings`,
      {
        publicSquads: "all",
      },
    );
    await ok(...squads("all", { withoutAssessment: { reason: "Asked for" } }));
    // Fewer, the same, or something else: no question.
    await ok(...squads("adults"));
    await ok(...squads("adults"));
    await ok(club.manager, "PATCH", site(club), { theme: "bold" });
    await ok(...squads("none"));
    // An assessment of children's names covers adults'.
    await ok(club.manager, "PUT", assessment(club, "public_squads_children"), TEXT);
    const { items } = await pageOf(club, club.manager, "public_squads_children");
    await ok(club.manager, "POST", assessment(club, "public_squads_children", "/decision"), {
      decision: "on",
      writtenAt: items.find((i) => i.state === "waiting")!.written!.at,
    });
    await ok(...squads("adults"));
    await ok(...squads("all"));
  });

  it("clubs are kept apart, and members have nothing to do with it", async () => {
    const { club, member } = await setup();
    const other = await setup();
    expect((await api(other.club.manager, "GET", assessment(club))).statusCode).toBe(404);
    expect((await api(member, "GET", assessment(club))).statusCode).toBe(403);
    expect((await api(member, "PUT", assessment(club), TEXT)).statusCode).toBe(403);
    expect((await api(club.manager, "GET", assessment(club, "video_archive"))).statusCode).toBe(
      400,
    );
  });
});

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
const breaches = (club: BuiltClub, path = "") => `/clubs/${club.id}/privacy/breaches${path}`;
const record = async (club: BuiltClub, person: { id: string }, hours = 1, what = "A list") =>
  (await ok<{ id: string }>(person, "POST", breaches(club), { what, knownAt: ago(hours) })).id;
const breachOf = (club: BuiltClub, person: { id: string }, id: string) =>
  ok<PrivacyBreach>(person, "GET", breaches(club, `/${id}`));

describe("personal data breaches", () => {
  it("runs from when the club got to know, and closes when everything is decided", async () => {
    const { club, contact } = await setup();
    const id = await record(club, contact, 10);
    const first = await breachOf(club, contact, id);
    expect(Date.parse(first.dueAt) - Date.parse(first.knownAt)).toBe(72 * HOUR);
    expect(first).toMatchObject({
      what: "A list",
      late: false,
      source: "club",
      fromOperator: null,
      missing: ["risk", "authority"],
      authorityContact: { hours: 72 },
    });
    await ok(contact, "PATCH", breaches(club, `/${id}`), {
      knownAt: ago(80),
      happenedAt: ago(100),
      dataKinds: ["children", "health"],
      peopleCount: 12,
      risk: "high",
      measures: "Asked them to delete it",
    });
    expect(await breachOf(club, contact, id)).toMatchObject({
      what: "A list",
      measures: "Asked them to delete it",
      late: true,
      missing: ["authority", "people"],
    });
    await refused(
      409,
      "privacy_breach_not_finished",
      contact,
      "POST",
      breaches(club, `/${id}/close`),
    );
    const tell = breaches(club, `/${id}/tell`);
    // Late, and not telling: both say why.
    await refused(400, "privacy_breach_reason_needed", contact, "POST", tell, {
      who: "authority",
      status: "told",
    });
    await refused(400, "privacy_breach_reason_needed", contact, "POST", tell, {
      who: "people",
      status: "not_needed",
    });
    await ok(contact, "POST", tell, { who: "authority", status: "told", reason: "A holiday" });
    await ok(contact, "POST", tell, { who: "people", status: "told" });
    await ok(club.manager, "POST", breaches(club, `/${id}/close`));
    expect(await breachOf(club, contact, id)).toMatchObject({
      state: "closed",
      authorityReason: "A holiday",
      missing: [],
    });
    await refused(409, "privacy_breach_closed", contact, "PATCH", breaches(club, `/${id}`), {
      risk: "none",
    });
    await ok(contact, "POST", breaches(club, `/${id}/reopen`));
    await ok(contact, "PATCH", breaches(club, `/${id}`), { risk: "risk" });
    const open = await ok<BreachPage>(contact, "GET", breaches(club));
    expect(open.items.map((b) => b.id)).toEqual([id]);
  });

  it("does not take a time that has not come", async () => {
    const { club, contact } = await setup();
    const res = await api(contact, "POST", breaches(club), { what: "x", knownAt: ago(-2) });
    expect(res.statusCode).toBe(400);
  });

  it("gives the texts to send, in the authority's words, and records it", async () => {
    const { club, contact } = await setup();
    const id = await record(club, contact, 1, "Hemlig-4417");
    const res = await api(contact, "GET", breaches(club, `/${id}/letters/authority`));
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/plain");
    expect(res.headers["content-disposition"]).toMatch(
      /^attachment; filename="authority-\w+\.txt"$/,
    );
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toContain("Hemlig-4417");
    expect(res.body).toContain("Integritetsskyddsmyndigheten");
    const people = await api(contact, "GET", breaches(club, `/${id}/letters/people`));
    expect(people.body).toContain("Hemlig-4417");
    expect(
      await admin("SELECT 1 FROM audit.events WHERE action = $1 AND resource_id::text = $2", [
        "privacy_breach.letter_made",
        id,
      ]),
    ).toHaveLength(2);
    // Nowhere in clear.
    expect(
      await admin(
        `SELECT 'row' FROM public.privacy_breaches b WHERE b::text LIKE $1
         UNION ALL SELECT 'events' FROM outbox.events e WHERE e.payload::text LIKE $1
         UNION ALL SELECT 'audit' FROM audit.events a WHERE a::text LIKE $1
         UNION ALL SELECT 'history' FROM history.record_changes h WHERE h::text LIKE $1`,
        ["%Hemlig-4417%"],
      ),
    ).toEqual([]);
    expect(app.rawLogs()).not.toContain("Hemlig-4417");
  });

  it("is for those who answer questions about personal data, with a second factor", async () => {
    const { club, contact, member, treasurer } = await setup();
    const id = await record(club, contact);
    expect((await api(contact, "GET", breaches(club), undefined, { mfa: false })).statusCode).toBe(
      403,
    );
    for (const person of [member, treasurer]) {
      expect((await api(person, "GET", breaches(club, `/${id}`))).statusCode).toBe(403);
    }
    const other = await setup();
    expect((await api(other.contact, "GET", breaches(club, `/${id}`))).statusCode).toBe(404);
    // Its ID in one's own club finds nothing.
    expect((await api(other.contact, "GET", breaches(other.club, `/${id}`))).statusCode).toBe(404);
  });
});
