// SPDX-License-Identifier: AGPL-3.0-only
// Plans for one person's development (P3.41 part A, ADR 0103;
// docs/dpia-development-plan.md) through the HTTP API. Every address is walked
// as the person, a guardian, a leader of the team, of another team, a former
// leader, a club manager, another member and an operator. What ends reading
// ends it at the next request. Nobody can tell a no from no answer, nor who
// has no plan. The policy and the database's function answer alike.

import { sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { createKeyring, generateKeyBase64, parseMasterKeys } from "@laganda/server-kit/crypto";
import {
  type AuditPage,
  DEVELOPMENT_PLAN_LIMITS,
  DEVELOPMENT_PLAN_TEXT_VERSION,
  type DevelopmentConversation,
  type DevelopmentDraft,
  type DevelopmentFollowupPage,
  type DevelopmentGoalChoices,
  type DevelopmentPlan,
  developmentPlanWaitsFor,
  type DevelopmentTemplates,
  localDate,
  type MyDevelopmentPlans,
  ON_BEHALF_OF_HEADER,
  type SentDevelopmentOffers,
  type TeamDevelopmentPlans,
  TRAINING_CONSENT_TEXT_VERSION,
  type TrainingItem,
  uuidv7,
  withDevelopmentTemplate,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { subscribeToFeatures } from "../../testing/billing.ts";
import {
  actor,
  buildBackgroundCheck,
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
let env: Record<string, string>;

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
  env = {
    ENCRYPTION_MASTER_KEYS: keys.masterKeys,
    BLIND_INDEX_KEY: keys.blindIndexKey,
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
  };
  app = await createTestApp(env);
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

type Method = "GET" | "PUT" | "DELETE" | "POST" | "PATCH";

async function api(
  personId: string,
  method: Method,
  url: string,
  body?: unknown,
  options: { onBehalfOf?: string; on?: TestApp; language?: string } = {},
) {
  return (options.on ?? app).app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: {
        authorization: `Bearer ${await devToken(personId, { mfa: true })}`,
        ...(options.onBehalfOf ? { [ON_BEHALF_OF_HEADER]: options.onBehalfOf } : {}),
        ...(options.language ? { "accept-language": options.language } : {}),
      },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
async function ok<T = null>(
  personId: string,
  method: Method,
  url: string,
  body?: unknown,
  options: { onBehalfOf?: string } = {},
): Promise<T> {
  const res = await api(personId, method, url, body, options);
  expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeLessThan(300);
  return res.body ? res.json<T>() : (null as T);
}
async function refused(personId: string, method: Method, url: string, body?: unknown) {
  const res = await api(personId, method, url, body);
  expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeGreaterThanOrEqual(400);
  return res.json<{ detail?: string }>().detail;
}
const status = async (by: string, method: Method, url: string, body?: unknown) =>
  (await api(by, method, url, body)).statusCode;
const admin = <R extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
) => t.query<R>("admin", text, values);

/** A birth date that makes the person this old today. */
const bornYearsAgo = (years: number, days = 0) => {
  const d = new Date();
  const month = d.getUTCMonth();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  // 29 February in a year without it would roll over to 1 March: the 28th.
  if (d.getUTCMonth() !== month) d.setUTCDate(0);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const setAge = (personId: string, years: number, days = 0) =>
  admin("UPDATE people SET birth_date = $2 WHERE id = $1", [personId, bornYearsAgo(years, days)]);

const REASON = { withoutAssessment: { reason: "Styrelsen har pratat om det" } };
const switchClub = (club: BuiltClub, plansOn: boolean) =>
  ok(club.manager.id, "PUT", `/clubs/${club.id}/development-plan-settings`, {
    plansOn,
    ...(plansOn ? REASON : {}),
  });
const switchTeam = (leader: string, groupId: string, plansOn: boolean) =>
  ok(leader, "PUT", `/groups/${groupId}/development-plan-settings`, { plansOn });

interface World {
  club: BuiltClub;
  groupId: string;
  otherGroupId: string;
  coach: BuiltPerson;
  assistant: BuiltPerson;
  otherCoach: BuiltPerson;
  former: BuiltPerson;
  adult: BuiltPerson;
  mate: BuiltPerson;
  parent: BuiltPerson;
  relative: BuiltPerson;
  child: { id: string };
  teen: { id: string };
}

/** A club and its two teams with plans on, and those who are something to one of them. */
async function world(on = true): Promise<World> {
  const club = await buildClub(s);
  await subscribeToFeatures(t, [club.id], ["chat"]);
  const [group, other] = [
    await s.groups.createGroup(club.ctx, { name: "F2015", kind: "team" }),
    await s.groups.createGroup(club.ctx, { name: "F2016", kind: "team" }),
  ];
  const people: Record<string, BuiltPerson> = {};
  for (const name of [
    ...["coach", "assistant", "otherCoach", "former", "adult", "mate", "parent", "relative"],
  ]) {
    people[name] = await buildPerson(s);
    if (name !== "parent" && name !== "relative")
      await s.memberships.addMember(club.ctx, people[name].id);
  }
  const p = people as Record<string, BuiltPerson> & Omit<World, "club" | "child" | "teen">;
  const join = (
    personId: string,
    groupId: string,
    fn: "member" | "head_coach" | "assistant_coach" = "member",
  ) => s.memberships.addToGroup(club.ctx, groupId, personId, fn);
  await join(p.coach.id, group.id, "head_coach");
  await join(p.assistant.id, group.id, "assistant_coach");
  await join(p.otherCoach.id, other.id, "head_coach");
  await join(p.former.id, group.id, "head_coach");
  await admin(
    "UPDATE group_memberships SET valid_to = now() WHERE person_id = $1 AND group_id = $2",
    [p.former.id, group.id],
  );
  await join(p.adult.id, group.id);
  await join(p.mate.id, group.id);
  const addChild = async (givenName: string, birthDate: string) => {
    const { child } = await s.guardianships.addChild(actor(p.parent.id), {
      givenName,
      familyName: p.parent.familyName,
      birthDate,
    });
    await s.memberships.addMember(club.ctx, child.id);
    await join(child.id, group.id);
    return child;
  };
  const child = await addChild("Alva", bornYearsAgo(11, -40));
  const teen = await addChild("Oskar", bornYearsAgo(15, -40));
  await s.guardianships.addGuardian(actor(p.parent.id), {
    guardianPersonId: p.relative.id,
    wardPersonId: teen.id,
    kind: "relative",
    rights: ["view_schedule", "see_medical"],
  });
  await buildBackgroundCheck(s, club, p.coach.id);
  await buildBackgroundCheck(s, club, p.otherCoach.id);
  if (on) {
    await switchClub(club, true);
    await switchTeam(p.coach.id, group.id, true);
    await switchTeam(p.otherCoach.id, other.id, true);
  }
  return { ...p, club, groupId: group.id, otherGroupId: other.id, child, teen };
}

const YES = { textVersion: DEVELOPMENT_PLAN_TEXT_VERSION };
const begin = (x: World, more: Record<string, unknown> = {}) => ({
  clubId: x.club.id,
  groupId: x.groupId,
  ...YES,
  ...more,
});
const start = async (x: World, by: string, more: Record<string, unknown> = {}) =>
  (await ok<{ id: string }>(by, "POST", "/me/development-plans", begin(x, more))).id;
/** An open plan with the team: the adult's; the teenager's, with both yeses; the child's. */
const adultPlan = (x: World) => start(x, x.adult.id);
async function teenPlan(x: World): Promise<string> {
  const id = await start(x, x.teen.id);
  await ok(x.parent.id, "POST", `/development-plans/${id}/consent`, YES);
  return id;
}
const childPlan = (x: World) => start(x, x.parent.id, { personId: x.child.id, childAsked: true });

const view = (by: string, planId: string) =>
  ok<DevelopmentPlan>(by, "GET", `/development-plans/${planId}`);
const mine = (by: string, personId?: string) =>
  ok<MyDevelopmentPlans>(
    by,
    "GET",
    `/me/development-plans${personId ? `?personId=${personId}` : ""}`,
  );
const followups = async (by: string, planId: string) =>
  (await ok<DevelopmentFollowupPage>(by, "GET", `/development-plans/${planId}/followups`)).items;
const goal = async (by: string, planId: string, more: Record<string, unknown> = {}) =>
  (
    await ok<{ id: string }>(by, "POST", `/development-plans/${planId}/goals`, {
      text: "Skott med vänster",
      ...more,
    })
  ).id;
const write = async (by: string, planId: string, text = "Bra jobbat") =>
  (await ok<{ id: string }>(by, "POST", `/development-plans/${planId}/followups`, { text })).id;
const offer = (by: string, groupId: string, personId: string) =>
  ok(by, "POST", `/groups/${groupId}/development-plan-offers`, { personId });
const teamPlans = async (by: string, groupId: string) =>
  (await ok<TeamDevelopmentPlans>(by, "GET", `/groups/${groupId}/development-plans`)).items;
const events = async (clubId: string, type: string) =>
  (
    await admin<{ payload: Record<string, string> }>(
      "SELECT payload FROM outbox.events WHERE type = $2 AND payload->>'clubId' = $1 ORDER BY id",
      [clubId, `development_plan.${type}`],
    )
  ).rows.map((r) => r.payload);

describe("the switches", () => {
  it("the club's is off from the start, asks for an assessment and is the club managers'", async () => {
    const x = await world(false);
    const url = `/clubs/${x.club.id}/development-plan-settings`;
    expect(await ok(x.club.manager.id, "GET", url)).toEqual({ plansOn: false });
    expect(await refused(x.club.manager.id, "PUT", url, { plansOn: true })).toBe(
      "privacy_assessment_needed",
    );
    for (const id of [x.coach.id, x.adult.id]) {
      expect(await status(id, "GET", url)).toBe(403);
      expect(await status(id, "PUT", url, { plansOn: true, ...REASON })).toBe(403);
    }
    await switchClub(x.club, true);
    expect(await ok(x.club.manager.id, "GET", url)).toEqual({ plansOn: true });
    const { rows } = await admin<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit.events
       WHERE club_id = $1 AND action = 'club.development_plans.changed'`,
      [x.club.id],
    );
    expect(rows[0]!.n).toBe(1);
  });

  it("nothing is there while the club's is off", async () => {
    const x = await world(false);
    const settings = `/groups/${x.groupId}/development-plan-settings`;
    for (const [by, method, url, body] of [
      [x.coach.id, "GET", settings],
      [x.coach.id, "PUT", settings, { plansOn: true }],
      [x.coach.id, "GET", `/groups/${x.groupId}/development-plans`],
      [x.coach.id, "GET", `/groups/${x.groupId}/development-plan-offers`],
      [
        x.coach.id,
        "POST",
        `/groups/${x.groupId}/development-plan-offers`,
        { personId: x.adult.id },
      ],
      [x.adult.id, "POST", "/me/development-plans", begin(x)],
    ] as [string, Method, string, unknown?][]) {
      expect(await status(by, method, url, body), `${method} ${url}`).toBe(404);
    }
    expect((await mine(x.adult.id)).items).toEqual([]);
  });

  it("the team's is its leaders', and the team is not there to choose before it is on", async () => {
    const x = await world(false);
    await switchClub(x.club, true);
    const settings = `/groups/${x.groupId}/development-plan-settings`;
    expect(await ok(x.assistant.id, "GET", settings)).toEqual({ plansOn: false });
    for (const by of [x.club.manager, x.otherCoach, x.former, x.adult]) {
      expect([403, 404]).toContain(await status(by.id, "PUT", settings, { plansOn: true }));
    }
    expect((await mine(x.adult.id)).items).toEqual([]);
    expect(await status(x.adult.id, "POST", "/me/development-plans", begin(x))).toBe(404);
    await switchTeam(x.assistant.id, x.groupId, true);
    expect((await mine(x.adult.id)).items).toMatchObject([
      { state: "none", planId: null, teams: [{ groupId: x.groupId, chosen: false }], offers: [] },
    ]);
    // A section leads nobody.
    const section = await s.groups.createGroup(x.club.ctx, { name: "Fotboll", kind: "section" });
    await s.memberships.addToGroup(x.club.ctx, section.id, x.coach.id, "head_coach");
    const url = `/groups/${section.id}/development-plan-settings`;
    expect(await refused(x.coach.id, "PUT", url, { plansOn: true })).toBe(
      "development_plans_group",
    );
  });

  it("finds no address while the installation has it off", async () => {
    const x = await world();
    const planId = await adultPlan(x);
    const off = await createTestApp({ ...env, FEATURE_DEVELOPMENT_PLANS: "false" });
    try {
      for (const [by, method, url, body] of everyAddress(x, planId)) {
        const res = await api(by, method, url, body, { on: off });
        expect(res.statusCode, `${method} ${url}`).toBe(404);
      }
    } finally {
      await off.close();
    }
  });
});

const SOME_ID = uuidv7();
const TEMPLATE = { name: "Samtal", questions: ["Vad har gått bra?", "Vad vill du öva på?"] };
/** Every address, with somebody who may call it for the adult's plan with the team. */
function everyAddress(
  x: World,
  planId: string,
  goalId = SOME_ID,
  followupId = SOME_ID,
): [string, Method, string, unknown?][] {
  const plan = `/development-plans/${planId}`;
  const group = `/groups/${x.groupId}`;
  const [me, coach, manager] = [x.adult.id, x.coach.id, x.club.manager.id];
  return [
    [manager, "GET", `/clubs/${x.club.id}/development-plan-settings`],
    [manager, "PUT", `/clubs/${x.club.id}/development-plan-settings`, { plansOn: true, ...REASON }],
    [coach, "GET", `${group}/development-plan-settings`],
    [coach, "PUT", `${group}/development-plan-settings`, { plansOn: true }],
    [coach, "GET", `${group}/development-plans`],
    [coach, "GET", `${group}/development-plan-offers`],
    [coach, "POST", `${group}/development-plan-offers`, { personId: x.mate.id }],
    [me, "GET", "/me/development-plans"],
    [me, "POST", "/me/development-plans", begin(x)],
    [me, "POST", `/me/development-plan-offers/${SOME_ID}/decline`],
    [me, "GET", plan],
    [me, "POST", `${plan}/consent`, YES],
    [me, "GET", `${plan}/download`],
    [me, "PUT", `${plan}/teams/${x.groupId}`],
    [me, "DELETE", `${plan}/teams/${x.otherGroupId}`],
    [me, "POST", `${plan}/goals`, { text: "Ett mål" }],
    [me, "PUT", `${plan}/goals/${goalId}`, { text: "Ett mål" }],
    [me, "PUT", `${plan}/goals/${goalId}/status`, { status: "active" }],
    [me, "GET", `${plan}/goals/${goalId}/exercises/${SOME_ID}`],
    [me, "DELETE", `${plan}/goals/${goalId}`],
    [me, "GET", `${plan}/followups`],
    [me, "POST", `${plan}/followups`, { text: "Hej" }],
    [me, "PUT", `${plan}/followups/${followupId}`, { text: "Hej igen" }],
    [me, "DELETE", `${plan}/followups/${followupId}`],
    [me, "GET", `${plan}/conversation`],
    [me, "POST", `${plan}/conversation/messages`, { text: "Hej" }],
    [me, "PUT", `${plan}/conversation/messages/${SOME_ID}`, { text: "Hej igen" }],
    [me, "DELETE", `${plan}/conversation/messages/${SOME_ID}`],
    [me, "PUT", `${plan}/conversation/read`, { messageId: SOME_ID }],
    [me, "POST", `${plan}/conversation/messages/${SOME_ID}/report`, { reason: "other" }],
    [me, "GET", `${plan}/goal-choices`],
    [me, "PUT", `${plan}/next-followup`, { day: null }],
    [me, "GET", `${plan}/followup-templates`],
    [manager, "GET", `/clubs/${x.club.id}/development-followup-templates`],
    [manager, "POST", `/clubs/${x.club.id}/development-followup-templates`, TEMPLATE],
    [manager, "PUT", `/clubs/${x.club.id}/development-followup-templates/${SOME_ID}`, TEMPLATE],
    [manager, "DELETE", `/clubs/${x.club.id}/development-followup-templates/${SOME_ID}`],
    [coach, "GET", `${plan}/draft`],
    [coach, "PUT", `${plan}/draft`, { text: "Utkast" }],
    [coach, "DELETE", `${plan}/draft`],
    [me, "POST", `${plan}/end`],
  ];
}

describe("who says yes (U1)", () => {
  it("is a guardian under 13, when the child has been asked", async () => {
    const x = await world();
    expect(await mine(x.parent.id, x.child.id)).toMatchObject({
      as: "guardian",
      canConsent: true,
      askChild: true,
    });
    const body = begin(x, { personId: x.child.id });
    expect(await refused(x.parent.id, "POST", "/me/development-plans", body)).toBe(
      "development_plan_child_not_asked",
    );
    expect((await mine(x.child.id)).canConsent).toBe(false);
    expect(await refused(x.child.id, "POST", "/me/development-plans", begin(x))).toBe(
      "development_plan_age",
    );
    const id = await childPlan(x);
    expect(await view(x.coach.id, id)).toMatchObject({ as: "leader", state: "open" });
    expect((await view(x.child.id, id)).can).toMatchObject({ decide: false, propose: true });
  });

  it("is the person and a guardian from 13: nobody reads or writes before both", async () => {
    const x = await world();
    // Begun by either; the other is asked.
    const id = await start(x, x.parent.id, { personId: x.teen.id });
    expect(await events(x.club.id, "waiting")).toEqual([{ clubId: x.club.id, planId: id }]);
    expect(await view(x.teen.id, id)).toMatchObject({
      state: "waiting",
      waitingFor: ["person"],
      can: { consent: true, propose: false, writeFollowup: false, end: true },
    });
    expect((await view(x.parent.id, id)).can.consent).toBe(false);
    expect(await status(x.coach.id, "GET", `/development-plans/${id}`)).toBe(404);
    expect(await teamPlans(x.coach.id, x.groupId)).toEqual([]);
    for (const by of [x.teen.id, x.parent.id]) {
      expect(await status(by, "POST", `/development-plans/${id}/goals`, { text: "Mål" })).toBe(403);
    }
    // A relative is no guardian here.
    expect(await status(x.relative.id, "POST", `/development-plans/${id}/consent`, YES)).toBe(404);
    expect(
      await refused(x.teen.id, "POST", `/development-plans/${id}/consent`, { textVersion: 99 }),
    ).toBe("development_plan_text");
    await ok(x.teen.id, "POST", `/development-plans/${id}/consent`, YES);
    await ok(x.teen.id, "POST", `/development-plans/${id}/consent`, YES);
    expect((await view(x.coach.id, id)).state).toBe("open");
    const { rows } = await admin(
      "SELECT person_yes_text, guardian_yes_text, guardian_yes_by_person_id FROM development_plans WHERE id = $1",
      [id],
    );
    expect(rows).toEqual([
      { person_yes_text: 1, guardian_yes_text: 1, guardian_yes_by_person_id: x.parent.id },
    ]);
  });

  it("is the person alone from 16", async () => {
    const x = await world();
    await setAge(x.teen.id, 16, -1);
    const body = begin(x, { personId: x.teen.id });
    expect(await refused(x.parent.id, "POST", "/me/development-plans", body)).toBe(
      "development_plan_age",
    );
    const id = await start(x, x.teen.id);
    expect((await view(x.coach.id, id)).state).toBe("open");
    // The guardian reads, and cannot end it.
    const plan = await view(x.parent.id, id);
    expect(plan.can).toMatchObject({ consent: false, end: false, download: true, propose: true });
    expect(await status(x.parent.id, "POST", `/development-plans/${id}/end`)).toBe(403);
  });

  it("asks somebody who turns 13 again, and the leaders wait", async () => {
    const x = await world();
    const id = await childPlan(x);
    const first = await write(x.parent.id, id, "Hon övar varje dag");
    await setAge(x.child.id, 13, 1);
    expect((await view(x.coach.id, id)).state).toBe("open");
    await setAge(x.child.id, 13);
    expect(await status(x.coach.id, "GET", `/development-plans/${id}`)).toBe(404);
    expect(await view(x.parent.id, id)).toMatchObject({ state: "waiting", waitingFor: ["person"] });
    // Nothing is deleted.
    expect((await followups(x.child.id, id)).map((f) => f.id)).toEqual([first]);
    await ok(x.child.id, "POST", `/development-plans/${id}/consent`, YES);
    expect((await view(x.coach.id, id)).state).toBe("open");
    // The child decides now, and the guardian writes no follow-ups.
    expect((await view(x.child.id, id)).can.decide).toBe(true);
    expect((await view(x.parent.id, id)).can).toMatchObject({
      decide: false,
      propose: true,
      writeFollowup: false,
      end: true,
    });
  });

  it("goes on at 16, and at 18 without the guardians", async () => {
    const x = await world();
    const id = await teenPlan(x);
    await setAge(x.teen.id, 16);
    expect((await view(x.coach.id, id)).state).toBe("open");
    await setAge(x.teen.id, 18, 1);
    expect((await view(x.parent.id, id)).as).toBe("guardian");
    await setAge(x.teen.id, 18);
    expect(await status(x.parent.id, "GET", `/development-plans/${id}`)).toBe(404);
    expect(await status(x.parent.id, "GET", `/me/development-plans?personId=${x.teen.id}`)).toBe(
      404,
    );
    expect((await view(x.coach.id, id)).readers.map((r) => r.as)).not.toContain("guardian");
    expect((await view(x.teen.id, id)).state).toBe("open");
  });

  it("is nobody without a birth date: no plan is started or agreed to, and the page can say why", async () => {
    const x = await world();
    const noDate = (id: string) => admin("UPDATE people SET birth_date = NULL WHERE id = $1", [id]);
    const waiting = await start(x, x.parent.id, { personId: x.teen.id });
    for (const id of [x.child.id, x.adult.id, x.teen.id]) await noDate(id);
    const tries: [string, string][] = [
      [x.parent.id, x.child.id],
      [x.child.id, x.child.id],
      [x.adult.id, x.adult.id],
    ];
    for (const [by, personId] of tries) {
      expect(await mine(by, personId)).toMatchObject({
        canConsent: false,
        birthDateMissing: true,
        askChild: false,
        items: [{ state: "none", teams: [{ groupId: x.groupId }] }],
      });
      const body = begin(x, { personId, childAsked: true });
      expect(await refused(by, "POST", "/me/development-plans", body)).toBe(
        "development_plan_birth_date",
      );
    }
    for (const by of [x.parent.id, x.teen.id]) {
      expect(await refused(by, "POST", `/development-plans/${waiting}/consent`, YES)).toBe(
        "development_plan_birth_date",
      );
      expect((await mine(by, x.teen.id)).items).toMatchObject([
        { state: "waiting", waitingFor: ["birth_date"] },
      ]);
    }
    expect((await mine(x.mate.id)).birthDateMissing).toBe(false);
    // Filled in, it goes on as at that age.
    await setAge(x.child.id, 11);
    await childPlan(x);
    // The leader's offer answers as to anybody, and nothing about the date.
    await noDate(x.mate.id);
    const url = `/groups/${x.groupId}/development-plan-offers`;
    for (const personId of [x.adult.id, x.mate.id, x.teen.id]) {
      const res = await api(x.coach.id, "POST", url, { personId });
      expect([res.statusCode, res.body]).toEqual([204, ""]);
    }
    const [offered] = (await mine(x.adult.id)).items;
    const decline = `/me/development-plan-offers/${offered!.offers[0]!.id}/decline`;
    expect(await refused(x.adult.id, "POST", decline)).toBe("development_plan_birth_date");
  });

  it("is not agreed any longer when the birth date is lost, and the guardians still read it", async () => {
    const x = await world();
    for (const [id, personId, others] of [
      [await childPlan(x), x.child.id, [x.parent.id]],
      [await teenPlan(x), x.teen.id, [x.parent.id]],
      [await adultPlan(x), x.adult.id, []],
    ] as [string, string, string[]][]) {
      const written = await write(x.coach.id, id);
      await ok(x.coach.id, "PUT", `/development-plans/${id}/draft`, { text: "Utkast" });
      await admin("UPDATE people SET birth_date = NULL WHERE id = $1", [personId]);
      for (const url of ["", "/followups", "/draft"]) {
        expect(await status(x.coach.id, "GET", `/development-plans/${id}${url}`)).toBe(404);
      }
      expect((await teamPlans(x.coach.id, x.groupId)).map((p) => p.id)).not.toContain(id);
      expect(await status(x.relative.id, "GET", `/development-plans/${id}`)).toBe(404);
      for (const by of [personId, ...others]) {
        const plan = await view(by, id);
        expect(plan).toMatchObject({ state: "waiting", waitingFor: ["birth_date"] });
        expect(plan.can).toEqual({
          ...{ consent: false, decide: false, teams: false, propose: false },
          ...{ writeFollowup: false, end: true, download: true },
        });
        expect(plan.readers.map((r) => r.as)).not.toContain("leader");
        expect((await followups(by, id)).map((f) => f.id)).toEqual([written]);
        expect(await status(by, "GET", `/development-plans/${id}/download`)).toBe(200);
        for (const what of ["goals", "followups"]) {
          const body = { text: "Nej" };
          expect(await status(by, "POST", `/development-plans/${id}/${what}`, body)).toBe(403);
        }
      }
      const file = await t.db.withSystem("test", { clubId: x.club.id }, (tx) =>
        s.developmentPlans.exportInTx(tx, x.club.id, personId, others[0] ?? personId),
      );
      expect(file!.plans).toMatchObject([{ id }]);
      await ok(others[0] ?? personId, "POST", `/development-plans/${id}/end`);
      // Not started again either, before the date is there.
      const body = begin(x, { personId, childAsked: true });
      expect(await refused(others[0] ?? personId, "POST", "/me/development-plans", body)).toBe(
        "development_plan_birth_date",
      );
    }
  });

  it("follows a guardian who acts for the child, as the guardian they are", async () => {
    const x = await world();
    const id = await childPlan(x);
    const res = await api(x.parent.id, "GET", `/development-plans/${id}`, undefined, {
      onBehalfOf: x.child.id,
    });
    expect(res.json<DevelopmentPlan>()).toMatchObject({ as: "guardian", can: { decide: true } });
    // Not for one child about another's plan.
    const other = await api(x.parent.id, "GET", `/development-plans/${id}`, undefined, {
      onBehalfOf: x.teen.id,
    });
    expect(other.statusCode).toBe(404);
  });
});

describe("an offer", () => {
  it("is answered the same to the leader whatever the person says", async () => {
    const x = await world();
    const { memberships } = s;
    const [no, silent, ended] = [
      await buildPerson(s),
      await buildPerson(s),
      await buildPerson(s),
    ] as const;
    for (const p of [no, silent, ended]) {
      await memberships.addMember(x.club.ctx, p.id);
      await memberships.addToGroup(x.club.ctx, x.groupId, p.id, "member");
      await memberships.addToGroup(x.club.ctx, x.otherGroupId, p.id, "member");
    }
    await ok(ended.id, "POST", `/development-plans/${await start(x, ended.id)}/end`);
    for (const p of [no, silent, ended]) await offer(x.coach.id, x.groupId, p.id);
    expect((await events(x.club.id, "offered")).length).toBe(2);
    const [mineNo] = (await mine(no.id)).items;
    expect(mineNo!.offers).toMatchObject([{ groupId: x.groupId, offeredBy: { id: x.coach.id } }]);
    await ok(no.id, "POST", `/me/development-plan-offers/${mineNo!.offers[0]!.id}/decline`);
    expect((await mine(no.id)).items[0]!.offers).toEqual([]);
    expect(
      await status(no.id, "POST", `/me/development-plan-offers/${mineNo!.offers[0]!.id}/decline`),
    ).toBe(404);

    const url = `/groups/${x.groupId}/development-plan-offers`;
    const sent = await ok<SentDevelopmentOffers>(x.coach.id, "GET", url);
    expect(sent.items.map((o) => o.person.id).sort()).toEqual([no.id, silent.id, ended.id].sort());
    expect(new Set(sent.items.map((o) => Object.keys(o).join()))).toEqual(
      new Set(["id,person,createdAt,expiresAt"]),
    );
    // Again, and by a colleague: the same answer, and whoever said no is left alone.
    for (const p of [no, silent, ended]) {
      const again = await api(x.coach.id, "POST", url, { personId: p.id });
      expect([again.statusCode, again.body]).toEqual([204, ""]);
      expect(await status(x.assistant.id, "POST", url, { personId: p.id })).toBe(204);
    }
    expect(await events(x.club.id, "offered")).toHaveLength(3);
    expect((await mine(no.id)).items[0]!.offers).toEqual([]);
    // One's own only: a colleague does not see who else has been asked.
    const colleague = await ok<SentDevelopmentOffers>(x.assistant.id, "GET", url);
    const own = new Set(sent.items.map((o) => o.id));
    expect(colleague.items.filter((o) => own.has(o.id))).toEqual([]);

    // Another team's leader is told nothing about a plan with this one.
    await start(x, silent.id);
    await offer(x.otherCoach.id, x.otherGroupId, silent.id);
    expect((await mine(silent.id)).items[0]!.offers).toMatchObject([{ groupId: x.otherGroupId }]);
    // This team's own leader has the plan already.
    expect(await refused(x.coach.id, "POST", url, { personId: silent.id })).toBe(
      "development_plan_exists",
    );
  });

  it("reaches a child's guardian, and is accepted by starting", async () => {
    const x = await world();
    await offer(x.coach.id, x.groupId, x.child.id);
    const [there] = (await mine(x.parent.id, x.child.id)).items;
    const decline = `/me/development-plan-offers/${there!.offers[0]!.id}/decline`;
    // The child does not answer for itself, nor does anybody else.
    expect(await refused(x.child.id, "POST", decline)).toBe("development_plan_age");
    for (const by of [x.coach, x.relative, x.mate, x.club.manager]) {
      expect(await status(by.id, "POST", decline)).toBe(404);
    }
    const id = await childPlan(x);
    expect((await mine(x.parent.id, x.child.id)).items).toMatchObject([
      { state: "open", planId: id, offers: [] },
    ]);
  });

  it("goes to somebody who takes part in the team, by the chat's rules", async () => {
    const x = await world();
    const url = `/groups/${x.groupId}/development-plan-offers`;
    for (const personId of [x.otherCoach.id, x.assistant.id, x.parent.id, x.coach.id, uuidv7()]) {
      expect(await status(x.coach.id, "POST", url, { personId }), personId).toBe(404);
    }
    // The assistant has no background check.
    const child = await api(x.assistant.id, "POST", url, { personId: x.child.id });
    expect([child.statusCode, child.json<{ detail: string }>().detail]).toEqual([
      403,
      "chat_background_check",
    ]);
  });

  it("is gone after 30 days", async () => {
    const x = await world();
    await offer(x.coach.id, x.groupId, x.adult.id);
    await admin(
      "UPDATE development_plan_offers SET created_at = now() - interval '30 days 1 hour' WHERE person_id = $1",
      [x.adult.id],
    );
    expect((await mine(x.adult.id)).items[0]!.offers).toEqual([]);
    const url = `/groups/${x.groupId}/development-plan-offers`;
    expect((await ok<SentDevelopmentOffers>(x.coach.id, "GET", url)).items).toEqual([]);
  });
});

describe("goals", () => {
  it("are active at once from whoever decides, and a proposal from others", async () => {
    const x = await world();
    const id = await childPlan(x);
    const own = await goal(x.parent.id, id);
    const proposed = await goal(x.coach.id, id, { text: "Titta upp", practice: "Rondo" });
    const childs = await goal(x.child.id, id, { text: "Göra mål" });
    const plan = await view(x.parent.id, id);
    const byId = new Map(plan.goals.map((g) => [g.id, g]));
    expect(byId.get(own)).toMatchObject({ status: "active", proposedAs: "guardian", mine: true });
    expect(byId.get(proposed)).toMatchObject({
      status: "proposed",
      proposedAs: "leader",
      proposedBy: { id: x.coach.id },
      text: "Titta upp",
      practice: "Rondo",
    });
    expect(byId.get(childs)).toMatchObject({ status: "proposed", proposedAs: "person" });
    const put = (by: string, goalId: string, to: string) =>
      api(by, "PUT", `/development-plans/${id}/goals/${goalId}/status`, { status: to });
    // Not the leader, nor the child under 13.
    for (const by of [x.coach.id, x.child.id]) {
      expect((await put(by, proposed, "active")).statusCode).toBe(403);
    }
    expect((await put(x.parent.id, proposed, "active")).statusCode).toBe(204);
    // From a proposal nothing but a yes; an active one is reached, and taken up again.
    expect((await put(x.parent.id, childs, "reached")).json()).toMatchObject({
      detail: "development_goal_status",
    });
    expect((await put(x.parent.id, own, "reached")).statusCode).toBe(204);
    expect((await put(x.parent.id, own, "active")).statusCode).toBe(204);
  });

  it("are at most three at a time", async () => {
    const x = await world();
    const id = await adultPlan(x);
    const ids = [
      await goal(x.adult.id, id),
      await goal(x.adult.id, id),
      await goal(x.adult.id, id),
    ];
    const goals = `/development-plans/${id}/goals`;
    expect(await refused(x.adult.id, "POST", goals, { text: "Fyra" })).toBe(
      "development_goals_active",
    );
    const proposed = await goal(x.coach.id, id);
    const active = { status: "active" };
    expect(await refused(x.adult.id, "PUT", `${goals}/${proposed}/status`, active)).toBe(
      "development_goals_active",
    );
    await ok(x.adult.id, "PUT", `${goals}/${ids[0]}/status`, { status: "closed" });
    await ok(x.adult.id, "PUT", `${goals}/${proposed}/status`, active);
    // And so many proposals.
    for (let n = 0; n < DEVELOPMENT_PLAN_LIMITS.proposedGoals; n++) await goal(x.coach.id, id);
    expect(await refused(x.coach.id, "POST", goals, { text: "En till" })).toBe(
      "development_plan_full",
    );
  });

  it("are the proposer's to change for a day, until somebody has said yes", async () => {
    const x = await world();
    const id = await adultPlan(x);
    const goals = `/development-plans/${id}/goals`;
    const [a, b] = [await goal(x.coach.id, id), await goal(x.coach.id, id)];
    await ok(x.coach.id, "PUT", `${goals}/${a}`, { text: "Nya ord" });
    expect(await refused(x.assistant.id, "PUT", `${goals}/${a}`, { text: "Andra ord" })).toBe(
      "development_goal_not_yours",
    );
    expect(await refused(x.assistant.id, "DELETE", `${goals}/${a}`)).toBe(
      "development_goal_not_yours",
    );
    await ok(x.adult.id, "PUT", `${goals}/${a}/status`, { status: "active" });
    expect(await refused(x.coach.id, "PUT", `${goals}/${a}`, { text: "Sent" })).toBe(
      "development_change_late",
    );
    await admin(
      "UPDATE development_goals SET created_at = now() - interval '25 hours' WHERE id = $1",
      [b],
    );
    expect(await refused(x.coach.id, "DELETE", `${goals}/${b}`)).toBe("development_change_late");
    // Whoever decides may always, but an agreed goal is closed, not deleted.
    await ok(x.adult.id, "PUT", `${goals}/${a}`, { text: "Mina ord" });
    await ok(x.adult.id, "DELETE", `${goals}/${b}`);
    expect(await refused(x.adult.id, "DELETE", `${goals}/${a}`)).toBe("development_goal_status");
    expect((await view(x.coach.id, id)).goals.map((g) => g.text)).toEqual(["Mina ord"]);
  });

  it("say that somebody else has changed the proposer's words, and never stop saying it", async () => {
    const x = await world();
    const id = await adultPlan(x);
    const [a, b] = [
      await goal(x.coach.id, id, { text: "Skott", practice: "Tio om dagen" }),
      await goal(x.adult.id, id),
    ];
    const put = (by: string, goalId: string, text: string, practice?: string) =>
      ok(by, "PUT", `/development-plans/${id}/goals/${goalId}`, { text, practice });
    const reworded = async (goalId: string) =>
      (await view(x.coach.id, id)).goals.find((g) => g.id === goalId)!.reworded;
    await put(x.coach.id, a, "Skott med vänster", "Tio om dagen");
    await put(x.adult.id, a, " Skott med vänster ", "Tio om dagen");
    await ok(x.adult.id, "PUT", `/development-plans/${id}/goals/${a}/status`, { status: "active" });
    expect(await reworded(a)).toBe(false);
    await put(x.adult.id, a, "Skott med vänster", "Fem om dagen");
    expect(await reworded(a)).toBe(true);
    await put(x.adult.id, a, "Skott med vänster", "Tio om dagen");
    expect(await reworded(a)).toBe(true);
    // One's own words are one's own.
    await put(x.adult.id, b, "Något annat");
    expect(await reworded(b)).toBe(false);
  });

  it("have exercises that everybody opens, and programmes that a leader is not told of", async () => {
    const x = await world();
    const id = await adultPlan(x);
    const item = await ok<TrainingItem>(x.coach.id, "POST", `/clubs/${x.club.id}/training-items`, {
      kind: "exercise",
      title: "Rondo fyra mot två",
      language: "sv",
    });
    const versionId = item.version.id;
    const goals = `/development-plans/${id}/goals`;
    // A version from nowhere, or a member's pick from the leaders' library.
    for (const [by, version] of [
      [x.coach.id, uuidv7()],
      [x.adult.id, versionId],
    ] as const) {
      expect(await refused(by, "POST", goals, { text: "Mål", exercises: [version] })).toBe(
        "training_plan_unknown",
      );
    }
    const goalId = await goal(x.coach.id, id, { exercises: [versionId] });
    await ok(x.adult.id, "PUT", "/me/training/consent", {
      textVersion: TRAINING_CONSENT_TEXT_VERSION,
    });
    const programme = await s.trainingProgrammes.add(actor(x.adult.id), {
      clientId: uuidv7(),
      content: { title: "Rehab för knät" },
    });
    // The person adds a programme and keeps the exercise.
    await ok(x.adult.id, "PUT", `${goals}/${goalId}`, {
      text: "Mål",
      exercises: [versionId],
      programmes: [programme.id],
    });
    const [forMe] = (await view(x.adult.id, id)).goals;
    expect(forMe).toMatchObject({
      exercises: [{ versionId, title: "Rondo fyra mot två" }],
      programmes: [{ id: programme.id, title: "Rehab för knät" }],
    });
    const leaders = await api(x.coach.id, "GET", `/development-plans/${id}`);
    expect(leaders.json<DevelopmentPlan>().goals[0]!.programmes).toEqual([]);
    expect(leaders.body).not.toContain("Rehab");
    expect(leaders.body).not.toContain(programme.id);
    for (const by of [x.adult.id, x.coach.id, x.assistant.id]) {
      expect(await ok(by, "GET", `${goals}/${goalId}/exercises/${versionId}`)).toMatchObject({
        id: versionId,
      });
    }
    // Only what is under the goal, and only a programme of one's own.
    expect(await status(x.adult.id, "GET", `${goals}/${goalId}/exercises/${uuidv7()}`)).toBe(404);
    for (const [by, programmes] of [
      [x.coach.id, [programme.id]],
      [x.adult.id, [uuidv7()]],
    ] as const) {
      expect(await refused(by, "POST", goals, { text: "Mål", programmes })).toBe(
        "development_plan_programme",
      );
    }
    // Deleting the programme takes it out of the plan.
    await s.trainingProgrammes.remove(actor(x.adult.id), programme.id);
    expect((await view(x.adult.id, id)).goals[0]!.programmes).toEqual([]);
  });

  it("tell a teenager's guardian that there is a programme, and no more", async () => {
    const x = await world();
    const id = await teenPlan(x);
    await ok(x.teen.id, "PUT", "/me/training/consent", {
      textVersion: TRAINING_CONSENT_TEXT_VERSION,
    });
    const programme = await s.trainingProgrammes.add(actor(x.teen.id), {
      clientId: uuidv7(),
      content: { title: "Hemligt program" },
    });
    const goalId = await goal(x.teen.id, id, { programmes: [programme.id] });
    expect((await view(x.parent.id, id)).goals).toMatchObject([
      { id: goalId, programmes: [{ id: programme.id, title: null }] },
    ]);
  });
});

describe("follow-ups", () => {
  it("are read by everybody at once, and kept as they are after a day", async () => {
    const x = await world();
    const id = await teenPlan(x);
    const goalId = await goal(x.teen.id, id);
    const url = `/development-plans/${id}/followups`;
    const { id: first } = await ok<{ id: string }>(x.coach.id, "POST", url, {
      text: "Du tittar upp oftare nu",
      goalId,
      day: bornYearsAgo(0, -3),
    });
    const second = await write(x.teen.id, id, "Det känns bättre");
    for (const by of [x.teen.id, x.parent.id, x.assistant.id, x.coach.id]) {
      expect((await followups(by, id)).map((f) => [f.id, f.writtenAs, f.goalId])).toEqual([
        [second, "person", null],
        [first, "leader", goalId],
      ]);
    }
    // The guardian of a teenager reads, and does not write one.
    expect(await status(x.parent.id, "POST", url, { text: "Hej" })).toBe(403);
    expect(await status(x.assistant.id, "PUT", `${url}/${first}`, { text: "Hej" })).toBe(404);
    await ok(x.coach.id, "PUT", `${url}/${first}`, { text: "Du tittar upp" });
    await admin(
      "UPDATE development_followups SET created_at = now() - interval '25 hours' WHERE id = $1",
      [first],
    );
    const late = { text: "Något annat" };
    expect(await refused(x.coach.id, "PUT", `${url}/${first}`, late)).toBe(
      "development_change_late",
    );
    expect(await refused(x.coach.id, "DELETE", `${url}/${first}`)).toBe("development_change_late");
    expect((await followups(x.coach.id, id)).map((f) => f.canChange)).toEqual([false, false]);
    // Nor by the database's own hand.
    await expect(
      admin("UPDATE development_followups SET sealed = 'x' WHERE id = $1", [first]),
    ).rejects.toThrow(/not changed/);
    await ok(x.teen.id, "DELETE", `${url}/${second}`);
  });

  it("are about a day that has been, page by page, and once for one client's ID", async () => {
    const x = await world();
    const id = await adultPlan(x);
    const url = `/development-plans/${id}/followups`;
    for (const day of [bornYearsAgo(0, 2), bornYearsAgo(1, -2)]) {
      expect(await refused(x.adult.id, "POST", url, { text: "Hej", day })).toBe(
        "development_followup_day",
      );
    }
    const clientId = uuidv7();
    for (let n = 0; n < 2; n++) {
      expect(await ok(x.adult.id, "POST", url, { text: "Hej", clientId })).toEqual({
        id: clientId,
      });
    }
    // Somebody else's ID tells nothing.
    expect(await status(x.coach.id, "POST", url, { text: "Hej", clientId })).toBe(404);
    const other = await start(x, x.mate.id);
    const elsewhere = `/development-plans/${other}/followups`;
    expect(await status(x.mate.id, "POST", elsewhere, { text: "Hej", clientId })).toBe(404);
    const later = await write(x.adult.id, id);
    const page = await ok<DevelopmentFollowupPage>(x.adult.id, "GET", `${url}?limit=1`);
    expect(page.items.map((f) => f.id)).toEqual([later]);
    const next = await ok<DevelopmentFollowupPage>(
      x.adult.id,
      "GET",
      `${url}?limit=1&cursor=${page.nextCursor}`,
    );
    expect(next).toMatchObject({ items: [{ id: clientId }], nextCursor: null });
  });

  it("start as a leader's draft that nobody else reads, for 14 days", async () => {
    const x = await world();
    const id = await adultPlan(x);
    const url = `/development-plans/${id}/draft`;
    const draft = async (by: string) => (await ok<DevelopmentDraft>(by, "GET", url)).draft;
    await ok(x.coach.id, "PUT", url, { text: "Inte klart" });
    await ok(x.coach.id, "PUT", url, { text: "Snart klart" });
    expect((await draft(x.coach.id))!.text).toBe("Snart klart");
    expect(await draft(x.assistant.id)).toBeNull();
    expect(await status(x.adult.id, "GET", url)).toBe(403);
    for (const by of [x.adult.id, x.assistant.id]) {
      for (const path of ["", "/followups"]) {
        expect((await api(by, "GET", `/development-plans/${id}${path}`)).body).not.toContain(
          "klart",
        );
      }
    }
    expect((await api(x.adult.id, "GET", `/development-plans/${id}/download`)).body).not.toContain(
      "klart",
    );
    // Not by a job either, nor by a colleague with the database's own tools.
    const count = sql`SELECT count(*)::int AS n FROM public.development_drafts`;
    for (const by of [x.assistant.id, x.adult.id, x.club.manager.id]) {
      const { rows } = await t.db.withTenant(actor(by, x.club.id), (tx) =>
        tx.execute<{ n: number }>(count),
      );
      expect(rows[0]!.n).toBe(0);
    }
    const { rows } = await t.db.withSystem("test", { clubId: x.club.id }, (tx) =>
      tx.execute<{ n: number }>(count),
    );
    expect(rows[0]!.n).toBe(0);
    // Changing it does not make it live longer; past its days a new one begins.
    await admin(
      "UPDATE development_drafts SET created_at = now() - interval '15 days' WHERE plan_id = $1",
      [id],
    );
    expect(await draft(x.coach.id)).toBeNull();
    await ok(x.coach.id, "PUT", url, { text: "Ett nytt" });
    expect((await draft(x.coach.id))!.text).toBe("Ett nytt");
    // Given, it is gone.
    await write(x.coach.id, id);
    expect(await draft(x.coach.id)).toBeNull();
  });

  it("to a child follow the chat's rules", async () => {
    const x = await world();
    const id = await childPlan(x);
    for (const [method, url, body] of [
      ["POST", `/development-plans/${id}/followups`, { text: "Hej" }],
      ["POST", `/development-plans/${id}/goals`, { text: "Hej" }],
    ] as [Method, string, unknown][]) {
      expect(await refused(x.assistant.id, method, url, body)).toBe("chat_background_check");
      await ok(x.coach.id, method, url, body);
    }
  });
});

describe("the next follow-up (part C)", () => {
  /** This many days from today where the clubs of the tests are. */
  const ahead = (days: number) =>
    localDate(new Date(Date.now() + days * 86_400_000), "Europe/Stockholm");
  const put = (by: string, planId: string, day: string | null) =>
    status(by, "PUT", `/development-plans/${planId}/next-followup`, { day });

  it("is chosen by whoever may write, from tomorrow to a year ahead, and seen by all who read", async () => {
    const x = await world();
    const id = await teenPlan(x);
    expect((await view(x.teen.id, id)).nextFollowupOn).toBeNull();
    // A guardian of somebody from 13 reads it, and writes nothing about how it goes.
    expect(await put(x.parent.id, id, ahead(7))).toBe(403);
    for (const [by, days] of [
      [x.teen.id, 7],
      [x.coach.id, 21],
      [x.teen.id, 1],
      [x.coach.id, DEVELOPMENT_PLAN_LIMITS.nextDays],
    ] as const) {
      expect(await put(by, id, ahead(days))).toBe(204);
      for (const reader of [x.teen.id, x.parent.id, x.coach.id]) {
        expect((await view(reader, id)).nextFollowupOn).toBe(ahead(days));
      }
    }
    for (const days of [-1, 0, DEVELOPMENT_PLAN_LIMITS.nextDays + 1]) {
      expect(
        await refused(x.teen.id, "PUT", `/development-plans/${id}/next-followup`, {
          day: ahead(days),
        }),
      ).toBe("development_next_day");
    }
    expect(await put(x.coach.id, id, null)).toBe(204);
    expect((await view(x.teen.id, id)).nextFollowupOn).toBeNull();
    // Nobody is told that it was chosen or moved: only that the plan was opened, and the day itself.
    expect(await events(x.club.id, "written")).toHaveLength(1);
    expect(await events(x.club.id, "followup_day")).toEqual([]);
    // A guardian decides and writes for a child under 13.
    expect(await put(x.parent.id, await childPlan(x), ahead(3))).toBe(204);
  });

  it("goes when somebody has written how it goes, but not for what was written before it", async () => {
    const x = await world();
    const id = await adultPlan(x);
    await put(x.coach.id, id, ahead(14));
    // Written yesterday without coverage, and sent now.
    await ok(x.adult.id, "POST", `/development-plans/${id}/followups`, {
      text: "Från i går",
      day: ahead(-1),
    });
    expect((await view(x.adult.id, id)).nextFollowupOn).toBe(ahead(14));
    await write(x.adult.id, id);
    expect((await view(x.adult.id, id)).nextFollowupOn).toBeNull();
    // A leader's draft is nobody's news.
    await put(x.coach.id, id, ahead(14));
    await ok(x.coach.id, "PUT", `/development-plans/${id}/draft`, { text: "Utkast" });
    expect((await view(x.adult.id, id)).nextFollowupOn).toBe(ahead(14));
  });

  it("is not there once it has passed, nor in a plan that is closed: nothing is late", async () => {
    const x = await world();
    const id = await adultPlan(x);
    await put(x.adult.id, id, ahead(5));
    await admin("UPDATE development_plans SET next_chosen_on = $2, next_on = $3 WHERE id = $1", [
      id,
      ahead(-9),
      ahead(-1),
    ]);
    expect((await view(x.adult.id, id)).nextFollowupOn).toBeNull();
    await put(x.adult.id, id, ahead(5));
    await ok(x.adult.id, "POST", `/development-plans/${id}/end`);
    expect((await view(x.adult.id, id)).nextFollowupOn).toBeNull();
    expect(await put(x.adult.id, id, ahead(5))).toBe(403);
    const { rows } = await admin("SELECT next_on FROM development_plans WHERE id = $1", [id]);
    expect(rows).toEqual([{ next_on: null }]);
    // The team's list says nothing of days, had or not.
    const y = await world();
    await put(y.adult.id, await adultPlan(y), ahead(5));
    expect((await teamPlans(y.coach.id, y.groupId)).map((p) => Object.keys(p).sort())).toEqual([
      ["changedAt", "id", "person"],
    ]);
  });

  it("is due on its own day at the club, for plans that are open and agreed", async () => {
    const x = await world();
    const [due, moved, off] = [await adultPlan(x), await start(x, x.mate.id), await teenPlan(x)];
    const set = (id: string, day: string) =>
      admin("UPDATE development_plans SET next_chosen_on = $2, next_on = $3 WHERE id = $1", [
        ...[id, ahead(-9), day],
      ]);
    await set(due, ahead(0));
    await set(moved, ahead(1));
    await set(off, ahead(0));
    const found = async () =>
      (
        await t.db.withSystem("test", {}, (tx) =>
          tx.execute<{ plan_id: string; day: string }>(
            sql`SELECT plan_id, followup_day::text AS day FROM app.development_followups_due()
              WHERE club_id = ${x.club.id}`,
          ),
        )
      ).rows;
    expect(await found()).toEqual(
      expect.arrayContaining([due, off].map((id) => ({ plan_id: id, day: ahead(0) }))),
    );
    expect(await found()).toHaveLength(2);
    // The teenager has become 13 and has not said yes; the team has turned plans off.
    await admin(
      "UPDATE development_plans SET person_yes_at = NULL, person_yes_text = NULL WHERE id = $1",
      [off],
    );
    expect((await found()).map((r) => r.plan_id)).toEqual([due]);
    await switchTeam(x.coach.id, x.groupId, false);
    expect(await found()).toEqual([]);
    // Only the system asks, and what has passed is forgotten.
    await set(due, ahead(-3));
    await found();
    const { rows } = await admin("SELECT next_on FROM development_plans WHERE id = $1", [due]);
    expect(rows).toEqual([{ next_on: null }]);
    await set(due, ahead(0));
    await switchTeam(x.coach.id, x.groupId, true);
    const asked = await t.db.withTenant({ ...actor(x.coach.id), clubId: x.club.id }, (tx) =>
      tx.execute(sql`SELECT * FROM app.development_followups_due()`),
    );
    expect(asked.rows).toEqual([]);
  });
});

describe("templates for a follow-up (part C)", () => {
  const items = async (by: string, url: string) =>
    (await ok<DevelopmentTemplates>(by, "GET", url)).items;

  it("are the club managers' to write, and read by whoever may write in a plan", async () => {
    const x = await world();
    const id = await teenPlan(x);
    const club = `/clubs/${x.club.id}/development-followup-templates`;
    const plan = `/development-plans/${id}/followup-templates`;
    expect(await items(x.teen.id, plan)).toEqual([]);
    const template = await ok<{ id: string }>(x.club.manager.id, "POST", club, TEMPLATE);
    expect(await items(x.club.manager.id, club)).toEqual([{ id: template.id, ...TEMPLATE }]);
    for (const by of [x.teen.id, x.coach.id]) {
      expect(await items(by, plan)).toEqual([{ id: template.id, ...TEMPLATE }]);
    }
    // Nobody else's: a guardian from 13 writes no follow-up.
    expect(await status(x.parent.id, "GET", plan)).toBe(403);
    for (const by of [x.coach.id, x.teen.id, x.parent.id]) {
      for (const [method, url] of [
        ["GET", club],
        ["POST", club],
        ["PUT", `${club}/${template.id}`],
        ["DELETE", `${club}/${template.id}`],
      ] as [Method, string][]) {
        const body = method === "GET" || method === "DELETE" ? undefined : TEMPLATE;
        expect([403, 404], `${method} ${url}`).toContain(await status(by, method, url, body));
      }
    }
    // Another club's managers, with the ID in hand, at both clubs' addresses.
    const y = await world();
    for (const url of [club, `/clubs/${y.club.id}/development-followup-templates`]) {
      expect(await status(y.club.manager.id, "PUT", `${url}/${template.id}`, TEMPLATE)).toBe(404);
      expect(await status(y.club.manager.id, "DELETE", `${url}/${template.id}`)).toBe(404);
    }
    expect(await items(x.club.manager.id, club)).toHaveLength(1);
  });

  it("change nothing that is written, when they are changed or deleted", async () => {
    const x = await world();
    const id = await adultPlan(x);
    const club = `/clubs/${x.club.id}/development-followup-templates`;
    const template = await ok<{ id: string }>(x.club.manager.id, "POST", club, TEMPLATE);
    const text = withDevelopmentTemplate("", TEMPLATE).trim();
    await write(x.coach.id, id, text);
    await ok(x.club.manager.id, "PUT", `${club}/${template.id}`, {
      name: "Nytt namn",
      questions: ["Något annat?"],
    });
    expect(await items(x.club.manager.id, club)).toEqual([
      { id: template.id, name: "Nytt namn", questions: ["Något annat?"] },
    ]);
    await ok(x.club.manager.id, "DELETE", `${club}/${template.id}`);
    expect(await status(x.club.manager.id, "DELETE", `${club}/${template.id}`)).toBe(404);
    expect((await followups(x.adult.id, id)).map((f) => f.text)).toEqual([text]);
  });

  it("are at most twenty, and not there while the club has plans off", async () => {
    const x = await world();
    const club = `/clubs/${x.club.id}/development-followup-templates`;
    for (let n = 0; n < DEVELOPMENT_PLAN_LIMITS.templates; n++)
      await ok(x.club.manager.id, "POST", club, { ...TEMPLATE, name: `Mall ${n}` });
    expect(await refused(x.club.manager.id, "POST", club, TEMPLATE)).toBe(
      "development_templates_full",
    );
    await switchClub(x.club, false);
    expect(await status(x.club.manager.id, "GET", club)).toBe(404);
    expect(await status(x.club.manager.id, "POST", club, TEMPLATE)).toBe(404);
  });
});

describe("works and badges under a goal (part C)", () => {
  /** The adult sings in a choir and is a scout; the coach leads neither, and the choir has works. */
  async function busy() {
    const x = await world();
    const [choir, troop] = [
      await s.groups.createGroup(x.club.ctx, { name: "Kören", kind: "training_group" }),
      await s.groups.createGroup(x.club.ctx, { name: "Scouterna", kind: "training_group" }),
    ];
    const conductor = await buildPerson(s);
    await s.memberships.addMember(x.club.ctx, conductor.id);
    for (const [group, key] of [
      [choir, "choir"],
      [troop, "scout_troop"],
    ] as const) {
      await ok(x.club.manager.id, "PUT", `/groups/${group.id}/profile`, { profile: { key } });
      await s.memberships.addToGroup(x.club.ctx, group.id, x.adult.id, "member");
      await s.memberships.addToGroup(x.club.ctx, group.id, conductor.id, "head_coach");
    }
    const addWork = async (title: string, more = {}) =>
      (
        await ok<{ id: string }>(conductor.id, "POST", `/groups/${choir.id}/works`, {
          title,
          ...more,
        })
      ).id;
    const badge = await ok<{ id: string }>(
      x.club.manager.id,
      "POST",
      `/clubs/${x.club.id}/badges`,
      {
        name: "Elden",
        description: "Gör upp eld",
      },
    );
    const planId = await adultPlan(x);
    const choices = (by: string, query = "") =>
      ok<DevelopmentGoalChoices>(by, "GET", `/development-plans/${planId}/goal-choices${query}`);
    return { ...x, choir, troop, conductor, addWork, badgeId: badge.id, planId, choices };
  }

  it("are those that the person sees, for whoever may write a goal", async () => {
    const x = await busy();
    const first = await x.addWork("Aftonen", { composer: "Hugo Alfvén" });
    const second = await x.addWork("Locus iste");
    expect(await x.choices(x.adult.id)).toEqual({
      works: [
        { id: second, title: "Locus iste", composer: null },
        { id: first, title: "Aftonen", composer: "Hugo Alfvén" },
      ],
      badges: [{ id: x.badgeId, name: "Elden", description: "Gör upp eld" }],
      nextCursor: null,
    });
    const page = await x.choices(x.adult.id, "?limit=1");
    expect(page).toMatchObject({ works: [{ id: second }], badges: [{ id: x.badgeId }] });
    expect(await x.choices(x.adult.id, `?limit=1&cursor=${page.nextCursor}`)).toMatchObject({
      works: [{ id: first }],
      badges: [],
      nextCursor: null,
    });
    // A leader is not told what the person does in groups they do not lead.
    expect(await x.choices(x.coach.id)).toEqual({ works: [], badges: [], nextCursor: null });
    const goals = `/development-plans/${x.planId}/goals`;
    for (const more of [{ works: [first] }, { badges: [x.badgeId] }]) {
      expect(await refused(x.coach.id, "POST", goals, { text: "Mål", ...more })).toBe(
        "development_goal_choice",
      );
    }
    expect(await refused(x.adult.id, "POST", goals, { text: "Mål", works: [uuidv7()] })).toBe(
      "development_goal_choice",
    );
    // Nor is one from another club, though it is there.
    const y = await busy();
    const others = await y.addWork("Någon annans");
    for (const more of [{ works: [others] }, { badges: [y.badgeId] }]) {
      expect(await refused(x.adult.id, "POST", goals, { text: "Mål", ...more })).toBe(
        "development_goal_choice",
      );
    }
    await goal(x.adult.id, x.planId, { works: [first], badges: [x.badgeId] });
    for (const by of [x.adult.id, x.coach.id]) {
      expect((await view(by, x.planId)).goals).toMatchObject([
        { works: [{ id: first, title: "Aftonen" }], badges: [{ id: x.badgeId, name: "Elden" }] },
      ]);
    }
    const copy = await api(x.adult.id, "GET", `/development-plans/${x.planId}/download`);
    for (const word of ["Aftonen", "Elden"]) expect(copy.body).toContain(word);
    const file = await t.db.withSystem("test", { clubId: x.club.id }, (tx) =>
      s.developmentPlans.exportInTx(tx, x.club.id, x.adult.id, x.adult.id),
    );
    expect(file!.plans[0]!.goals).toMatchObject([{ works: ["Aftonen"], badges: ["Elden"] }]);
  });

  it("disappear without a gap when they are taken away or not seen any more", async () => {
    const x = await busy();
    const [kept, deleted] = [await x.addWork("Kvar"), await x.addWork("Borttaget")];
    const goalId = await goal(x.adult.id, x.planId, {
      works: [kept, deleted],
      badges: [x.badgeId],
    });
    const shown = async () => {
      const res = await api(x.adult.id, "GET", `/development-plans/${x.planId}`);
      const [only] = res.json<DevelopmentPlan>().goals;
      return { body: res.body, works: only!.works.map((w) => w.id), badges: only!.badges.length };
    };
    await ok(x.conductor.id, "DELETE", `/groups/${x.choir.id}/works/${deleted}`);
    await ok(x.club.manager.id, "PATCH", `/clubs/${x.club.id}/badges/${x.badgeId}`, {
      archived: true,
    });
    const after = await shown();
    expect(after).toMatchObject({ works: [kept], badges: 0 });
    for (const gone of [deleted, "Borttaget", x.badgeId, "Elden"])
      expect(after.body).not.toContain(gone);

    // Out of the choir for a while: hidden, and a change of the words does not lose it.
    await admin(
      "UPDATE group_memberships SET valid_to = now() WHERE person_id = $1 AND group_id = $2",
      [...[x.adult.id, x.choir.id]],
    );
    expect(await shown()).toMatchObject({ works: [], badges: 0 });
    const url = `/development-plans/${x.planId}/goals/${goalId}`;
    await ok(x.adult.id, "PUT", url, { text: "Nya ord" });
    await ok(x.adult.id, "PUT", url, { text: "Nya ord igen", works: [] });
    await s.memberships.addToGroup(x.club.ctx, x.choir.id, x.adult.id, "member");
    expect(await shown()).toMatchObject({ works: [kept] });
    // Seen, and unticked: gone.
    await ok(x.adult.id, "PUT", url, { text: "Nya ord", works: [] });
    expect(await shown()).toMatchObject({ works: [] });
  });
});

describe("who reads", () => {
  it("is said to everybody who does, a leader without other teams' names", async () => {
    const x = await world();
    const id = await teenPlan(x);
    await s.memberships.addToGroup(x.club.ctx, x.otherGroupId, x.teen.id, "member");
    // Nobody new reads before the person has chosen it (U7).
    expect(await status(x.otherCoach.id, "GET", `/development-plans/${id}`)).toBe(404);
    // Chosen by the teenager, not by the guardian.
    const add = `/development-plans/${id}/teams/${x.otherGroupId}`;
    expect(await status(x.parent.id, "PUT", add)).toBe(403);
    expect(await status(x.coach.id, "PUT", add)).toBe(403);
    await ok(x.teen.id, "PUT", add);
    const own = await view(x.teen.id, id);
    expect(own.teams.map((g) => g.groupName)).toEqual(["F2015", "F2016"]);
    expect(own.readers.map((r) => [r.person.id, r.as, r.groupId]).sort()).toEqual(
      [
        [x.teen.id, "person", null],
        [x.parent.id, "guardian", null],
        [x.coach.id, "leader", x.groupId],
        [x.assistant.id, "leader", x.groupId],
        [x.otherCoach.id, "leader", x.otherGroupId],
      ].sort(),
    );
    const leaders = await api(x.coach.id, "GET", `/development-plans/${id}`);
    expect(leaders.json<DevelopmentPlan>().teams.map((g) => g.groupId)).toEqual([x.groupId]);
    expect(leaders.json<DevelopmentPlan>().readers).toHaveLength(5);
    expect(leaders.body).not.toContain(x.otherGroupId);
    expect((await view(x.otherCoach.id, id)).as).toBe("leader");
    // Taken away again, that team's leaders stop at once.
    await ok(x.teen.id, "DELETE", add);
    expect(await status(x.otherCoach.id, "GET", `/development-plans/${id}`)).toBe(404);
    // With no team it goes on, for the person.
    await ok(x.teen.id, "DELETE", `/development-plans/${id}/teams/${x.groupId}`);
    expect(await view(x.teen.id, id)).toMatchObject({ state: "open", readOnly: false });
    expect(await status(x.coach.id, "GET", `/development-plans/${id}`)).toBe(404);
  });

  it("is only the leaders of the very team, from their first to their last day", async () => {
    const x = await world();
    const id = await adultPlan(x);
    const reads = async (by: string) =>
      (await status(by, "GET", `/development-plans/${id}`)) === 200;
    const fresh = await buildPerson(s);
    await s.memberships.addMember(x.club.ctx, fresh.id);
    expect(await reads(fresh.id)).toBe(false);
    await s.memberships.addToGroup(x.club.ctx, x.groupId, fresh.id, "team_manager");
    expect(await reads(fresh.id)).toBe(true);
    await admin("UPDATE group_memberships SET valid_to = now() WHERE person_id = $1", [fresh.id]);
    expect(await reads(fresh.id)).toBe(false);
    // The role may have lost it.
    await admin(
      `DELETE FROM role_permissions WHERE club_id = $1 AND permission = 'group.development_plans.lead'
         AND role_id IN (SELECT id FROM roles WHERE club_id = $1 AND template_key = 'assistant_coach')`,
      [x.club.id],
    );
    expect(await reads(x.assistant.id)).toBe(false);
    expect(await reads(x.coach.id)).toBe(true);
  });

  it("nobody else reaches anything through any address", async () => {
    const x = await world();
    const planId = await teenPlan(x);
    const operator = await buildPerson(s);
    await addOperator(t, operator.id);
    const goalId = await goal(x.teen.id, planId, { text: "Hemligt mål" });
    const followupId = await write(x.coach.id, planId, "Hemlig uppföljning");
    const before = await followups(x.teen.id, planId);
    const addresses = everyAddress(x, planId, goalId, followupId).filter(
      ([, , url]) => url !== "/me/development-plans" && !url.startsWith("/clubs/"),
    );
    const strangers = {
      "leader of another team": x.otherCoach.id,
      "former leader": x.former.id,
      "club manager": x.club.manager.id,
      relative: x.relative.id,
      "another member": x.mate.id,
      operator: operator.id,
    };
    for (const [role, by] of Object.entries(strangers)) {
      for (const [, method, url, body] of addresses) {
        const res = await api(by, method, url, body);
        expect([403, 404], `${role}: ${method} ${url} ${res.body}`).toContain(res.statusCode);
        if (url.startsWith("/development-plans/"))
          expect(res.statusCode, `${role} ${url}`).toBe(404);
        expect(res.body).not.toContain("Hemlig");
      }
      expect(await status(by, "GET", `/me/development-plans?personId=${x.teen.id}`)).toBe(404);
      expect(
        await status(by, "POST", "/me/development-plans", begin(x, { personId: x.teen.id })),
      ).toBe(404);
    }
    // The leader's own addresses are nobody's else: not the person's, nor a guardian's.
    const teams = addresses.filter(([, , url]) => url.startsWith("/groups/"));
    for (const by of [x.teen.id, x.parent.id]) {
      for (const [, method, url, body] of teams) {
        expect([403, 404], url).toContain(await status(by, method, url, body));
        const behalf = await api(x.parent.id, method, url, body, { onBehalfOf: x.teen.id });
        expect([403, 404], url).toContain(behalf.statusCode);
      }
    }
    // And the person's are not the leader's.
    for (const [method, path, body] of [
      ["POST", "/consent", YES],
      ["POST", "/end"],
      ["GET", "/download"],
      ["DELETE", `/teams/${x.groupId}`],
      ["PUT", `/goals/${goalId}/status`, { status: "closed" }],
    ] as [Method, string, unknown?][]) {
      expect(await status(x.coach.id, method, `/development-plans/${planId}${path}`, body)).toBe(
        403,
      );
    }
    expect(await followups(x.teen.id, planId)).toEqual(before);
    expect((await view(x.teen.id, planId)).goals).toHaveLength(1);
  });

  it("another club finds nothing, with the IDs in hand", async () => {
    const [x, y] = [await world(), await world()];
    const id = await adultPlan(x);
    for (const by of [y.coach.id, y.club.manager.id, y.adult.id]) {
      for (const url of [
        `/development-plans/${id}`,
        `/development-plans/${id}/followups`,
        `/groups/${x.groupId}/development-plans`,
        `/groups/${x.groupId}/development-plan-offers`,
        `/clubs/${x.club.id}/development-plan-settings`,
      ]) {
        expect(await status(by, "GET", url), url).toBe(404);
      }
    }
    // Somebody in both clubs has a plan in each, and each club's leaders its own.
    await s.memberships.addMember(y.club.ctx, x.adult.id);
    await s.memberships.addToGroup(y.club.ctx, y.groupId, x.adult.id, "member");
    const second = await start(y, x.adult.id);
    expect((await mine(x.adult.id)).items.map((i) => i.planId).sort()).toEqual([id, second].sort());
    // Not with the other club's team.
    expect(await status(x.adult.id, "PUT", `/development-plans/${id}/teams/${y.groupId}`)).toBe(
      404,
    );
    for (const [by, readable] of [
      [x.coach.id, id],
      [y.coach.id, second],
    ] as const) {
      const codes = [id, second].map((p) => status(by, "GET", `/development-plans/${p}`));
      expect(await Promise.all(codes)).toEqual(
        [id, second].map((p) => (p === readable ? 200 : 404)),
      );
    }
  });

  it("marks a protected person, whom only their leaders see", async () => {
    const x = await world();
    const id = await adultPlan(x);
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [x.adult.id]);
    expect((await teamPlans(x.coach.id, x.groupId)).map((p) => [p.id, p.person.protected])).toEqual(
      [[id, true]],
    );
    expect((await view(x.coach.id, id)).person.protected).toBe(true);
    // No notice or event has a name.
    const { rows } = await admin<{ found: boolean }>(
      `SELECT coalesce(bool_or(payload::text ILIKE '%' || $2 || '%'), false) AS found FROM outbox.events
       WHERE type LIKE 'development_plan.%' AND payload->>'clubId' = $1`,
      [x.club.id, x.adult.familyName],
    );
    expect(rows[0]!.found).toBe(false);
  });
});

describe("reading ends at the next request", () => {
  const ends: [string, (x: World, id: string) => Promise<unknown>][] = [
    ["the person ends the plan", (x, id) => ok(x.adult.id, "POST", `/development-plans/${id}/end`)],
    ["the club turns it off", (x) => switchClub(x.club, false)],
    ["the team turns it off", (x) => switchTeam(x.coach.id, x.groupId, false)],
    [
      "the person takes the team away",
      (x, id) => ok(x.adult.id, "DELETE", `/development-plans/${id}/teams/${x.groupId}`),
    ],
    [
      "the person leaves the team",
      (x) =>
        admin("UPDATE group_memberships SET valid_to = now() WHERE person_id = $1", [x.adult.id]),
    ],
    [
      "the team is archived",
      (x) => admin("UPDATE groups SET archived_at = now() WHERE id = $1", [x.groupId]),
    ],
    [
      "the leader stops leading",
      (x) =>
        admin("UPDATE group_memberships SET valid_to = now() WHERE person_id = $1", [x.coach.id]),
    ],
  ];
  for (const [name, end] of ends) {
    it(`when ${name}`, async () => {
      const x = await world();
      const id = await adultPlan(x);
      const goalId = await goal(x.adult.id, id);
      await write(x.coach.id, id);
      await end(x, id);
      const plan = `/development-plans/${id}`;
      for (const [method, url, body] of [
        ["GET", plan],
        ["GET", `${plan}/followups`],
        ["GET", `${plan}/draft`],
        ["POST", `${plan}/followups`, { text: "Hej" }],
        ["POST", `${plan}/goals`, { text: "Hej" }],
        ["PUT", `${plan}/goals/${goalId}`, { text: "Hej" }],
      ] as [Method, string, unknown?][]) {
        expect(await status(x.coach.id, method, url, body), `${method} ${url}`).toBe(404);
      }
      const list = await api(x.coach.id, "GET", `/groups/${x.groupId}/development-plans`);
      if (list.statusCode === 200) expect(list.json<TeamDevelopmentPlans>().items).toEqual([]);
      // The person still has it.
      expect(await followups(x.adult.id, id)).toHaveLength(1);
    });
  }

  it("and being in the team again does not start it", async () => {
    const x = await world();
    const id = await adultPlan(x);
    await admin("UPDATE group_memberships SET valid_to = now() WHERE person_id = $1", [x.adult.id]);
    await s.memberships.addToGroup(x.club.ctx, x.groupId, x.adult.id, "member");
    expect(await status(x.coach.id, "GET", `/development-plans/${id}`)).toBe(404);
    await ok(x.adult.id, "PUT", `/development-plans/${id}/teams/${x.groupId}`);
    expect((await view(x.coach.id, id)).as).toBe("leader");
  });

  it("turned off, the person reads and downloads it for 90 days, and writes nothing", async () => {
    const x = await world();
    const id = await adultPlan(x);
    await switchTeam(x.coach.id, x.groupId, false);
    expect(await events(x.club.id, "turned_off")).toEqual([
      { clubId: x.club.id, groupId: x.groupId },
    ]);
    const plan = await view(x.adult.id, id);
    const in90 = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
    expect(plan).toMatchObject({
      state: "open",
      readOnly: true,
      deletedOn: in90,
      can: { decide: false, teams: true, propose: false, writeFollowup: false, download: true },
    });
    expect(
      await status(x.adult.id, "POST", `/development-plans/${id}/followups`, { text: "Hej" }),
    ).toBe(403);
    expect(await status(x.adult.id, "GET", `/development-plans/${id}/download`)).toBe(200);
    await switchTeam(x.coach.id, x.groupId, true);
    expect(await view(x.adult.id, id)).toMatchObject({ readOnly: false, deletedOn: null });
    await switchClub(x.club, false);
    expect((await mine(x.adult.id)).items).toMatchObject([
      { state: "open", readOnly: true, deletedOn: in90, teams: [] },
    ]);
  });
});

describe("ending it, and a copy to take along", () => {
  it("hides it at once, and it can be started again with a new yes and a new choice", async () => {
    const x = await world();
    const id = await teenPlan(x);
    await write(x.teen.id, id, "Mina ord");
    // Either of those who said yes ends it.
    await ok(x.parent.id, "POST", `/development-plans/${id}/end`);
    const plan = await view(x.teen.id, id);
    expect(plan).toMatchObject({ state: "ended", readOnly: true, teams: [], waitingFor: [] });
    expect(plan.deletedOn).toBe(new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10));
    expect(plan.readers.map((r) => r.as)).not.toContain("leader");
    expect(await status(x.teen.id, "POST", `/development-plans/${id}/end`)).toBe(403);
    expect(await start(x, x.teen.id)).toBe(id);
    // The old yes of the guardian does not count.
    expect(await status(x.coach.id, "GET", `/development-plans/${id}`)).toBe(404);
    await ok(x.parent.id, "POST", `/development-plans/${id}/consent`, YES);
    expect((await followups(x.coach.id, id)).map((f) => f.text)).toEqual(["Mina ord"]);
    expect(await refused(x.teen.id, "POST", "/me/development-plans", begin(x))).toBe(
      "development_plan_exists",
    );
  });

  it("is a text without names, in the reader's language", async () => {
    const x = await world();
    const id = await teenPlan(x);
    await goal(x.coach.id, id, { text: "Titta upp", practice: "Rondo" });
    await write(x.teen.id, id, "Det känns bättre");
    await write(x.coach.id, id, "Du är modig");
    const url = `/development-plans/${id}/download`;
    const res = await api(x.teen.id, "GET", url, undefined, { language: "sv" });
    expect(res.headers["content-type"]).toContain("text/plain");
    expect(res.headers["cache-control"]).toBe("no-store");
    for (const words of [
      ...["Utvecklingsplan", "Förslag (Ledare", "Titta upp", "Övar på:", "Rondo", "Du är modig"],
      ...[", Du\nDet känns bättre", ", Ledare\n"],
    ]) {
      expect(res.body).toContain(words);
    }
    expect(res.body).not.toContain(x.coach.familyName);
    const guardians = await api(x.parent.id, "GET", url, undefined, { language: "en" });
    expect(guardians.body).toContain("Development plan");
    expect(guardians.body).toContain(", The person\nDet känns bättre");
  });
});

describe("what is kept where", () => {
  it("the words are sealed, and in no log, event or history", async () => {
    const x = await world();
    const id = await teenPlan(x);
    await goal(x.teen.id, id, { text: "Hemligtord" });
    await write(x.coach.id, id, "Hemligtord");
    await ok(x.coach.id, "PUT", `/development-plans/${id}/draft`, { text: "Hemligtord" });
    const nextDay = localDate(new Date(Date.now() + 9 * 86_400_000), "Europe/Stockholm");
    await ok(x.teen.id, "PUT", `/development-plans/${id}/next-followup`, { day: nextDay });
    await ok(x.club.manager.id, "POST", `/clubs/${x.club.id}/development-followup-templates`, {
      name: "Hemligmall",
      questions: ["Hemligfråga?"],
    });
    const { rows: told } = await admin<{ found: boolean }>(
      `SELECT bool_or(v LIKE '%Hemlig%' OR (v LIKE '%development_plan%' AND v LIKE $1)) AS found FROM (
         SELECT h::text AS v FROM history.record_changes h WHERE club_id = $2
         UNION ALL SELECT e::text FROM audit.events e WHERE club_id = $2
         UNION ALL SELECT payload::text FROM outbox.events WHERE payload->>'clubId' = $2::text) x`,
      [`%"next_on": "${nextDay}%`, x.club.id],
    );
    expect(told[0]!.found).toBe(false);
    const { rows } = await admin<Record<string, boolean>>(
      `SELECT (SELECT bool_or(g::text LIKE '%Hemligtord%') FROM development_goals g) AS goals,
        (SELECT bool_or(f::text LIKE '%Hemligtord%') FROM development_followups f) AS followups,
        (SELECT bool_or(d::text LIKE '%Hemligtord%') FROM development_drafts d) AS drafts,
        (SELECT bool_or(e::text LIKE '%Hemligtord%') FROM audit.events e) AS audit,
        (SELECT bool_or(o::text LIKE '%Hemligtord%') FROM outbox.events o) AS outbox,
        (SELECT bool_or(old_values::text LIKE $1 OR new_values::text LIKE $1) FROM history.record_changes
          WHERE table_name LIKE 'public.development%') AS history`,
      [`%${x.teen.id}%`],
    );
    expect(rows[0]).toEqual({
      goals: false,
      followups: false,
      drafts: false,
      audit: false,
      outbox: false,
      history: false,
    });
    const { rows: recorded } = await admin<{ action: string }>(
      `SELECT DISTINCT action FROM audit.events WHERE resource_id = $1 ORDER BY action`,
      [id],
    );
    expect(recorded.map((r) => r.action)).toEqual([
      "development_plan.consented",
      "development_plan.followup_planned",
      "development_plan.followup_written",
      "development_plan.goal_written",
      "development_plan.team_added",
    ]);
    // The club's log says that the switches were turned, and nothing about a plan.
    const log = await ok<AuditPage>(
      x.club.manager.id,
      "GET",
      `/clubs/${x.club.id}/audit-events?limit=100`,
    );
    const actions = log.items.map((e) => e.action);
    expect(actions).toContain("club.development_plans.changed");
    expect(actions.filter((a) => a.startsWith("development_plan."))).toEqual([]);
  });

  it("the database's own tools of the application give a row to those who read it", async () => {
    const x = await world();
    const id = await teenPlan(x);
    await goal(x.teen.id, id);
    await write(x.coach.id, id);
    await offer(x.coach.id, x.groupId, x.mate.id);
    const seen = async (by: string) =>
      t.db.withTenant(actor(by, x.club.id), async (tx) => {
        const { rows } = await tx.execute<{ n: number; offers: number }>(sql`
          SELECT (SELECT count(*)::int FROM public.development_plans)
              + (SELECT count(*)::int FROM public.development_plan_groups)
              + (SELECT count(*)::int FROM public.development_goals)
              + (SELECT count(*)::int FROM public.development_followups) AS n,
            (SELECT count(*)::int FROM public.development_plan_offers) AS offers`);
        return rows[0]!;
      });
    for (const by of [x.teen.id, x.parent.id, x.assistant.id]) {
      expect(await seen(by)).toEqual({ n: 4, offers: 0 });
    }
    expect(await seen(x.coach.id)).toEqual({ n: 4, offers: 1 });
    expect(await seen(x.mate.id)).toEqual({ n: 0, offers: 1 });
    for (const by of [x.club.manager.id, x.otherCoach.id, x.former.id, x.relative.id]) {
      expect(await seen(by)).toEqual({ n: 0, offers: 0 });
    }
  });
});

describe("the policy and the database", () => {
  it("count the same yeses at every age", async () => {
    await t.db.withSystem("test", {}, async (tx) => {
      for (const age of [null, 5, 12, 13, 15, 16, 17, 18, 40])
        for (const person of [true, false])
          for (const guardian of [true, false]) {
            const { rows } = await tx.execute<{ agreed: boolean }>(sql`
              SELECT app.development_plan_agreed(${age === null ? null : bornYearsAgo(age)}::date,
                ${person}, ${guardian}) AS agreed`);
            expect(rows[0]!.agreed, JSON.stringify({ age, person, guardian })).toBe(
              developmentPlanWaitsFor(age, { person, guardian }).length === 0,
            );
          }
    });
  });

  it("let the same people in, and name the same readers, whatever has changed", async () => {
    const x = await world();
    const ids = [await adultPlan(x), await teenPlan(x), await childPlan(x)];
    // Waits for a guardian; and one of a leader of the team, who also plays in the other.
    await s.memberships.addToGroup(x.club.ctx, x.otherGroupId, x.assistant.id, "member");
    ids.push(await start(x, x.assistant.id, { groupId: x.otherGroupId }));
    const people = [
      ...[x.coach, x.assistant, x.otherCoach, x.former, x.club.manager],
      ...[x.mate, x.adult, x.parent, x.relative, x.child, x.teen],
    ];
    const compare = async (what: string) => {
      const audience = new Map<string, Set<string>>();
      const from = new Map<string, string | null>();
      for (const id of ids) {
        const { rows } = await t.db.withSystem("test", {}, (tx) =>
          tx.execute<{ person_id: string }>(
            sql`SELECT person_id FROM app.development_plan_audience(${id}::uuid)`,
          ),
        );
        audience.set(id, new Set(rows.map((r) => r.person_id)));
        // Its conversation: the same people, each from the same moment as the policy has it.
        const { rows: talk } = await t.db.withSystem("test", {}, (tx) =>
          tx.execute<{ person_id: string; since: string | null }>(sql`
            SELECT person_id, CASE WHEN isfinite(readable_from)
              THEN to_char(readable_from AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END AS since
            FROM app.development_conversation_readers(${id}::uuid)
            WHERE readable_from IS NOT NULL`),
        );
        expect(new Set(talk.map((r) => r.person_id)), what).toEqual(audience.get(id));
        for (const r of talk) from.set(`${id} ${r.person_id}`, r.since);
      }
      for (const { id: by } of people) {
        const readable = await t.db.withTenant(actor(by, x.club.id), async (tx) => {
          const { rows } = await tx.execute<{ ids: string[] }>(
            sql`SELECT app.development_plans_readable() AS ids`,
          );
          return rows[0]!.ids;
        });
        for (const id of ids) {
          const label = `${what}: ${by} ${id}`;
          expect((await status(by, "GET", `/development-plans/${id}`)) === 200, label).toBe(
            readable.includes(id),
          );
          expect(audience.get(id)!.has(by), label).toBe(readable.includes(id));
          const talk = await api(by, "GET", `/development-plans/${id}/conversation`);
          expect(talk.statusCode === 200, label).toBe(readable.includes(id));
          if (talk.statusCode === 200) {
            const { readsFrom } = talk.json<DevelopmentConversation>();
            expect(readsFrom, label).toBe(from.get(`${id} ${by}`));
          }
        }
      }
    };
    await compare("at first");
    const noDate = (id: string) => admin("UPDATE people SET birth_date = NULL WHERE id = $1", [id]);
    for (const p of [x.child, x.teen, x.adult]) await noDate(p.id);
    await compare("three without a birth date");
    await setAge(x.adult.id, 30);
    await setAge(x.teen.id, 15);
    await setAge(x.child.id, 13);
    await compare("the child has turned 13");
    await setAge(x.teen.id, 18);
    await compare("the teenager is 18");
    await switchTeam(x.otherCoach.id, x.otherGroupId, false);
    await compare("the other team off");
    await ok(x.adult.id, "POST", `/development-plans/${ids[0]}/end`);
    await compare("the adult's ended");
    await switchClub(x.club, false);
    await compare("the club off");
    // Some 700 requests: 7 seconds on a fast machine, over 30 on CI's slowest.
  }, 120_000);
});

describe("export, merging and erasure", () => {
  it("the file has everything in the plan, for the person and a guardian", async () => {
    const x = await world();
    const id = await teenPlan(x);
    await goal(x.coach.id, id, { text: "Titta upp" });
    await write(x.coach.id, id, "Bra");
    await ok(x.coach.id, "PUT", `/development-plans/${id}/draft`, { text: "Utkast" });
    const file = (requester: string, subject: string) =>
      t.db.withSystem("test", { clubId: x.club.id }, (tx) =>
        s.developmentPlans.exportInTx(tx, x.club.id, subject, requester),
      );
    for (const by of [x.teen.id, x.parent.id]) {
      const own = await file(by, x.teen.id);
      expect(own).toMatchObject({
        plans: [
          {
            id,
            ended: false,
            personYesText: 1,
            guardianYesText: 1,
            groupIds: [x.groupId],
            goals: [{ text: "Titta upp", status: "proposed", proposedAs: "leader" }],
            followups: [{ text: "Bra", writtenAs: "leader" }],
          },
        ],
        written: [],
      });
      expect(JSON.stringify(own)).not.toContain("Utkast");
    }
    expect(await file(x.coach.id, x.teen.id)).toBeNull();
    // What the leader wrote is in the leader's, without in whose plan.
    const leaders = await file(x.coach.id, x.coach.id);
    expect(leaders).toMatchObject({ plans: [], written: [{ text: "Bra" }] });
    expect(JSON.stringify(leaders)).not.toContain(id);
    // As long as they read it.
    await ok(x.teen.id, "POST", `/development-plans/${id}/end`);
    expect((await file(x.coach.id, x.coach.id))!.written).toEqual([]);
  });

  it("a merge takes the plan along, and undoing it gives it back", async () => {
    const x = await world();
    const kept = await buildPerson(s, { birthDate: "1990-01-01" });
    const duplicate = await buildPerson(s, {
      givenName: kept.givenName,
      familyName: kept.familyName,
      birthDate: "1990-01-01",
    });
    for (const p of [kept, duplicate]) await s.memberships.addMember(x.club.ctx, p.id);
    await s.memberships.addToGroup(x.club.ctx, x.groupId, duplicate.id, "member");
    const id = await start(x, duplicate.id);
    await write(x.coach.id, id, "Hej");
    await admin("DELETE FROM accounts WHERE person_id = $1", [duplicate.id]);
    const merge = await s.merge.merge(x.club.ctx, kept.id, duplicate.id);
    expect((await teamPlans(x.coach.id, x.groupId)).map((p) => [p.id, p.person.id])).toEqual([
      [id, kept.id],
    ]);
    expect((await followups(kept.id, id)).map((f) => f.text)).toEqual(["Hej"]);
    // The date of the person kept is what counts.
    await admin("UPDATE people SET birth_date = NULL WHERE id = $1", [kept.id]);
    expect(await teamPlans(x.coach.id, x.groupId)).toEqual([]);
    expect((await view(kept.id, id)).waitingFor).toEqual(["birth_date"]);
    await admin("UPDATE people SET birth_date = '1990-01-01' WHERE id = $1", [kept.id]);
    await s.merge.undo(x.club.ctx, merge.id);
    expect((await teamPlans(x.coach.id, x.groupId)).map((p) => p.person.id)).toEqual([
      duplicate.id,
    ]);
  });

  it("erasing somebody takes their plan, and leaves what they wrote in others'", async () => {
    const x = await world();
    const [own, others] = [await adultPlan(x), await start(x, x.mate.id)];
    await goal(x.adult.id, own);
    await write(x.coach.id, own, "Om den som raderas");
    await write(x.coach.id, others, "Kvar");
    await ok(x.coach.id, "PUT", `/development-plans/${others}/draft`, { text: "Utkast" });
    await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [x.adult.id]);
    await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [x.coach.id]);
    const { rows } = await admin(
      `SELECT (SELECT count(*)::int FROM development_plans WHERE id = $1) AS plans,
        (SELECT count(*)::int FROM development_goals WHERE plan_id = $1) AS goals,
        (SELECT count(*)::int FROM development_followups WHERE plan_id = $1) AS followups,
        (SELECT count(*)::int FROM development_drafts WHERE plan_id = $2) AS drafts,
        (SELECT count(*)::int FROM history.record_changes WHERE table_name LIKE 'public.development%'
          AND record_id = $1) AS history`,
      [own, others],
    );
    expect(rows[0]).toEqual({ plans: 0, goals: 0, followups: 0, drafts: 0, history: 0 });
    expect(await followups(x.mate.id, others)).toMatchObject([
      { text: "Kvar", writtenAs: "leader" },
    ]);
  });
});
