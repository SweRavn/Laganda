// SPDX-License-Identifier: AGPL-3.0-only
// The conversation in a development plan (P3.41 part B, ADR 0103 decision 7;
// docs/dpia-development-plan.md) through the HTTP API: who reads it and from
// when, who writes and when nobody does, what is changed or taken back, that no
// other part of the chat knows of it, "Anmäl" and the officers' reading, how
// long it is kept, and what a file, a merge and an erasure do with it.

import { sql } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { createKeyring, generateKeyBase64, parseMasterKeys } from "@laganda/server-kit/crypto";
import {
  type ChatMessagePage,
  type ChatReportDetail,
  type ChatReportPage,
  DEVELOPMENT_PLAN_TEXT_VERSION,
  type DevelopmentConversation,
  uuidv7,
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

type Method = "GET" | "PUT" | "DELETE" | "POST";
async function api(personId: string, method: Method, url: string, body?: unknown, on = app) {
  return on.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: {
        authorization: `Bearer ${await devToken(personId, { mfa: true })}`,
        "accept-language": "sv",
      },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
async function ok<T = null>(by: string, method: Method, url: string, body?: unknown): Promise<T> {
  const res = await api(by, method, url, body);
  expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeLessThan(300);
  return res.body ? res.json<T>() : (null as T);
}
const status = async (by: string, method: Method, url: string, body?: unknown) =>
  (await api(by, method, url, body)).statusCode;
const admin = <R extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
) => t.query<R>("admin", text, values);

const setAge = (personId: string, years: number) =>
  admin(
    `UPDATE people SET birth_date = current_date - make_interval(years => $2, days => 40)
     WHERE id = $1`,
    [personId, years],
  );

interface World {
  club: BuiltClub;
  groupId: string;
  coach: BuiltPerson;
  assistant: BuiltPerson;
  mate: BuiltPerson;
  parent: BuiltPerson;
  teen: { id: string };
  planId: string;
}
/** A team with two leaders, and a teenager (15) with a plan that everybody has said yes to. */
async function world(features: readonly string[] = ["chat"]): Promise<World> {
  const club = await buildClub(s);
  await subscribeToFeatures(t, [club.id], features);
  const group = await s.groups.createGroup(club.ctx, { name: "F2011", kind: "team" });
  const join = (id: string, fn: "member" | "head_coach" | "assistant_coach") =>
    s.memberships.addToGroup(club.ctx, group.id, id, fn);
  const [coach, assistant, mate, parent] = [
    await buildPerson(s),
    await buildPerson(s),
    await buildPerson(s),
    await buildPerson(s),
  ];
  for (const p of [coach, assistant, mate]) await s.memberships.addMember(club.ctx, p.id);
  await join(coach.id, "head_coach");
  await join(assistant.id, "assistant_coach");
  await join(mate.id, "member");
  await buildBackgroundCheck(s, club, coach.id);
  const { child: teen } = await s.guardianships.addChild(actor(parent.id), {
    givenName: "Oskar",
    familyName: parent.familyName,
    birthDate: "2012-01-01",
  });
  await setAge(teen.id, 15);
  await s.memberships.addMember(club.ctx, teen.id);
  await join(teen.id, "member");
  await ok(club.manager.id, "PUT", `/clubs/${club.id}/development-plan-settings`, {
    plansOn: true,
    withoutAssessment: { reason: "Styrelsen har pratat om det" },
  });
  await ok(coach.id, "PUT", `/groups/${group.id}/development-plan-settings`, { plansOn: true });
  const yes = { textVersion: DEVELOPMENT_PLAN_TEXT_VERSION };
  const { id: planId } = await ok<{ id: string }>(teen.id, "POST", "/me/development-plans", {
    clubId: club.id,
    groupId: group.id,
    ...yes,
  });
  await ok(parent.id, "POST", `/development-plans/${planId}/consent`, yes);
  return { club, groupId: group.id, coach, assistant, mate, parent, teen, planId };
}

const talk = (x: { planId: string }) => `/development-plans/${x.planId}/conversation`;
const read = (by: string, x: World, query = "") =>
  ok<DevelopmentConversation>(by, "GET", `${talk(x)}${query}`);
const texts = async (by: string, x: World) => (await read(by, x)).items.map((m) => m.text);
const say = async (by: string, x: World, text: string, more: Record<string, unknown> = {}) =>
  (await ok<{ id: string }>(by, "POST", `${talk(x)}/messages`, { text, ...more })).id;
const chatOf = async (x: World) =>
  (
    await admin<{ chat_id: string }>("SELECT chat_id FROM development_plans WHERE id = $1", [
      x.planId,
    ])
  ).rows[0]!.chat_id;
/** The same moments in time, some days earlier. */
const daysAgo = async (x: World, days: number) => {
  for (const [table, column] of [
    ["development_plan_groups", "created_at"],
    ["development_plans", "created_at"],
  ]) {
    await admin(
      `UPDATE ${table} SET ${column} = ${column} - make_interval(days => $2)
       WHERE ${table === "development_plans" ? "id" : "plan_id"} = $1`,
      [x.planId, days],
    );
  }
  await admin(
    `UPDATE group_memberships SET valid_from = valid_from - make_interval(days => $2)
     WHERE group_id = $1`,
    [x.groupId, days],
  );
};
const cleanUp = () =>
  t.db.withSystem("test", {}, async (tx) => {
    await tx.execute(sql`SELECT app.clean_up_development_plans()`);
  });
const count = async (table: string, where: string, value: string) =>
  (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`, [value]))
    .rows[0]!.n;

describe("who reads and writes", () => {
  it("is everybody who reads the plan, and nobody else", async () => {
    const x = await world();
    expect(await read(x.teen.id, x)).toEqual({
      ...{ items: [], nextCursor: null, unread: 0 },
      ...{ canWrite: true, closed: null, readsFrom: null },
    });
    await say(x.teen.id, x, "Får jag stå i mål?");
    await say(x.parent.id, x, "Han övar hemma");
    await say(x.coach.id, x, "Ja, på lördag");
    for (const by of [x.teen.id, x.parent.id, x.coach.id, x.assistant.id]) {
      const { items, unread, canWrite } = await read(by, x);
      expect(items.map((m) => [m.text, m.writtenAs])).toEqual([
        ["Ja, på lördag", "leader"],
        ["Han övar hemma", "guardian"],
        ["Får jag stå i mål?", "person"],
      ]);
      expect(items.filter((m) => m.mine)).toHaveLength(by === x.assistant.id ? 0 : 1);
      expect(items.every((m) => m.author !== null)).toBe(true);
      expect(canWrite).toBe(true);
      // One's own last message is as far as one has read.
      expect(unread).toBe({ [x.teen.id]: 2, [x.parent.id]: 1, [x.coach.id]: 0 }[by] ?? 3);
    }
    const message = (await read(x.teen.id, x)).items[0]!.id;
    for (const by of [x.mate.id, x.club.manager.id]) {
      for (const [method, path, body] of [
        ["GET", ""],
        ["POST", "/messages", { text: "Hej" }],
        ["PUT", `/messages/${message}`, { text: "Hej" }],
        ["DELETE", `/messages/${message}`],
        ["PUT", "/read", { messageId: message }],
        ["POST", `/messages/${message}/report`, { reason: "other" }],
      ] as [Method, string, unknown?][]) {
        expect(await status(by, method, `${talk(x)}${path}`, body), `${method} ${path}`).toBe(404);
      }
    }
  });

  it("a leader reads from the day they came, and nothing the day they stop", async () => {
    const x = await world();
    const before = await say(x.teen.id, x, "Före den nya");
    const fresh = await buildPerson(s);
    await s.memberships.addMember(x.club.ctx, fresh.id);
    await s.memberships.addToGroup(x.club.ctx, x.groupId, fresh.id, "assistant_coach");
    const { items, readsFrom, unread } = await read(fresh.id, x);
    expect([items, unread]).toEqual([[], 0]);
    expect(Date.parse(readsFrom!)).toBeGreaterThan(Date.now() - 60_000);
    await say(x.teen.id, x, "Efter den nya");
    expect(await texts(fresh.id, x)).toEqual(["Efter den nya"]);
    expect(await texts(x.assistant.id, x)).toEqual(["Efter den nya", "Före den nya"]);
    // Nor with the ID in hand.
    expect(
      await status(fresh.id, "POST", `${talk(x)}/messages/${before}/report`, { reason: "other" }),
    ).toBe(404);
    expect(await status(fresh.id, "PUT", `${talk(x)}/read`, { messageId: before })).toBe(404);
    await admin("UPDATE group_memberships SET valid_to = now() WHERE person_id = $1", [fresh.id]);
    expect(await status(fresh.id, "GET", talk(x))).toBe(404);
  });

  it("the database gives the application a message only for those who read it", async () => {
    const x = await world();
    const id = await say(x.teen.id, x, "Hej");
    await ok(x.teen.id, "PUT", `${talk(x)}/messages/${id}`, { text: "Hej hej" });
    const seen = (by: string) =>
      t.db.withTenant(actor(by, x.club.id), async (tx) => {
        const { rows } = await tx.execute<{ n: number }>(sql`
          SELECT ((SELECT count(*) FROM public.chat_messages)
            + (SELECT count(*) FROM public.chat_message_versions))::int AS n`);
        return rows[0]!.n;
      });
    for (const by of [x.teen, x.parent, x.coach, x.assistant]) expect(await seen(by.id)).toBe(2);
    for (const by of [x.mate, x.club.manager]) expect(await seen(by.id)).toBe(0);
  });

  it("at 18 without the guardians, and the person is told once", async () => {
    const x = await world();
    await say(x.parent.id, x, "Hej");
    await setAge(x.teen.id, 18);
    expect(await status(x.parent.id, "GET", talk(x))).toBe(404);
    expect(await read(x.teen.id, x)).toMatchObject({ canWrite: true, closed: null });
    await admin(
      "UPDATE development_plans SET created_at = now() - interval '1 year' WHERE id = $1",
      [x.planId],
    );
    const told = () =>
      t.db.withSystem("test", {}, async (tx) => {
        const { rows } = await tx.execute<{ plan_id: string }>(
          sql`SELECT plan_id FROM app.development_plans_of_adults()`,
        );
        return rows.filter((r) => r.plan_id === x.planId).length;
      });
    expect(await told()).toBe(1);
    expect(await told()).toBe(0);
  });
});

describe("nobody writes", () => {
  const closes: [string, string, (x: World) => Promise<unknown>][] = [
    [
      "when somebody under 18 has no guardian in it",
      "no_guardian",
      (x) =>
        admin(
          "UPDATE guardianships SET valid_to = now(), status = 'ended' WHERE ward_person_id = $1",
          [x.teen.id],
        ),
    ],
    [
      "without a birth date",
      "waiting",
      (x) => admin("UPDATE people SET birth_date = NULL WHERE id = $1", [x.teen.id]),
    ],
    [
      "while it waits for a yes",
      "waiting",
      (x) =>
        admin(
          "UPDATE development_plans SET person_yes_at = NULL, person_yes_text = NULL WHERE id = $1",
          [x.planId],
        ),
    ],
    [
      "when the plan is ended",
      "closed",
      (x) => ok(x.teen.id, "POST", `/development-plans/${x.planId}/end`),
    ],
    [
      "when the team turns plans off",
      "closed",
      (x) =>
        ok(x.coach.id, "PUT", `/groups/${x.groupId}/development-plan-settings`, { plansOn: false }),
    ],
    [
      "when the person has left the team",
      "no_team",
      (x) =>
        admin("UPDATE group_memberships SET valid_to = now() WHERE person_id = $1", [x.teen.id]),
    ],
  ];
  for (const [name, reason, close] of closes) {
    it(name, async () => {
      const x = await world();
      const id = await say(x.teen.id, x, "Hej");
      await close(x);
      const view = await read(x.teen.id, x);
      expect(view).toMatchObject({ canWrite: false, closed: reason, items: [{ text: "Hej" }] });
      for (const by of [x.teen, x.parent, x.coach]) {
        const res = await status(by.id, "POST", `${talk(x)}/messages`, { text: "Nej" });
        expect([403, 404]).toContain(res);
      }
      expect(await status(x.teen.id, "PUT", `${talk(x)}/messages/${id}`, { text: "Nej" })).toBe(
        403,
      );
      // To take back and to report stay possible.
      await ok(x.teen.id, "DELETE", `${talk(x)}/messages/${id}`);
    });
  }

  it("who may not write to a child in the chat, or is muted", async () => {
    const x = await world();
    expect(await status(x.assistant.id, "POST", `${talk(x)}/messages`, { text: "Hej" })).toBe(
      await status(x.assistant.id, "POST", `/development-plans/${x.planId}/followups`, {
        text: "Hej",
      }),
    );
    await admin(
      `INSERT INTO chat_mutes (club_id, person_id, muted_by_person_id, until)
       VALUES ($1, $2, $3, now() + interval '1 hour')`,
      [x.club.id, x.parent.id, x.club.manager.id],
    );
    const res = await api(x.parent.id, "POST", `${talk(x)}/messages`, { text: "Hej" });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.body).toContain("chat_muted");
  });

  it("in a club without the chat, and what is written can still be read and reported", async () => {
    const x = await world();
    const id = await say(x.teen.id, x, "Hej");
    const off = await createTestApp({ ...env, FEATURE_CHAT: "false" });
    try {
      const view = await api(x.coach.id, "GET", talk(x), undefined, off);
      expect(view.json()).toMatchObject({
        closed: "chat",
        canWrite: false,
        items: [{ text: "Hej" }],
      });
      const written = await api(x.coach.id, "POST", `${talk(x)}/messages`, { text: "Hej" }, off);
      expect(written.statusCode).toBe(404);
      const url = `${talk(x)}/messages/${id}/report`;
      expect((await api(x.coach.id, "POST", url, { reason: "self_harm" }, off)).statusCode).toBe(
        201,
      );
    } finally {
      await off.close();
    }
  });
});

describe("a message", () => {
  it("points at a goal of the plan, for as long as the goal is there", async () => {
    const x = await world();
    const goal = await ok<{ id: string }>(
      x.coach.id,
      "POST",
      `/development-plans/${x.planId}/goals`,
      {
        text: "Skott med vänster",
      },
    );
    await say(x.coach.id, x, "Om målet", { goalId: goal.id });
    expect((await read(x.teen.id, x)).items[0]!.goalId).toBe(goal.id);
    expect(
      await status(x.coach.id, "POST", `${talk(x)}/messages`, { text: "Hej", goalId: uuidv7() }),
    ).toBe(404);
    await ok(x.coach.id, "DELETE", `/development-plans/${x.planId}/goals/${goal.id}`);
    expect((await read(x.teen.id, x)).items[0]).toMatchObject({ text: "Om målet", goalId: null });
  });

  it("is changed by its writer, with what it said before; and taken back", async () => {
    const x = await world();
    const id = await say(x.coach.id, x, "Klockan fem");
    const url = `${talk(x)}/messages/${id}`;
    for (const by of [x.teen, x.assistant]) {
      expect(await status(by.id, "PUT", url, { text: "Annat" })).toBe(403);
      expect(await status(by.id, "DELETE", url)).toBe(403);
    }
    await ok(x.coach.id, "PUT", url, { text: "Klockan sex" });
    const [changed] = (await read(x.parent.id, x)).items;
    expect(changed).toMatchObject({ text: "Klockan sex", earlier: [{ text: "Klockan fem" }] });
    expect(changed!.editedAt).not.toBeNull();
    await ok(x.coach.id, "DELETE", url);
    for (const by of [x.parent, x.coach]) {
      expect((await read(by.id, x)).items[0]).toMatchObject({
        text: "",
        earlier: [],
        hidden: "sender",
      });
    }
    expect(await status(x.coach.id, "PUT", url, { text: "Igen" })).toBeGreaterThanOrEqual(400);
  });

  it("is written once for one client's ID, comes page by page, and is new until it is read", async () => {
    const x = await world();
    const clientId = uuidv7();
    expect(await say(x.teen.id, x, "Ett", { clientId })).toBe(clientId);
    expect(await say(x.teen.id, x, "Ett", { clientId })).toBe(clientId);
    // Nobody else's message can be found out, or taken over, with its ID.
    const taken = { text: "Två", clientId };
    expect(await status(x.parent.id, "POST", `${talk(x)}/messages`, taken)).toBeGreaterThanOrEqual(
      400,
    );
    for (const text of ["Två", "Tre"]) await say(x.teen.id, x, text);
    const first = await read(x.coach.id, x, "?limit=2");
    expect(first.items.map((m) => m.text)).toEqual(["Tre", "Två"]);
    const rest = await read(x.coach.id, x, `?limit=2&cursor=${first.nextCursor}`);
    expect([rest.items.map((m) => m.text), rest.nextCursor]).toEqual([["Ett"], null]);
    expect(first.unread).toBe(3);
    await ok(x.coach.id, "PUT", `${talk(x)}/read`, { messageId: first.items[1]!.id });
    expect((await read(x.coach.id, x)).unread).toBe(1);
    // Never backwards.
    await ok(x.coach.id, "PUT", `${talk(x)}/read`, { messageId: clientId });
    expect((await read(x.coach.id, x)).unread).toBe(1);
  });

  it("is sealed, and in no log, event or history", async () => {
    const x = await world();
    const id = await say(x.teen.id, x, "Hemligtord");
    await ok(x.teen.id, "PUT", `${talk(x)}/messages/${id}`, { text: "Hemligtord igen" });
    const { rows } = await admin<Record<string, boolean>>(
      `SELECT (SELECT bool_or(m::text LIKE '%Hemligt%') FROM chat_messages m) AS messages,
        (SELECT bool_or(v::text LIKE '%Hemligt%') FROM chat_message_versions v) AS versions,
        (SELECT bool_or(e::text LIKE '%Hemligt%') FROM audit.events e) AS audit,
        (SELECT bool_or(o::text LIKE '%Hemligt%') FROM outbox.events o) AS outbox,
        (SELECT bool_or(h.old_values::text LIKE '%' || m.sealed || '%' OR h.new_values::text LIKE '%' || m.sealed || '%')
          FROM history.record_changes h, chat_messages m WHERE m.id = $1) AS history`,
      [id],
    );
    expect(rows[0]).toEqual({
      ...{ messages: false, versions: false, audit: false, outbox: false, history: false },
    });
  });

  it("is nowhere else in the chat: no list, no address, no member", async () => {
    const x = await world();
    await say(x.teen.id, x, "Hej");
    const chatId = await chatOf(x);
    for (const by of [x.teen, x.parent, x.coach, x.club.manager]) {
      const list = await ok<{ items: { id: string }[] }>(by.id, "GET", "/me/chats");
      expect(list.items.map((c) => c.id)).not.toContain(chatId);
      for (const [method, path, body] of [
        ["GET", ""],
        ["GET", "/messages"],
        ["POST", "/messages", { id: uuidv7(), body: "Hej" }],
        ["POST", "/join", {}],
        ["POST", "/reports", { reason: "other" }],
      ] as [Method, string, unknown?][]) {
        const res = await status(by.id, method, `/clubs/${x.club.id}/chats/${chatId}${path}`, body);
        expect(res, `${method} ${path}`).toBe(404);
      }
    }
    expect(await count("chat_members", "chat_id = $1", chatId)).toBe(0);
    expect(
      await count("outbox.events", "type LIKE 'chat.%' AND payload->>'chatId' = $1", chatId),
    ).toBe(0);
  });
});

describe('"Anmäl"', () => {
  async function reported() {
    const x = await world();
    const officers = [await buildPerson(s), await buildPerson(s)] as const;
    for (const p of officers) {
      await s.memberships.addMember(x.club.ctx, p.id);
      await s.roles.assignRole(x.club.ctx, p.id, "safeguarding_officer");
    }
    await s.roles.assignRole(x.club.ctx, x.coach.id, "safeguarding_officer");
    const message = await say(x.coach.id, x, "Säg inget hemma");
    expect(
      await status(x.coach.id, "POST", `${talk(x)}/messages/${message}/report`, {
        reason: "other",
      }),
    ).toBeGreaterThanOrEqual(400);
    const { id } = await ok<{ id: string }>(
      x.teen.id,
      "POST",
      `${talk(x)}/messages/${message}/report`,
      { reason: "unsafe_contact" },
    );
    const reports = `/clubs/${x.club.id}/safeguarding/reports`;
    return { x, officers, message, id, reports, url: `${reports}/${id}` };
  }

  it("goes to the officers and never to the one it is about, who is told nothing", async () => {
    const { x, officers, id, reports, url } = await reported();
    const list = await ok<ChatReportPage>(officers[0].id, "GET", reports);
    expect(list.items).toMatchObject([
      { id, developmentPlan: true, chatName: null, hasChildren: true },
    ]);
    expect((await ok<ChatReportPage>(x.coach.id, "GET", reports)).items).toEqual([]);
    for (const [method, path, body] of [
      ["GET", ""],
      ["GET", "/messages"],
      ["POST", "/reads", {}],
      ["POST", "/close", { outcome: "no_action" }],
    ] as [Method, string, unknown?][]) {
      const res = await status(x.coach.id, method, `${url}${path}`, body);
      expect(res, `${method} ${path}`).toBe(404);
    }
    expect(JSON.stringify(await read(x.coach.id, x))).not.toContain("report");
  });

  it("two officers together read it; they hide a message and mute its writer", async () => {
    const { x, officers, message, url } = await reported();
    const [one, two] = officers.map((o) => o.id) as [string, string];
    expect(await status(one, "GET", `${url}/messages`)).toBeGreaterThanOrEqual(400);
    await ok(one, "POST", `${url}/reads`, {});
    const { canConfirm } = await ok<ChatReportDetail>(two, "GET", url);
    // Not by the one it is about, with the ID in hand.
    expect(await status(x.coach.id, "POST", `${url}/reads/${canConfirm}/confirm`, {})).toBe(409);
    await ok(two, "POST", `${url}/reads/${canConfirm}/confirm`, {});
    const page = await ok<ChatMessagePage>(one, "GET", `${url}/messages`);
    expect(page.items.map((m) => m.body)).toEqual(["Säg inget hemma"]);
    // Only through the case.
    expect(await status(one, "GET", talk(x))).toBe(404);
    await ok(one, "POST", `${url}/hide`, { messageId: message });
    expect((await read(x.teen.id, x)).items[0]).toMatchObject({ hidden: "moderator", text: "" });
    await ok(one, "POST", `/clubs/${x.club.id}/safeguarding/mutes`, {
      personId: x.coach.id,
      hours: 24,
    });
    const muted = await api(x.coach.id, "POST", `${talk(x)}/messages`, { text: "Hej" });
    expect(muted.body).toContain("chat_muted");
  });

  it("keeps the conversation when the plan goes, until the case is closed", async () => {
    const { x, officers, message, url } = await reported();
    const chatId = await chatOf(x);
    await ok(x.teen.id, "POST", `/development-plans/${x.planId}/end`);
    await admin(
      "UPDATE development_plans SET ended_at = now() - interval '31 days' WHERE id = $1",
      [x.planId],
    );
    await cleanUp();
    expect(await count("development_plans", "id = $1", x.planId)).toBe(0);
    expect(await count("chat_messages", "id = $1", message)).toBe(1);
    await ok(officers[0].id, "POST", `${url}/close`, { outcome: "referred" });
    await cleanUp();
    expect(await count("chat_messages", "chat_id = $1", chatId)).toBe(0);
    // The case itself stays, without the words.
    expect((await ok<ChatReportDetail>(officers[0].id, "GET", url)).report.status).toBe("closed");
  });
});

describe("how long it is kept", () => {
  it("as long as the plan, and a message three years", async () => {
    const x = await world();
    const old = await say(x.teen.id, x, "Gammalt");
    await ok(x.teen.id, "PUT", `${talk(x)}/messages/${old}`, { text: "Gammalt och ändrat" });
    await say(x.teen.id, x, "Nytt");
    await daysAgo(x, 1200);
    const then = new Date(Date.now() - 1100 * 86_400_000);
    const oldId = `${then
      .getTime()
      .toString(16)
      .padStart(12, "0")
      .replace(/^(.{8})/, "$1-")}-7${old.slice(15)}`;
    await admin(
      `WITH v AS (DELETE FROM chat_message_versions WHERE message_id = $1)
       DELETE FROM chat_messages WHERE id = $1`,
      [old],
    );
    await admin(
      `INSERT INTO chat_messages (id, club_id, chat_id, sender_person_id, body, sealed, created_at)
       SELECT $1::uuid, club_id, chat_id, sender_person_id, '', sealed, $2 FROM chat_messages
       WHERE chat_id = $3 LIMIT 1`,
      [oldId, then.toISOString(), await chatOf(x)],
    );
    const chatId = await chatOf(x);
    // The conversation is as old as its first message.
    await admin("UPDATE chats SET created_at = $2 WHERE id = $1", [chatId, then.toISOString()]);
    expect(await count("chat_messages", "chat_id = $1", chatId)).toBe(2);
    await cleanUp();
    expect(await texts(x.coach.id, x)).toEqual(["Nytt"]);
    await admin("DELETE FROM development_plans WHERE id = $1", [x.planId]);
    await cleanUp();
    expect(await count("chats", "id = $1", chatId)).toBe(0);
    expect(await count("development_plan_reads", "plan_id = $1", x.planId)).toBe(0);
  });

  it("an erasure takes the person's, and leaves what they wrote in others'", async () => {
    const x = await world();
    await say(x.teen.id, x, "Om mig");
    await say(x.coach.id, x, "Svar");
    const chatId = await chatOf(x);
    await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [x.coach.id]);
    expect(await texts(x.teen.id, x)).toEqual(["Svar", "Om mig"]);
    await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [x.teen.id]);
    expect(await count("chats", "id = $1", chatId)).toBe(0);
    expect(await count("chat_messages", "chat_id = $1", chatId)).toBe(0);
  });

  it("the copy and the file have it, without what others took back", async () => {
    const x = await world();
    await say(x.teen.id, x, "Jag vill stå i mål");
    await say(x.coach.id, x, "Bra idé");
    await ok(x.coach.id, "DELETE", `${talk(x)}/messages/${await say(x.coach.id, x, "Fel")}`);
    const copy = await api(x.teen.id, "GET", `/development-plans/${x.planId}/download`);
    expect(copy.body).toContain(", Du\nJag vill stå i mål");
    expect(copy.body).toContain(", Ledare\nBra idé");
    expect(copy.body).not.toContain("Fel");
    const file = (requester: string, subject: string) =>
      t.db.withSystem("test", { clubId: x.club.id }, (tx) =>
        s.developmentPlans.exportInTx(tx, x.club.id, subject, requester),
      );
    for (const by of [x.teen.id, x.parent.id]) {
      expect((await file(by, x.teen.id))!.plans[0]!.conversation.map((m) => m.text)).toEqual([
        "Jag vill stå i mål",
        "Bra idé",
      ]);
    }
    const leaders = (await file(x.coach.id, x.coach.id))!;
    expect(leaders.wrote.map((m) => m.text)).toEqual(["Bra idé", "Fel"]);
    expect(leaders.plans).toEqual([]);
  });

  it("a merge takes it along with the plan", async () => {
    const x = await world();
    await say(x.teen.id, x, "Hej");
    const kept = await buildPerson(s, { birthDate: "1990-01-01" });
    const duplicate = await buildPerson(s, {
      ...{ givenName: kept.givenName, familyName: kept.familyName, birthDate: "1990-01-01" },
    });
    for (const p of [kept, duplicate]) await s.memberships.addMember(x.club.ctx, p.id);
    await s.memberships.addToGroup(x.club.ctx, x.groupId, duplicate.id, "member");
    const { id: planId } = await ok<{ id: string }>(duplicate.id, "POST", "/me/development-plans", {
      ...{ clubId: x.club.id, groupId: x.groupId, textVersion: DEVELOPMENT_PLAN_TEXT_VERSION },
    });
    const other = { ...x, planId };
    await say(x.coach.id, other, "Välkommen");
    await admin("DELETE FROM accounts WHERE person_id = $1", [duplicate.id]);
    await s.merge.merge(x.club.ctx, kept.id, duplicate.id);
    expect(await texts(kept.id, other)).toEqual(["Välkommen"]);
  });
});
