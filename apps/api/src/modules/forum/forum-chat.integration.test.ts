// SPDX-License-Identifier: AGPL-3.0-only
// A chat for a forum's members (P3.42 part C2, ADR 0104, docs/dpia-forum.md
// section 10) through the HTTP API, the live connection, and in the database
// on its own. Each test names the decisions (G1 to G9) it is about.

import type { AddressInfo } from "node:net";

import { sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import {
  FORUM_RULES_VERSION,
  type ForumChatMessage,
  type ForumChatMessagePage,
  type ForumDecisionPage,
  type ForumEntry,
  type ForumMemberPage,
  type ForumRequestPage,
  type ForumThreadPage,
  type OpsForumDecisionPage,
  type OpsForumReportPage,
  type OwnForumPostPage,
  type RealtimeTicket,
  type SubjectForum,
  uuidv7,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";

import {
  actor,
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
let operator: BuiltPerson;
let product: string;
let clubA: BuiltClub;
let clubB: BuiltClub;
/** They moderate; `ute` and `bo` are members once let in, `outsider` never is. */
let first: BuiltPerson;
let second: BuiltPerson;
let ute: BuiltPerson;
let bo: BuiltPerson;
let outsider: BuiltPerson;

const TEXT = "Hemligheten om kapten Krok";
const HIDE = { ground: "person", reason: "Den nämner en medlem." };

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
  });
  await app.app.listen({ port: 0, host: "127.0.0.1" });
  await addOperator(t, (await buildPerson(s)).id, { label: "Alla" });
  operator = await buildPerson(s, { givenName: "Moa", familyName: "Moderator" });
  await addOperator(t, operator.id, { label: "Moa", capabilities: ["forum"] });
  const { rows } = await admin<{ id: string }>(
    "UPDATE forums SET reach = 'clubs', subjects_on = true RETURNING id",
  );
  product = rows[0]!.id;
});
beforeEach(async () => {
  clubA = await buildClub(s, { name: "Ankan IF" });
  clubB = await buildClub(s, { name: "Bävern IF" });
  for (const club of [clubA, clubB]) {
    await admin("INSERT INTO forum_clubs (forum_id, open_to_club_id) VALUES ($1, $2)", [
      ...[product, club.id],
    ]);
  }
  first = clubA.manager;
  second = await member(clubA, { givenName: "Siv", familyName: "Andra" });
  ute = await member(clubB, { givenName: "Ute", familyName: "Medlem" });
  bo = await member(clubB, { givenName: "Bo", familyName: "Bredvid" });
  outsider = await member(clubB, { givenName: "Utan", familyName: "För" });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

type Method = "GET" | "PUT" | "POST" | "PATCH" | "DELETE";
type Call = [Method, string, unknown?];
async function api(who: BuiltPerson, method: Method, url: string, body?: unknown, mfa = false) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(who.id, { mfa })}` },
      ...(body === undefined ? {} : { payload: body as Record<string, unknown> }),
    } satisfies InjectOptions);
}
const admin = <R extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
  t.query<R>("admin", text, values);
async function ok<T>(answer: ReturnType<typeof api>): Promise<T> {
  const res = await answer;
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.json<T>();
}
async function no(answer: ReturnType<typeof api>, status: number, why?: string) {
  const res = await answer;
  expect(res.statusCode, res.body).toBe(status);
  if (why) expect(res.body).toContain(why);
}
async function member(club: BuiltClub, over: Parameters<typeof buildPerson>[1] = {}) {
  const person = await buildPerson(s, over);
  await s.memberships.addMember(club.ctx, person.id);
  await admin("UPDATE club_memberships SET status = 'active' WHERE person_id = $1", [person.id]);
  return person;
}
async function start(entry: ForumEntry = "approval"): Promise<string> {
  const body = {
    ...{ name: "Tränare i trakten", description: "Om att träna barn", entry },
    moderatorPersonId: second.id,
  };
  const { id } = await ok<{ id: string }>(api(first, "POST", `/clubs/${clubA.id}/forums`, body));
  await ok(api(second, "POST", `/forums/${id}/moderators/answer`, { accept: true }));
  return id;
}
async function letIn(who: BuiltPerson, forum: string) {
  await ok(api(who, "PUT", `/forums/${forum}/membership`, { clubId: clubB.id }));
  const { items } = await ok<ForumRequestPage>(api(first, "GET", `/forums/${forum}/requests`));
  await ok(
    api(first, "POST", `/forums/${forum}/requests/${items.at(-1)!.id}/answer`, { letIn: true }),
  );
}
const turn = (who: BuiltPerson, forum: string, on: boolean) =>
  api(who, "PUT", `/forums/${forum}/chat`, { on });
const join = (who: BuiltPerson, forum: string) =>
  api(who, "PUT", `/forums/${forum}/chat/membership`);
const message = (over: object = {}) => ({
  ...{ clientId: uuidv7(), body: TEXT, acceptRules: FORUM_RULES_VERSION, ...over },
});
const sendRaw = (who: BuiltPerson, forum: string, over: object = {}) =>
  api(who, "POST", `/forums/${forum}/chat/messages`, message(over));
const send = (who: BuiltPerson, forum: string, body = TEXT) =>
  ok<ForumChatMessage>(sendRaw(who, forum, { body }));
const messagesRaw = (who: BuiltPerson, forum: string, query = "") =>
  api(who, "GET", `/forums/${forum}/chat/messages${query}`);
const messages = (who: BuiltPerson, forum: string, query = "") =>
  ok<ForumChatMessagePage>(messagesRaw(who, forum, query));
const bodies = async (...args: Parameters<typeof messages>) =>
  (await messages(...args)).items.map((m) => m.body);
const chatOf = async (who: BuiltPerson, forum: string) =>
  (await ok<SubjectForum>(api(who, "GET", `/forums/${forum}`))).chat;
/** By approval, on, with `first`, `ute` and `bo` in the chat; `second` moderates without it. */
async function withChat(): Promise<string> {
  const forum = await start();
  await letIn(ute, forum);
  await letIn(bo, forum);
  await ok(turn(first, forum, true));
  for (const who of [first, ute, bo]) await ok(join(who, forum));
  return forum;
}
/** What row-level security shows of the chat on its own, with the forum named in the transaction. */
const inDatabase = (who: BuiltPerson, forum: string | null) =>
  t.db.withActor(actor(who.id), async (tx) => {
    if (forum) await tx.execute(sql`SELECT set_config('app.forum', ${forum}, true)`);
    const { rows } = await tx.execute<{ messages: number; threads: number; places: number }>(sql`
      SELECT (SELECT count(*)::int FROM public.forum_posts WHERE thread_id = forum_id) AS messages,
        (SELECT count(*)::int FROM public.forum_threads WHERE kind = 'chat') AS threads,
        (SELECT count(*)::int FROM public.forum_chat_members) AS places`);
    return rows[0]!;
  });
const NOTHING = { messages: 0, threads: 0, places: 0 };
const system = (query: ReturnType<typeof sql>) =>
  t.db.withSystem("test", {}, (tx) => tx.execute(query));

describe("a chat is turned on", () => {
  it("in a forum by approval or invitation, by a moderator, and is off from the start (G1, G2)", async () => {
    for (const entry of ["approval", "invitation"] as const) {
      const forum = await start(entry);
      expect(await chatOf(first, forum)).toEqual({
        ...{ on: false, joined: false, unread: false, notices: false, stop: "chat_off" },
      });
      await no(join(first, forum), 409, "forum_chat_off");
      await ok(turn(first, forum, true));
      await ok(turn(first, forum, true));
      // Nobody is in it, whoever turned it on.
      expect(await chatOf(first, forum)).toMatchObject({ on: true, joined: false });
      await no(messagesRaw(first, forum), 403);
      const { rows } = await admin(
        "SELECT action, actor_person_id FROM audit.events WHERE resource_id = $1 AND action LIKE 'forum.chat.%'",
        [forum],
      );
      expect(rows).toEqual([{ action: "forum.chat.turned_on", actor_person_id: first.id }]);
    }
    const forum = await start();
    await letIn(ute, forum);
    await no(turn(ute, forum, true), 403);
    await no(turn(outsider, forum, true), 403);
    await ok(api(first, "POST", `/forums/${forum}/close`));
    await no(turn(first, forum, true), 409, "forum_not_open");
  });

  it("never in an open one, and one with a chat is not made open, in the database either (G1)", async () => {
    const open = await start("open");
    await no(turn(first, open, true), 409, "forum_chat_open_forum");
    await expect(admin("UPDATE forums SET chat_on = true WHERE id = $1", [open])).rejects.toThrow(
      /forums_chat/,
    );
    const forum = await start();
    await ok(turn(first, forum, true));
    const opening = () => api(first, "PATCH", `/forums/${forum}`, { entry: "open" });
    await no(opening(), 409, "forum_has_chat");
    await ok(join(first, forum));
    const { id } = await send(first, forum);
    await ok(turn(first, forum, false));
    // Off with messages in it: they were written for the members.
    await no(opening(), 409);
    await expect(admin("UPDATE forums SET entry = 'open' WHERE id = $1", [forum])).rejects.toThrow(
      /forum with a chat/,
    );
    await ok(api(first, "PATCH", `/forums/${forum}`, { entry: "invitation" }));
    // Turned off without any it is gone, and the forum can be open.
    await ok(turn(first, forum, true));
    await ok(api(first, "DELETE", `/forum-posts/${id}`));
    await ok(turn(first, forum, false));
    await ok(opening());
  });

  it("turned off nobody reads, what is written is kept, and on again it is there (G2)", async () => {
    const forum = await withChat();
    await send(ute, forum);
    await ok(turn(second, forum, false));
    expect(await chatOf(ute, forum)).toMatchObject({ on: false, unread: false, stop: "chat_off" });
    await no(messagesRaw(ute, forum), 403);
    await no(sendRaw(ute, forum), 403);
    expect(await inDatabase(bo, forum)).toEqual({ ...NOTHING, places: 1 });
    await ok(turn(first, forum, true));
    expect(await bodies(bo, forum)).toEqual([TEXT]);
  });
});

describe("somebody who is not in it", () => {
  const everything = (forum: string, id: string): Call[] => [
    ["PUT", `/forums/${forum}/chat`, { on: true }],
    ["PUT", `/forums/${forum}/chat/membership`],
    ["DELETE", `/forums/${forum}/chat/membership`],
    ["PUT", `/forums/${forum}/chat/notices`, { on: true }],
    ["PUT", `/forums/${forum}/chat/read`, { messageId: id }],
    ["GET", `/forums/${forum}/chat/messages`],
    ["POST", `/forums/${forum}/chat/messages`, message()],
  ];
  const ofMessage = (id: string): Call[] => [
    ["PATCH", `/forum-posts/${id}`, { body: "x" }],
    ["DELETE", `/forum-posts/${id}`],
    ["POST", `/forum-posts/${id}/reports`, { ground: "spam" }],
    ["PUT", `/forum-posts/${id}/hidden-author`],
    ["GET", `/forum-threads/${id}`],
  ];
  const refused = async (who: BuiltPerson, calls: Call[], status: number) => {
    const answers: string[] = [];
    for (const [method, url, body] of calls) {
      const res = await api(who, method, url, body);
      expect(res.statusCode, `${method} ${url}: ${res.body}`).toBe(status);
      for (const word of ["chat", "forum_", TEXT, "Ute"]) {
        expect(res.body.replaceAll(url, ""), url).not.toContain(word);
      }
      answers.push(res.body.replaceAll(url, "").replace(/"requestId":"[^"]*"/, ""));
    }
    return answers;
  };

  it("outside the forum learns nothing, not even whether there is a chat (G1, G2)", async () => {
    const forum = await withChat();
    const { id } = await send(ute, forum);
    const without = await start();
    expect(await chatOf(outsider, forum)).toBeNull();
    expect(await chatOf(outsider, without)).toBeNull();
    expect(await refused(outsider, everything(forum, id), 403)).toEqual(
      await refused(outsider, everything(without, id), 403),
    );
    await refused(outsider, ofMessage(id), 404);
    expect(await inDatabase(outsider, forum)).toEqual(NOTHING);

    const hidden = await start("invitation");
    await ok(turn(first, hidden, true));
    await ok(join(first, hidden));
    const { id: inside } = await send(first, hidden);
    await refused(outsider, [...everything(hidden, inside), ...ofMessage(inside)], 404);
    expect(await inDatabase(outsider, hidden)).toEqual(NOTHING);
    // An operator has no way in.
    for (const [method, url, body] of [...everything(forum, id), ...ofMessage(id)]) {
      expect((await api(operator, method, url, body, true)).statusCode, url).toBeGreaterThan(400);
    }
    expect(await inDatabase(operator, forum)).toEqual(NOTHING);
  });

  it("a member who has not joined reads nothing, a moderator neither (G2, G4)", async () => {
    const forum = await withChat();
    const { id } = await send(ute, forum);
    const later = await member(clubB, { givenName: "Lea", familyName: "Later" });
    await letIn(later, forum);
    for (const who of [later, second]) {
      expect(await chatOf(who, forum)).toEqual({
        ...{ on: true, joined: false, unread: false, notices: false, stop: "not_in_chat" },
      });
      await no(messagesRaw(who, forum), 403);
      await no(sendRaw(who, forum), 403);
      for (const [method, url, body] of ofMessage(id)) await no(api(who, method, url, body), 404);
      expect(await inDatabase(who, forum)).toEqual(NOTHING);
    }
    await no(api(second, "POST", `/forums/${forum}/posts/${id}/hide`, HIDE), 404);
    // Nor can a row be written past the API.
    await expect(
      t.db.withActor(actor(later.id), async (tx) => {
        await tx.execute(sql`SELECT set_config('app.forum', ${forum}, true)`);
        await tx.execute(sql`INSERT INTO public.forum_posts (forum_id, thread_id, author_person_id,
            from_club_id, client_id, body)
          VALUES (${forum}::uuid, ${forum}::uuid, ${later.id}::uuid, ${clubB.id}::uuid, uuidv7(), 'x')`);
      }),
    ).rejects.toThrow();
  });

  it("nobody is told who is in the chat, or how many (G4)", async () => {
    const forum = await withChat();
    await send(ute, forum);
    for (const url of ["", "/moderation", "/members", "/reports", "/decisions"]) {
      const res = await api(first, "GET", `/forums/${forum}${url}`);
      expect(res.statusCode).toBe(200);
      expect(res.body, url).not.toMatch(/joinedChat|inChat|readTo|chatMembers|messages/);
    }
    const { items } = await ok<ForumMemberPage>(api(first, "GET", `/forums/${forum}/members`));
    expect(items.every((m) => !("chat" in m))).toBe(true);
    // Each sees their own place in the database, whoever moderates.
    expect((await inDatabase(first, forum)).places).toBe(1);
    expect((await inDatabase(second, forum)).places).toBe(0);
    // Joining somebody else, past the API: no.
    await expect(
      t.db.withActor(actor(first.id), async (tx) => {
        await tx.execute(sql`SELECT set_config('app.forum', ${forum}, true)`);
        await tx.execute(sql`INSERT INTO public.forum_chat_members (person_id, forum_id)
          VALUES (${second.id}::uuid, ${forum}::uuid)`);
      }),
    ).rejects.toThrow();
  });

  it("a protected identity and somebody under 18 are not in it (G3)", async () => {
    const forum = await withChat();
    await send(ute, forum);
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [ute.id]);
    expect(await chatOf(ute, forum)).toMatchObject({ joined: false, stop: "protected" });
    await no(join(ute, forum), 409, "forum_name_protected");
    await no(messagesRaw(ute, forum), 403);
    expect(await inDatabase(ute, forum)).toMatchObject({ threads: 0, places: 0 });
    // What they wrote is there without a name at once.
    expect((await messages(bo, forum)).items).toMatchObject([{ body: TEXT, author: null }]);
    // Shown again, they join by their own choice.
    await admin("UPDATE people SET protected_identity = false WHERE id = $1", [ute.id]);
    expect(await chatOf(ute, forum)).toMatchObject({ joined: false });

    await admin("UPDATE people SET birth_date = NULL WHERE id = $1", [bo.id]);
    await refused(bo, everything(forum, uuidv7()), 404);
    expect(await inDatabase(bo, forum)).toMatchObject({ messages: 0, threads: 0 });
  });
});

describe("in the chat", () => {
  it("a message is a name, a club and a text; it is read backwards and caught up with (G4, G5)", async () => {
    const forum = await withChat();
    const sent: ForumChatMessage[] = [];
    for (let i = 1; i <= 5; i++) sent.push(await send(i % 2 ? ute : bo, forum, `Rad ${i}`));
    expect(sent[0]).toEqual({
      ...{ id: expect.any(String) as string, at: expect.any(String) as string, editedAt: null },
      ...{ state: "shown", hiddenGround: null, body: "Rad 1", mine: true },
      author: { name: "Ute Medlem", club: "Bävern IF" },
    });
    const latest = await messages(ute, forum, "?limit=2");
    expect(latest.items.map((m) => [m.body, m.mine])).toEqual([
      ["Rad 4", false],
      ["Rad 5", true],
    ]);
    const before = await messages(ute, forum, `?limit=2&cursor=${latest.nextCursor!}`);
    expect(before.items.map((m) => m.body)).toEqual(["Rad 2", "Rad 3"]);
    const oldest = await messages(ute, forum, `?limit=2&cursor=${before.nextCursor!}`);
    expect(oldest).toMatchObject({ items: [{ body: "Rad 1" }], nextCursor: null });
    const since = await messages(ute, forum, `?limit=2&after=${sent[1]!.id}`);
    expect(since.items.map((m) => m.body)).toEqual(["Rad 3", "Rad 4"]);
    const rest = await messages(ute, forum, `?after=${since.nextCursor!}`);
    expect(rest).toMatchObject({ items: [{ body: "Rad 5" }], nextCursor: null });
    await no(messagesRaw(ute, forum, `?after=${uuidv7()}&cursor=${uuidv7()}`), 400);
  });

  it("text only, 2,000 characters, the rules first, and sent twice it is one (G5)", async () => {
    const forum = await withChat();
    await no(sendRaw(ute, forum, { acceptRules: undefined }), 409, "forum_rules_required");
    await no(sendRaw(ute, forum, { body: "x".repeat(2001) }), 400);
    await no(sendRaw(ute, forum, { pictures: [uuidv7()] }), 400);
    const clientId = uuidv7();
    const { id } = await ok<ForumChatMessage>(sendRaw(ute, forum, { clientId }));
    expect(await ok<ForumChatMessage>(sendRaw(ute, forum, { clientId }))).toMatchObject({ id });
    expect(await bodies(ute, forum)).toEqual([TEXT]);
    const edit = (body: string, over: object = {}) =>
      api(ute, "PATCH", `/forum-posts/${id}`, { body, ...over });
    await no(edit("x".repeat(2001)), 400);
    await no(edit("x", { pictures: [uuidv7()] }), 400);
    await no(api(bo, "PATCH", `/forum-posts/${id}`, { body: "x" }), 403);
    await ok(edit("Rättat"));
    expect((await messages(bo, forum)).items[0]).toMatchObject({
      ...{ body: "Rättat", editedAt: expect.any(String) as string },
    });
    // Nor past the API.
    await expect(
      admin("UPDATE forum_posts SET body = repeat('x', 2001) WHERE id = $1", [id]),
    ).rejects.toThrow(/forum_posts_chat/);
  });

  it("one takes back one's own, and what is left says nothing (G7)", async () => {
    const forum = await withChat();
    const { id } = await send(ute, forum);
    await no(api(bo, "DELETE", `/forum-posts/${id}`), 403);
    await ok(api(ute, "DELETE", `/forum-posts/${id}`));
    expect((await messages(bo, forum)).items).toMatchObject([
      { id, state: "deleted", body: null, author: null, mine: false },
    ]);
    await send(bo, forum, "Kvar");
    expect(await bodies(ute, forum)).toEqual([null, "Kvar"]);
  });

  it("unread is what others have written since one read; one's own place alone moves", async () => {
    const forum = await start();
    await letIn(ute, forum);
    await letIn(bo, forum);
    await ok(turn(first, forum, true));
    await ok(join(ute, forum));
    const { id: old } = await send(ute, forum);
    await ok(join(bo, forum));
    expect(await chatOf(bo, forum)).toMatchObject({ joined: true, unread: false, stop: null });
    const { id } = await send(ute, forum);
    expect(await chatOf(ute, forum)).toMatchObject({ unread: false });
    expect(await chatOf(bo, forum)).toMatchObject({ unread: true });
    const read = (messageId: string) => api(bo, "PUT", `/forums/${forum}/chat/read`, { messageId });
    await ok(read(id));
    await ok(read(old));
    expect(await chatOf(bo, forum)).toMatchObject({ unread: false });
    await no(read(uuidv7()), 404);
    await ok(api(bo, "PUT", `/forums/${forum}/chat/notices`, { on: true }));
    expect(await chatOf(bo, forum)).toMatchObject({ notices: true });
    expect(await chatOf(ute, forum)).toMatchObject({ notices: false });
  });

  it("without a moderator, closed or shut out one reads and does not write (G9)", async () => {
    const forum = await withChat();
    const { id } = await send(ute, forum);
    await ok(api(first, "POST", `/forums/${forum}/posts/${id}/shut-out`, { ...HIDE, days: 7 }));
    expect(await chatOf(ute, forum)).toMatchObject({ joined: true, stop: "shut_out" });
    await no(sendRaw(ute, forum), 403);
    expect(await bodies(ute, forum)).toEqual([TEXT]);

    await ok(api(first, "POST", `/forums/${forum}/close`));
    expect(await chatOf(bo, forum)).toMatchObject({ stop: "closed" });
    await no(sendRaw(bo, forum), 403);
    await ok(api(first, "POST", `/forums/${forum}/open`));
    await send(bo, forum);
    for (const who of [first, second]) {
      await ok(api(who, "POST", `/forums/${forum}/moderators/step-down`));
    }
    expect(await chatOf(bo, forum)).toMatchObject({ stop: "closed" });
    await no(sendRaw(bo, forum), 403);
    expect(await bodies(bo, forum)).toHaveLength(2);
  });

  it("a day has its limit, and messages do not use up the posts' (FORUM_DAILY)", async () => {
    const forum = await withChat();
    await send(ute, forum);
    await admin(
      `INSERT INTO forum_posts (forum_id, thread_id, author_person_id, from_club_id, client_id, body)
       SELECT $1, $1, $2, $3, uuidv7(), 'x' FROM generate_series(1, 499)`,
      [forum, ute.id, clubB.id],
    );
    await no(sendRaw(ute, forum), 429, "forum_daily_limit");
    const thread = { kind: "conversation", title: "Hur gör ni?", clubId: clubB.id };
    await ok(api(ute, "POST", `/forums/${forum}/threads`, message(thread)));
  });
});

describe("leaving", () => {
  it("the chat and staying in the forum, or the forum: nothing is read from that moment (G8)", async () => {
    const forum = await withChat();
    await send(bo, forum);
    await ok(api(ute, "DELETE", `/forums/${forum}/chat/membership`));
    expect(await chatOf(ute, forum)).toMatchObject({ on: true, joined: false });
    await no(messagesRaw(ute, forum), 403);
    expect(await inDatabase(ute, forum)).toEqual(NOTHING);
    await ok(join(ute, forum));
    await ok(api(ute, "DELETE", `/forums/${forum}/membership`));
    await no(messagesRaw(ute, forum), 403);
    expect(await inDatabase(ute, forum)).toEqual(NOTHING);
    // Let in again one is not in the chat until one joins it.
    await letIn(ute, forum);
    expect(await chatOf(ute, forum)).toMatchObject({ joined: false });
  });

  it("taken away, or out of the club: the same at once (G8)", async () => {
    const forum = await withChat();
    await send(first, forum);
    const { items } = await ok<ForumMemberPage>(api(first, "GET", `/forums/${forum}/members`));
    const row = items.find((m) => m.person?.name === "Ute Medlem")!;
    await ok(api(first, "POST", `/forums/${forum}/members/${row.id}/take-away`, HIDE));
    await no(messagesRaw(ute, forum), 403);
    expect(await inDatabase(ute, forum)).toEqual(NOTHING);

    await admin(
      "UPDATE club_memberships SET valid_to = now(), status = 'left' WHERE person_id = $1",
      [bo.id],
    );
    await no(messagesRaw(bo, forum), 404);
    expect(await inDatabase(bo, forum)).toMatchObject({ messages: 0, threads: 0 });
    const { rows } = await system(
      sql`SELECT app.forum_chat_readers(${forum}::uuid, ARRAY[${ute.id}, ${bo.id}, ${first.id}]::uuid[]) AS r`,
    );
    expect(JSON.stringify(rows)).toContain(first.id);
    expect(JSON.stringify(rows)).not.toContain(ute.id);
    expect(JSON.stringify(rows)).not.toContain(bo.id);
  });
});

describe("moderating", () => {
  it("a reported message is hidden, objected to and shown by a moderator who is not in the chat (G6)", async () => {
    const forum = await withChat();
    await send(bo, forum, "Något annat");
    const { id } = await send(ute, forum);
    await ok(api(bo, "POST", `/forum-posts/${id}/reports`, { ground: "person" }));
    const reports = await ok<OpsForumReportPage>(api(second, "GET", `/forums/${forum}/reports`));
    expect(reports.items).toMatchObject([
      { post: { id, body: TEXT, chat: true, author: { name: "Ute Medlem" } } },
    ]);
    // That message, and no other.
    expect(await inDatabase(second, forum)).toEqual({ ...NOTHING, messages: 1 });
    await no(messagesRaw(second, forum), 403);
    await ok(api(second, "POST", `/forums/${forum}/posts/${id}/hide`, HIDE));
    expect((await messages(bo, forum)).items.at(-1)).toMatchObject({
      ...{ id, state: "hidden", hiddenGround: "person", body: null, author: null },
    });
    expect((await messages(ute, forum)).items.at(-1)).toMatchObject({ body: TEXT, mine: true });
    const mine = await ok<ForumDecisionPage>(api(ute, "GET", "/me/forum-decisions"));
    expect(mine.items).toMatchObject([
      { kind: "hidden", reason: HIDE.reason, postId: id, threadId: null, chatForumId: forum },
    ]);
    const decision = mine.items[0]!.id;
    await ok(api(ute, "POST", `/me/forum-decisions/${decision}/objection`, { body: "Nej." }));
    const answer = { outcome: "undone", answer: "Vi ändrar oss." };
    await no(api(second, "POST", `/forums/${forum}/decisions/${decision}/answer`, answer), 409);
    await ok(api(first, "POST", `/forums/${forum}/decisions/${decision}/answer`, answer));
    expect((await messages(bo, forum)).items.at(-1)).toMatchObject({ state: "shown", body: TEXT });
  });

  it("one about a child comes to the operators, who read that message alone (G6)", async () => {
    const forum = await withChat();
    await send(bo, forum, "Något annat");
    const { id } = await send(ute, forum);
    await ok(api(bo, "POST", `/forum-posts/${id}/reports`, { ground: "child" }));
    const { items } = await ok<OpsForumReportPage>(
      api(operator, "GET", "/ops/forum/reports?limit=50", undefined, true),
    );
    expect(items.filter((r) => r.forum?.id === forum)).toMatchObject([
      { ground: "child", post: { id, body: TEXT } },
    ]);
  });

  it("whose messages one has hidden for oneself are not read, by oneself alone", async () => {
    const forum = await withChat();
    const { id } = await send(ute, forum);
    await ok(api(bo, "PUT", `/forum-posts/${id}/hidden-author`));
    expect((await messages(bo, forum)).items).toMatchObject([
      { state: "muted", body: null, author: null },
    ]);
    expect((await messages(first, forum)).items).toMatchObject([{ state: "shown" }]);
  });
});

describe("everywhere else", () => {
  it("no list, search, count or thread has a message; Mitt i forumet has one's own", async () => {
    const forum = await withChat();
    const { id } = await send(ute, forum);
    const thread = { kind: "conversation", title: "Hur gör ni?", clubId: clubB.id, body: "Ett" };
    const { id: other } = await ok<{ id: string }>(
      api(bo, "POST", `/forums/${forum}/threads`, message(thread)),
    );
    for (const query of ["/threads", "/search?q=hemligheten", `/search?alike=1&q=${TEXT}`]) {
      const page = await ok<ForumThreadPage>(
        api(ute, "GET", `/forums/${forum}${encodeURI(query)}`),
      );
      expect(page.items.map((x) => x.id)).toEqual(query === "/threads" ? [other] : []);
      expect(JSON.stringify(page)).not.toContain(TEXT);
    }
    const asThread: Call[] = [
      ["GET", `/forum-threads/${forum}`],
      ["POST", `/forum-threads/${forum}/posts`, { ...message(), clubId: clubB.id }],
      ["PUT", `/forum-threads/${forum}/vote`],
      ["PUT", `/forum-threads/${forum}/helped`, { postId: id }],
      ["GET", `/forum-threads/${id}`],
    ];
    for (const [method, url, body] of asThread) await no(api(ute, method, url, body), 404);
    const { rows } = await admin<Record<string, unknown>>(
      "SELECT replies, search IS NULL AS unsearchable FROM forum_threads t JOIN forum_posts p ON p.thread_id = t.id WHERE t.id = $1",
      [forum],
    );
    expect(rows).toEqual([{ replies: 0, unsearchable: true }]);

    const own = await ok<OwnForumPostPage>(api(ute, "GET", "/me/forum-posts"));
    expect(own.items).toMatchObject([
      {
        ...{ id, kind: "chat", title: null, opening: false, body: TEXT },
        ...{ forumId: forum, forumName: "Tränare i trakten" },
      },
    ]);
    // A thread there has its own kind and title (the gap in part C1), an answer its question's.
    await ok(api(bo, "POST", `/forum-threads/${other}/posts`, { ...message(), clubId: clubB.id }));
    const his = await ok<OwnForumPostPage>(api(bo, "GET", "/me/forum-posts"));
    expect(his.items).toMatchObject([
      {
        kind: "conversation",
        title: "Hur gör ni?",
        opening: false,
        forumName: "Tränare i trakten",
      },
      { kind: "conversation", title: "Hur gör ni?", opening: true, forumName: "Tränare i trakten" },
    ]);
  });

  it("whoever has left the forum has their own posts there, without the title of others'", async () => {
    const forum = await withChat();
    const thread = { kind: "conversation", title: "Hemlig rubrik", clubId: clubB.id };
    const { id } = await ok<{ id: string }>(
      api(bo, "POST", `/forums/${forum}/threads`, message(thread)),
    );
    await ok(api(ute, "POST", `/forum-threads/${id}/posts`, { ...message(), clubId: clubB.id }));
    await ok(api(ute, "DELETE", `/forums/${forum}/membership`));
    const { items } = await ok<OwnForumPostPage>(api(ute, "GET", "/me/forum-posts"));
    expect(items).toMatchObject([{ kind: "conversation", title: null, body: TEXT }]);
  });

  it("a moderator who answers an objection to being taken away is told who it is", async () => {
    const forum = await withChat();
    const { items } = await ok<ForumMemberPage>(api(first, "GET", `/forums/${forum}/members`));
    const row = items.find((m) => m.person?.name === "Ute Medlem")!;
    await ok(api(first, "POST", `/forums/${forum}/members/${row.id}/take-away`, HIDE));
    const decided = async () =>
      (await ok<OpsForumDecisionPage>(api(second, "GET", `/forums/${forum}/decisions`))).items;
    expect(await decided()).toMatchObject([
      { kind: "removed", author: { name: "Ute Medlem", club: "Bävern IF" } },
    ]);
    // Of the decisions in one's own forum alone, and never of a protected person.
    const { id } = (await decided())[0]!;
    const { rows } = await t.db.withActor(actor(outsider.id), async (tx) => {
      await tx.execute(sql`SELECT set_config('app.forum', ${forum}, true)`);
      return tx.execute(sql`SELECT * FROM app.forum_taken_away(ARRAY[${id}]::uuid[])`);
    });
    expect(rows).toEqual([]);
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [ute.id]);
    expect(await decided()).toMatchObject([{ kind: "removed", author: null }]);
  });

  it("an operator closes what its moderators have closed, and only an operator opens it", async () => {
    const forum = await start();
    await ok(api(first, "POST", `/forums/${forum}/close`));
    const byOperator = (path: string, body?: unknown) =>
      api(operator, "POST", `/ops/forum/subjects/${forum}/${path}`, body, true);
    await ok(byOperator("close", { reason: "Det handlar om personer." }));
    await no(api(first, "POST", `/forums/${forum}/open`), 409, "forum_closed_by_operator");
    await no(turn(first, forum, true), 409, "forum_closed_by_operator");
    await ok(byOperator("open"));
    expect(await ok<SubjectForum>(api(first, "GET", `/forums/${forum}`))).toMatchObject({
      ...{ state: "open", closedReason: null },
    });
  });
});

describe("what is left, and what is told", () => {
  it("a message goes 12 months after it was written, on its own; the chat stays (G7)", async () => {
    const forum = await withChat();
    const age = (id: string, months: number) =>
      admin(
        "UPDATE forum_posts SET created_at = now() - make_interval(months => $2, days => 1) WHERE id = $1",
        [id, months],
      );
    const [old, reported, objected, recent] = [
      await send(ute, forum, "Gammal"),
      await send(ute, forum, "Rapporterad"),
      await send(ute, forum, "Döljs"),
      await send(ute, forum, "Ny"),
    ];
    await ok(api(bo, "POST", `/forum-posts/${reported.id}/reports`, { ground: "other" }));
    await ok(api(first, "POST", `/forums/${forum}/posts/${objected.id}/hide`, HIDE));
    const { items } = await ok<ForumDecisionPage>(api(ute, "GET", "/me/forum-decisions"));
    await ok(api(ute, "POST", `/me/forum-decisions/${items[0]!.id}/objection`, { body: "Nej." }));
    for (const m of [old, reported, objected]) await age(m.id, 12);
    await age(recent.id, 11);
    await admin(
      "UPDATE forum_threads SET last_post_at = now() - interval '4 years' WHERE id = $1",
      [forum],
    );
    const clean = () => system(sql`SELECT app.clean_up_forums(500)`);
    const left = async () =>
      (
        await admin<{ id: string }>("SELECT id FROM forum_posts WHERE thread_id = $1 ORDER BY id", [
          forum,
        ])
      ).rows.map((r) => r.id);
    await clean();
    expect(await left()).toEqual([reported.id, objected.id, recent.id]);
    const { items: open } = await ok<OpsForumReportPage>(
      api(second, "GET", `/forums/${forum}/reports`),
    );
    await ok(api(second, "POST", `/forums/${forum}/reports/${open[0]!.id}/close`));
    await ok(
      api(second, "POST", `/forums/${forum}/decisions/${items[0]!.id}/answer`, {
        ...{ outcome: "stands", answer: "Den står kvar." },
      }),
    );
    await clean();
    expect(await left()).toEqual([recent.id]);
    await age(recent.id, 12);
    await clean();
    expect(await left()).toEqual([]);
    // The chat is there without a message in it.
    await send(ute, forum, "Igen");
    expect(await bodies(ute, forum)).toEqual(["Igen"]);
  });

  it("erasing somebody takes their place and their messages (G7)", async () => {
    const forum = await withChat();
    const { id } = await send(ute, forum);
    await send(bo, forum, "Kvar");
    await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [ute.id]);
    const { rows } = await admin("SELECT 1 FROM forum_chat_members WHERE person_id = $1", [ute.id]);
    expect(rows).toEqual([]);
    expect((await messages(bo, forum)).items).not.toContainEqual(
      expect.objectContaining({ id, body: TEXT }),
    );
    expect(await bodies(bo, forum)).toContain("Kvar");
  });

  it("merging two people leaves one place in the chat", async () => {
    const forum = await start();
    const twin = await member(clubB, { givenName: "Ute", familyName: "Medlem" });
    for (const who of [ute, twin]) await letIn(who, forum);
    await ok(turn(first, forum, true));
    for (const who of [ute, twin]) await ok(join(who, forum));
    await ok(api(twin, "PUT", `/forums/${forum}/chat/notices`, { on: true }));
    const { id } = await send(twin, forum);
    await admin("DELETE FROM accounts WHERE person_id = $1", [twin.id]);
    await s.merge.merge(clubB.ctx, ute.id, twin.id);
    const { rows } = await admin(
      "SELECT person_id, notices, read_to FROM forum_chat_members WHERE forum_id = $1",
      [forum],
    );
    expect(rows).toEqual([{ person_id: ute.id, notices: true, read_to: id }]);
    expect((await messages(ute, forum)).items).toMatchObject([{ mine: true }]);
  });

  it("no history, audit or event says who is in the chat, or has a text (G4)", async () => {
    const since = new Date().toISOString();
    const forum = await withChat();
    const later = await member(clubB, { givenName: "Lea", familyName: "Later" });
    await letIn(later, forum);
    const { rows: before } = await admin<{ n: number }>(
      "SELECT count(*)::int AS n FROM history.record_changes",
    );
    await ok(join(later, forum));
    await ok(api(later, "PUT", `/forums/${forum}/chat/notices`, { on: true }));
    await ok(api(later, "DELETE", `/forums/${forum}/chat/membership`));
    const { rows: after } = await admin<{ n: number }>(
      "SELECT count(*)::int AS n FROM history.record_changes",
    );
    expect(after).toEqual(before);
    const { id } = await send(ute, forum);
    await ok(api(bo, "POST", `/forum-posts/${id}/reports`, { ground: "spam" }));
    const { rows } = await admin<{ row: string }>(
      `SELECT h::text AS row FROM history.record_changes h WHERE table_name LIKE 'public.forum%' AND changed_at > $1
       UNION ALL SELECT a::text FROM audit.events a WHERE action LIKE 'forum.%' AND created_at > $1
       UNION ALL SELECT e::text FROM outbox.events e WHERE type LIKE 'forum.%' AND created_at > $1`,
      [since],
    );
    const text = rows.map((r) => r.row).join("\n");
    expect(text).toContain("forum.chat.written");
    expect(text).not.toContain("forum_chat_members");
    expect(text).not.toContain(TEXT);
    // Nor that the message was reported.
    const changed = rows.filter((r) => r.row.includes(",UPDATE,"));
    expect(JSON.stringify(changed)).not.toContain("for_moderators");
    expect(text).not.toContain(later.id);
  });

  it("the file with one's data has one's messages and one's place, and nobody else's", async () => {
    const forum = await withChat();
    await send(ute, forum);
    await send(bo, forum, "Bos egen text");
    const { rows } = await t.db.withActor(actor(ute.id), (tx) =>
      tx.execute(sql`SELECT (SELECT count(*)::int FROM public.forum_chat_members) AS places,
        (SELECT count(*)::int FROM public.forum_posts p WHERE p.author_person_id = ${ute.id}::uuid
          AND p.thread_id = p.forum_id) AS mine`),
    );
    expect(rows).toEqual([{ places: 1, mine: 1 }]);
  });
});

describe("live", () => {
  type Event = Record<string, unknown> & { type: string };
  const sockets: WebSocket[] = [];
  afterEach(() => {
    for (const ws of sockets.splice(0)) ws.close();
  });
  async function connect(who: BuiltPerson) {
    const { ticket } = await ok<RealtimeTicket>(api(who, "POST", "/realtime/tickets"));
    const { port } = app.app.getHttpServer().address() as AddressInfo;
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/api/v1/realtime?ticket=${encodeURIComponent(ticket)}`,
    );
    sockets.push(ws);
    const events: Event[] = [];
    ws.on("message", (data: Buffer) => events.push(JSON.parse(data.toString("utf8")) as Event));
    const until = async (match: (e: Event) => boolean) => {
      for (let i = 0; i < 1000; i++) {
        const found = events.find(match);
        if (found) return found;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error("event did not arrive");
    };
    await until((e) => e.type === "ready");
    const say = (event: object) => ws.send(JSON.stringify(event));
    return { events, until, say };
  }
  const open = (forumId: string) => ({ type: "forum_chat.open", forumId });

  it("those who have the chat open are told at once, with IDs only (G8)", async () => {
    const forum = await withChat();
    const [reader, elsewhere, stranger] = [
      await connect(bo),
      await connect(first),
      await connect(outsider),
    ];
    reader.say(open(forum));
    await reader.until((e) => e.type === "forum_chat.opened");
    stranger.say(open(forum));
    expect(await stranger.until((e) => e.type === "forum_chat.closed")).toEqual({
      ...{ type: "forum_chat.closed", forumId: forum },
    });
    const { id } = await send(ute, forum);
    expect(await reader.until((e) => e.type === "forum_chat.message.created")).toEqual({
      ...{ type: "forum_chat.message.created", forumId: forum, messageId: id },
    });
    await ok(api(ute, "PATCH", `/forum-posts/${id}`, { body: "Rättat" }));
    await reader.until((e) => e.type === "forum_chat.message.updated" && e.messageId === id);
    reader.events.length = 0;
    await ok(api(second, "POST", `/forums/${forum}/close`));
    await ok(api(second, "POST", `/forums/${forum}/open`));
    await ok(api(first, "POST", `/forums/${forum}/posts/${id}/hide`, HIDE));
    await reader.until((e) => e.type === "forum_chat.message.updated");
    const all = JSON.stringify([...reader.events, ...elsewhere.events, ...stranger.events]);
    for (const secret of [TEXT, "Rättat", ute.id, "Ute"]) expect(all).not.toContain(secret);
    // Whoever has not opened it hears nothing.
    expect(elsewhere.events.filter((e) => e.type.startsWith("forum"))).toEqual([]);
    expect(stranger.events.filter((e) => e.type.startsWith("forum"))).toHaveLength(1);
  });

  it("whoever is taken away, leaves or is protected hears no more (G3, G8)", async () => {
    const forum = await withChat();
    const [utes, bos, firsts] = [await connect(ute), await connect(bo), await connect(first)];
    for (const c of [utes, bos, firsts]) {
      c.say(open(forum));
      await c.until((e) => e.type === "forum_chat.opened");
    }
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [bo.id]);
    await ok(api(ute, "DELETE", `/forums/${forum}/chat/membership`));
    await send(first, forum);
    await firsts.until((e) => e.type === "forum_chat.message.created");
    for (const c of [utes, bos]) {
      await c.until((e) => e.type === "forum_chat.closed");
      expect(c.events.filter((e) => e.type === "forum_chat.message.created")).toEqual([]);
    }
    // Turned off, it is closed for everybody.
    await ok(turn(first, forum, false));
    await firsts.until((e) => e.type === "forum_chat.closed");
    expect(firsts.events.filter((e) => e.type === "forum_chat.changed")).toEqual([]);
  });

  it("one chat at a time: opening another leaves the first", async () => {
    const forum = await withChat();
    const other = await start("invitation");
    await ok(turn(first, other, true));
    await ok(join(first, other));
    const c = await connect(first);
    c.say(open(other));
    await c.until((e) => e.type === "forum_chat.opened" && e.forumId === other);
    c.say(open(forum));
    await c.until((e) => e.type === "forum_chat.opened" && e.forumId === forum);
    await send(first, other);
    await send(ute, forum);
    await c.until((e) => e.type === "forum_chat.message.created" && e.forumId === forum);
    expect(c.events.filter((e) => e.forumId === other && e.type.includes("message"))).toEqual([]);
    c.say({ type: "forum_chat.close" });
    await new Promise((r) => setTimeout(r, 100));
    const seen = c.events.length;
    await send(ute, forum);
    await new Promise((r) => setTimeout(r, 200));
    expect(c.events).toHaveLength(seen);
  });
});
