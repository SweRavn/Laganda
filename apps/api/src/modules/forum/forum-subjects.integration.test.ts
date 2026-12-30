// SPDX-License-Identifier: AGPL-3.0-only
// Forums on any subject (P3.42 part C1, ADR 0104, docs/dpia-forum.md) through
// the HTTP API, and in the database on its own: that somebody outside learns
// nothing in each of the three ways in; starting one and who moderates;
// members, requests and invitations; protection and leaving the club; the
// moderators' queue and what comes to the operators; erasing, merging, the
// file with one's data; and that no log, history or event says who is in one.

import { sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import {
  FORUM_RULES_VERSION,
  type ForumDecisionPage,
  type ForumEntry,
  type ForumList,
  type ForumMemberPage,
  type ForumModeration,
  type ForumRequestPage,
  type ForumThread,
  type ForumThreadPage,
  type OpsForumDecisionPage,
  type OpsForumReportPage,
  type SubjectForum,
  uuidv7,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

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
/** Both try the forum; the third does not. New ones for each test. */
let clubA: BuiltClub;
let clubB: BuiltClub;
let clubC: BuiltClub;
/** Starts forums, and moderates them with `second`. */
let first: BuiltPerson;
let second: BuiltPerson;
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
  await addOperator(t, (await buildPerson(s)).id, { label: "Alla" });
  operator = await buildPerson(s, { givenName: "Moa", familyName: "Moderator" });
  await addOperator(t, operator.id, { label: "Moa", capabilities: ["forum"] });
  const { rows } = await admin<{ id: string }>("UPDATE forums SET reach = 'clubs' RETURNING id");
  product = rows[0]!.id;
  const on = { on: true, reason: "The clubs want them" };
  expect((await ops("PUT", "", on)).statusCode).toBe(200);
});
beforeEach(async () => {
  clubA = await buildClub(s, { name: "Ankan IF" });
  clubB = await buildClub(s, { name: "Bävern IF" });
  clubC = await buildClub(s, { name: "Cikadan IF" });
  for (const club of [clubA, clubB]) {
    await admin("INSERT INTO forum_clubs (forum_id, open_to_club_id) VALUES ($1, $2)", [
      ...[product, club.id],
    ]);
  }
  first = clubA.manager;
  second = await member(clubA, { givenName: "Siv", familyName: "Andra" });
  outsider = await member(clubB, { givenName: "Ute", familyName: "Utanför" });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

type Method = "GET" | "PUT" | "POST" | "PATCH" | "DELETE";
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
const ops = (method: Method, path: string, body?: unknown) =>
  api(operator, method, `/ops/forum/subjects${path}`, body, true);
const queue = (method: Method, path: string, body?: unknown) =>
  api(operator, method, `/ops/forum${path}`, body, true);
const admin = <R extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
  t.query<R>("admin", text, values);
const code = (res: { json: () => unknown }) =>
  (res.json() as { code?: string; detail?: string }).detail;
/** The answer, which went well. */
async function ok<T>(answer: Promise<Awaited<ReturnType<typeof api>>>): Promise<T> {
  const res = await answer;
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.json<T>();
}
async function no(answer: Promise<Awaited<ReturnType<typeof api>>>, status: number, why?: string) {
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
const about = (over: object = {}) => ({
  ...{ name: "Tränare i trakten", description: "Om att träna barn", entry: "open", ...over },
});
/** Started by `first`, and open once `second` has said yes. */
async function start(entry: ForumEntry = "open", over: object = {}): Promise<string> {
  const body = { ...about({ entry, ...over }), moderatorPersonId: second.id };
  const { id } = await ok<{ id: string }>(api(first, "POST", `/clubs/${clubA.id}/forums`, body));
  await ok(api(second, "POST", `/forums/${id}/moderators/answer`, { accept: true }));
  return id;
}
const join = (who: BuiltPerson, forum: string, club = clubB) =>
  api(who, "PUT", `/forums/${forum}/membership`, { clubId: club.id });
/** Asks, and is let in. */
async function letIn(who: BuiltPerson, forum: string, club = clubB) {
  await ok(join(who, forum, club));
  const { items } = await ok<ForumRequestPage>(api(first, "GET", `/forums/${forum}/requests`));
  const answer = `/forums/${forum}/requests/${items.at(-1)!.id}/answer`;
  await ok(api(first, "POST", answer, { letIn: true }));
}
const post = (over: object = {}) => ({
  ...{ clientId: uuidv7(), body: TEXT, acceptRules: FORUM_RULES_VERSION, ...over },
});
const askRaw = (who: BuiltPerson, forum: string, club = clubB, over: object = {}) =>
  api(who, "POST", `/forums/${forum}/threads`, {
    ...post({ clubId: club.id, kind: "conversation", title: "Hur gör ni?" }),
    ...over,
  });
const ask = async (...values: Parameters<typeof askRaw>) =>
  (await ok<{ id: string }>(askRaw(...values))).id;
const read = (who: BuiltPerson, forum: string) =>
  ok<SubjectForum>(api(who, "GET", `/forums/${forum}`));
const find = (who: BuiltPerson, query = "") => ok<ForumList>(api(who, "GET", `/forums${query}`));
const members = async (forum: string, who = first) =>
  (await ok<ForumMemberPage>(api(who, "GET", `/forums/${forum}/members`))).items;
const leaveClub = (who: BuiltPerson) =>
  admin("UPDATE club_memberships SET valid_to = now(), status = 'left' WHERE person_id = $1", [
    who.id,
  ]);

describe("somebody outside", () => {
  /** Everything there is about a forum, a thread and a post in it. */
  const everything = (forum: string, thread: string): [Method, string, unknown?][] => [
    ["GET", `/forums/${forum}`],
    ["PUT", `/forums/${forum}/membership`, { clubId: clubB.id }],
    ["DELETE", `/forums/${forum}/membership`],
    ["POST", `/forums/${forum}/moderators/answer`, { accept: true }],
    ...inside(forum, thread),
    ...moderating(forum, thread),
  ];
  const inside = (forum: string, thread: string): [Method, string, unknown?][] => [
    ["GET", `/forums/${forum}/threads`],
    ["GET", `/forums/${forum}/search?q=hemligheten`],
    ["POST", `/forums/${forum}/threads`, post({ clubId: clubB.id, kind: "question", title: "x" })],
    ["POST", `/forums/${forum}/pictures`, { contentType: "image/png", size: 10 }],
    ["GET", `/forum-threads/${thread}`],
    ["POST", `/forum-threads/${thread}/posts`, post({ clubId: clubB.id })],
    ["POST", `/forum-posts/${thread}/reports`, { ground: "spam" }],
    ["PUT", `/forum-posts/${thread}/hidden-author`],
    ["PATCH", `/forum-posts/${thread}`, { body: "x" }],
  ];
  const moderating = (forum: string, thread: string): [Method, string, unknown?][] => [
    ["PATCH", `/forums/${forum}`, { description: "x" }],
    ["DELETE", `/forums/${forum}`],
    ["POST", `/forums/${forum}/close`],
    ["GET", `/forums/${forum}/moderation`],
    ["GET", `/forums/${forum}/members`],
    ["GET", `/forums/${forum}/requests`],
    ["GET", `/forums/${forum}/invitations`],
    ["GET", `/forums/${forum}/reports`],
    ["GET", `/forums/${forum}/decisions`],
    ["POST", `/forums/${forum}/posts/${thread}/hide`, HIDE],
    ["POST", `/forums/${forum}/moderators/step-down`],
  ];
  const refused = async (who: BuiltPerson, calls: [Method, string, unknown?][], status: number) => {
    for (const [method, url, body] of calls) {
      const res = await api(who, method, url, body);
      expect(res.statusCode, `${method} ${url}: ${res.body}`).toBe(status);
      for (const word of ["forum_", "trakten", TEXT, "Siv"]) expect(res.body).not.toContain(word);
    }
  };
  /** What row-level security shows on its own, with the forum named in the transaction. */
  const inDatabase = (who: BuiltPerson, forum: string) =>
    t.db.withActor(actor(who.id), async (tx) => {
      await tx.execute(sql`SELECT set_config('app.forum', ${forum}, true)`);
      const seen: Record<string, number> = {};
      for (const table of [
        ...["forums", "forum_threads", "forum_posts", "forum_members", "forum_requests"],
        ...["forum_namings", "forum_invitations", "forum_reports", "forum_decisions"],
      ]) {
        const { rows } = await tx.execute<{ n: number }>(
          sql`SELECT count(*)::int AS n FROM ${sql.identifier(table)}
            WHERE ${table === "forums" ? sql`id` : sql`forum_id`} = ${forum}::uuid`,
        );
        if (rows[0]!.n > 0) seen[table] = rows[0]!.n;
      }
      return seen;
    });

  it("by invitation: there is no sign that it exists", async () => {
    const forum = await start("invitation");
    const thread = await ask(first, forum, clubA);
    await refused(outsider, everything(forum, thread), 404);
    expect((await find(outsider)).items).toEqual([]);
    expect((await find(outsider, "?q=trakten")).items.map((f) => f.id)).not.toContain(forum);
    const alike = (await find(outsider, "?q=Tranare i trakten&alike=1")).items;
    expect(alike.map((f) => f.id)).not.toContain(forum);
    expect(await inDatabase(outsider, forum)).toEqual({});
  });

  it("by approval: the name and the description, and nothing that is in it", async () => {
    const forum = await start("approval");
    const thread = await ask(first, forum, clubA);
    expect(await read(outsider, forum)).toMatchObject({
      ...{ name: "Tränare i trakten", description: "Om att träna barn", state: "open" },
      ...{ reads: false, member: false, members: null, moderators: [], stop: null, clubs: [] },
      joinFrom: [{ id: clubB.id, name: "Bävern IF" }],
    });
    await refused(outsider, inside(forum, thread).slice(4), 404);
    await refused(
      outsider,
      // Of a post in it not even that it is there.
      [...inside(forum, thread).slice(0, 4), ...moderating(forum, thread)].filter(
        ([, url]) => !url.includes(thread),
      ),
      403,
    );
    expect(await inDatabase(outsider, forum)).toEqual({});
  });

  it("open: what is written and who moderates, never who or how many the members are", async () => {
    const forum = await start("open");
    const thread = await ask(first, forum, clubA);
    const found = await read(outsider, forum);
    expect(found).toMatchObject({ reads: true, member: false, members: null, stop: "not_member" });
    expect(found.moderators.map((m) => m.name)).toContain("Siv Andra");
    expect(found.moderators[0]).toEqual({ name: expect.any(String) as string, club: "Ankan IF" });
    const listed = await ok<ForumThreadPage>(api(outsider, "GET", `/forums/${forum}/threads`));
    expect(listed.items.map((x) => x.id)).toEqual([thread]);
    const search = await ok<ForumThreadPage>(
      api(outsider, "GET", `/forums/${forum}/search?q=hemligheten`),
    );
    expect(search.items.map((x) => x.id)).toEqual([thread]);
    await no(askRaw(outsider, forum), 403);
    await refused(outsider, moderating(forum, thread), 403);
    expect(await inDatabase(outsider, forum)).toEqual({
      forums: 1,
      forum_threads: 1,
      forum_posts: 1,
    });
  });

  it("a child, somebody without a birth date and other clubs get the same as when it is off", async () => {
    const forum = await start("open");
    const thread = await ask(first, forum, clubA);
    const today = new Date();
    const almost = new Date(
      Date.UTC(today.getUTCFullYear() - 18, today.getUTCMonth(), today.getUTCDate() + 1),
    );
    const child = await member(clubA, { birthDate: almost.toISOString().slice(0, 10) });
    const unknown = await member(clubA);
    await admin("UPDATE people SET birth_date = NULL WHERE id = $1", [unknown.id]);
    const calls: [Method, string, unknown?][] = [["GET", "/forums"], ...everything(forum, thread)];
    for (const who of [child, unknown, await member(clubC), await buildPerson(s)]) {
      await refused(who, calls, 404);
      expect(await inDatabase(who, forum)).toEqual({});
    }
    await refused(clubC.manager, [["POST", `/clubs/${clubC.id}/forums`, about()]], 404);
    await refused(clubC.manager, [["GET", `/clubs/${clubC.id}/forum-invitations`]], 404);

    await ok(ops("PUT", "", { on: false, reason: "A pause for now" }));
    try {
      // Except that one's own posts are one's own, as in part B.
      const others = calls.filter(
        ([method, url]) => `${method} ${url}` !== `PATCH /forum-posts/${thread}`,
      );
      await refused(first, others, 404);
      await refused(first, [["POST", `/clubs/${clubA.id}/forums`, about()]], 404);
      expect((await api(first, "GET", "/me/forum-posts")).body).toContain(thread);
      expect(await inDatabase(outsider, forum)).toEqual({});
    } finally {
      await ok(ops("PUT", "", { on: true, reason: "On again now" }));
    }
    expect((await read(outsider, forum)).reads).toBe(true);
  });

  it("nobody but its moderators changes a row, whatever the API would let through", async () => {
    const forum = await start("open");
    await ok(join(outsider, forum));
    const changed = await t.db.withActor(actor(outsider.id), async (tx) => {
      await tx.execute(sql`SELECT set_config('app.forum', ${forum}, true)`);
      const { rows: named } = await tx.execute(
        sql`UPDATE public.forums SET name = 'Mitt' WHERE id = ${forum}::uuid RETURNING id`,
      );
      const { rows: made } = await tx.execute(
        sql`UPDATE public.forum_members SET moderator = true WHERE forum_id = ${forum}::uuid RETURNING id`,
      );
      return [...named, ...made];
    });
    expect(changed).toEqual([]);
    await expect(
      t.db.withActor(actor(outsider.id), (tx) =>
        tx.execute(sql`INSERT INTO public.forum_members (forum_id, person_id, from_club_id, moderator)
          VALUES (${forum}::uuid, ${outsider.id}::uuid, ${clubB.id}::uuid, true)`),
      ),
    ).rejects.toThrow();
  });
});

describe("starting one", () => {
  it("is for managers and leaders, and nobody sees it until somebody else says yes", async () => {
    await no(api(second, "POST", `/clubs/${clubA.id}/forums`, about()), 403);
    const { startFrom } = await find(first);
    expect(startFrom).toEqual([{ id: clubA.id, name: "Ankan IF" }]);
    expect((await find(second)).startFrom).toEqual([]);

    const people = await ok<{ items: { id: string }[] }>(
      api(first, "GET", `/clubs/${clubA.id}/forum-moderators?q=siv`),
    );
    expect(people.items.map((p) => p.id)).toEqual([second.id]);
    const { id } = await ok<{ id: string }>(
      api(first, "POST", `/clubs/${clubA.id}/forums`, { ...about(), moderatorPersonId: second.id }),
    );
    await no(api(outsider, "GET", `/forums/${id}`), 404);
    expect((await find(outsider, "?q=trakten")).items.map((f) => f.id)).not.toContain(id);
    expect(await read(first, id)).toMatchObject({ state: "waiting", stop: "closed" });
    await no(askRaw(first, id, clubA), 403);
    expect(await read(second, id)).toMatchObject({ askedToModerate: true, reads: false });
    expect((await find(second)).items[0]).toMatchObject({
      id,
      place: "own",
      askedToModerate: true,
    });

    await ok(api(second, "POST", `/forums/${id}/moderators/answer`, { accept: true }));
    expect(await read(second, id)).toMatchObject({ state: "open", moderates: true, members: 2 });
    expect((await read(outsider, id)).state).toBe("open");
    await no(api(second, "POST", `/forums/${id}/moderators/answer`, { accept: true }), 404);
  });

  it("a no leaves it waiting, and the question can be asked again or taken back", async () => {
    const { id } = await ok<{ id: string }>(
      api(first, "POST", `/clubs/${clubA.id}/forums`, { ...about(), moderatorPersonId: second.id }),
    );
    await ok(api(second, "POST", `/forums/${id}/moderators/answer`, { accept: false }));
    await no(api(second, "GET", `/forums/${id}`), 404);
    const who = { clubId: clubA.id, personId: second.id };
    await ok(api(first, "POST", `/forums/${id}/moderators`, who));
    await no(api(first, "POST", `/forums/${id}/moderators`, who), 409);
    const { asked, canDelete } = await ok<ForumModeration>(
      api(first, "GET", `/forums/${id}/moderation`),
    );
    expect(asked).toMatchObject([{ person: { name: "Siv Andra", club: "Ankan IF" } }]);
    expect(canDelete).toBe(true);
    await ok(api(first, "DELETE", `/forums/${id}/namings/${asked[0]!.id}`));
    await no(api(second, "GET", `/forums/${id}`), 404);
  });

  it("asks nobody the caller does not see: another club, a child, a protected identity", async () => {
    const { id } = await ok<{ id: string }>(
      api(first, "POST", `/clubs/${clubA.id}/forums`, about()),
    );
    const child = await member(clubA, { birthDate: "2014-01-01" });
    const hidden = await member(clubA, { givenName: "Dold" });
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [hidden.id]);
    const answers = new Set<string>();
    for (const personId of [outsider.id, child.id, hidden.id, first.id, uuidv7()]) {
      const res = await api(first, "POST", `/forums/${id}/moderators`, {
        clubId: clubA.id,
        personId,
      });
      expect(res.statusCode).toBe(400);
      answers.add(code(res) ?? "");
    }
    expect(answers.size).toBe(1);
    const found = await ok<{ items: { id: string }[] }>(
      api(first, "GET", `/clubs/${clubA.id}/forum-moderators`),
    );
    expect(found.items.map((p) => p.id)).toEqual([second.id]);
  });

  it("at most five that are not closed; those with a name like it are shown", async () => {
    const ids: string[] = [];
    for (const n of [1, 2, 3, 4, 5])
      ids.push(await start("open", { name: `Kajak för nybörjare ${n}` }));
    await no(api(first, "POST", `/clubs/${clubA.id}/forums`, about()), 409);
    const { items } = await find(outsider, `?q=${encodeURIComponent("Kajak nybörjare")}&alike=1`);
    expect(items.map((f) => f.id).sort()).toEqual([...ids].sort());
    await ok(api(first, "POST", `/forums/${ids[0]!}/close`));
    // Closed, it is found by name by those who are in it only.
    const named = `?q=${encodeURIComponent("Kajak för nybörjare 1")}`;
    expect((await find(outsider, named)).items).toEqual([]);
    expect((await find(first, named)).items.map((f) => f.id)).toEqual([ids[0]]);
    await start();
    await no(api(first, "POST", `/forums/${ids[0]!}/open`), 409);
  });

  it("is changed, closed, opened and, while only its starter has written, deleted", async () => {
    const forum = await start("approval");
    await ok(
      api(first, "PATCH", `/forums/${forum}`, { name: "Nytt namn", activity: "volleyball" }),
    );
    await no(api(first, "PATCH", `/forums/${forum}`, { activity: "inte en aktivitet" }), 400);
    const thread = await ask(first, forum, clubA);
    await no(api(first, "PATCH", `/forums/${forum}`, { entry: "open" }), 409);
    await ok(api(first, "PATCH", `/forums/${forum}`, { entry: "invitation" }));
    await letInByMoving(forum);
    await ok(api(first, "POST", `/forums/${forum}/close`));
    expect(await read(second, forum)).toMatchObject({ name: "Nytt namn", state: "closed" });
    await no(askRaw(second, forum, clubA), 403);
    expect((await ok<ForumThread>(api(second, "GET", `/forum-threads/${thread}`))).id).toBe(thread);
    await ok(api(second, "POST", `/forums/${forum}/open`));
    const answer = `/forum-threads/${thread}/posts`;
    await ok(api(second, "POST", answer, post({ clubId: clubA.id })));
    await no(api(first, "DELETE", `/forums/${forum}`), 409);

    const mine = await start();
    await ask(first, mine, clubA);
    await ok(api(first, "DELETE", `/forums/${mine}`));
    await no(api(first, "GET", `/forums/${mine}`), 404);
  });
  /** Nothing is lost for a member when the way in gets narrower. */
  const letInByMoving = async (forum: string) =>
    expect((await read(second, forum)).member).toBe(true);
});

describe("members", () => {
  it("join an open one, ask in one by approval, and are seen by the moderators only", async () => {
    const open = await start("open");
    expect(await ok(join(outsider, open))).toEqual({ result: "member" });
    expect(await ok(join(outsider, open))).toEqual({ result: "member" });
    expect((await read(outsider, open)).members).toBe(3);
    await ask(outsider, open);
    await no(api(outsider, "GET", `/forums/${open}/members`), 403);

    const forum = await start("approval");
    expect(await ok(join(outsider, forum))).toEqual({ result: "asked" });
    expect((await read(outsider, forum)).request).toBe("waiting");
    const { items } = await ok<ForumRequestPage>(api(second, "GET", `/forums/${forum}/requests`));
    expect(items).toMatchObject([{ person: { name: "Ute Utanför", club: "Bävern IF" } }]);
    expect(JSON.stringify(items)).not.toContain(outsider.id);
    const answer = `/forums/${forum}/requests/${items[0]!.id}/answer`;
    await ok(api(second, "POST", answer, { letIn: true }));
    expect(await read(outsider, forum)).toMatchObject({ reads: true, member: true, stop: null });
    expect((await members(forum)).map((m) => m.person?.name)).toContain("Ute Utanför");
    expect(JSON.stringify(await members(forum))).not.toContain(outsider.id);
  });

  it("somebody who is refused is told so, and does not ask again at once", async () => {
    const forum = await start("approval");
    await ok(join(outsider, forum));
    const { items } = await ok<ForumRequestPage>(api(first, "GET", `/forums/${forum}/requests`));
    await ok(
      api(first, "POST", `/forums/${forum}/requests/${items[0]!.id}/answer`, { letIn: false }),
    );
    expect((await read(outsider, forum)).request).toBe("refused");
    await no(join(outsider, forum), 409);
    await ok(api(outsider, "DELETE", `/forums/${forum}/membership`));
    await no(join(outsider, forum), 409);
  });

  it("leave at any time; the posts stay until the writer deletes them", async () => {
    const forum = await start("approval");
    await letIn(outsider, forum);
    const thread = await ask(outsider, forum);
    await ok(api(outsider, "DELETE", `/forums/${forum}/membership`));
    await no(api(outsider, "GET", `/forum-threads/${thread}`), 404);
    expect((await ok<ForumThread>(api(first, "GET", `/forum-threads/${thread}`))).author).toEqual({
      ...{ name: "Ute Utanför", club: "Bävern IF" },
    });
    expect((await api(outsider, "GET", "/me/forum-posts")).body).toContain(thread);
    await ok(api(outsider, "DELETE", `/forum-posts/${thread}`));
  });

  it("only from a club of one's own; questions and conversations, no wishes", async () => {
    const forum = await start("open");
    await no(join(outsider, forum, clubA), 400);
    await ok(join(outsider, forum));
    await no(askRaw(outsider, forum, clubA), 400);
    await no(askRaw(outsider, forum, clubB, { kind: "wish" }), 400);
    await no(askRaw(outsider, product, clubB, { kind: "conversation" }), 400);
    await ask(outsider, forum, clubB, { kind: "question" });
  });

  it("a protected identity reads the open ones; protected later, one is in no list at once", async () => {
    const forum = await start("open");
    const approval = await start("approval", { name: "Bara vi" });
    await letIn(outsider, approval);
    await ok(join(outsider, forum));
    await ok(
      api(first, "POST", `/forums/${forum}/moderators`, {
        memberId: (await members(forum)).at(-1)!.id,
      }),
    );
    await ok(api(outsider, "POST", `/forums/${forum}/moderators/answer`, { accept: true }));
    expect((await read(first, forum)).members).toBe(3);

    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [outsider.id]);
    for (const id of [forum, approval]) {
      expect((await members(id)).map((m) => m.person?.name)).not.toContain("Ute Utanför");
      expect((await read(first, id)).members).toBe(2);
      expect((await read(first, id)).moderators.map((m) => m.name)).not.toContain("Ute Utanför");
      expect(await read(outsider, id)).toMatchObject({ reads: true, moderates: false });
      expect((await read(outsider, id)).stop).toBe("protected");
    }
    await no(api(outsider, "GET", `/forums/${forum}/members`), 403);
    const later = await start("open", { name: "Ett till" });
    expect((await read(outsider, later)).reads).toBe(true);
    await no(join(outsider, later), 409);

    await admin("UPDATE people SET protected_identity = false WHERE id = $1", [outsider.id]);
    expect((await read(first, forum)).members).toBe(3);
    expect((await read(outsider, forum)).moderates).toBe(false);
  });

  it("whoever leaves the club reads nothing from that moment, and is gone the next night", async () => {
    const forum = await start("approval");
    await letIn(outsider, forum);
    const thread = await ask(outsider, forum);
    await leaveClub(outsider);
    await no(api(outsider, "GET", `/forums/${forum}`), 404);
    await no(api(outsider, "GET", `/forum-threads/${thread}`), 404);
    // The list does not say who it was, and at night the row goes.
    expect((await members(forum)).filter((m) => m.person === null)).toHaveLength(1);
    await t.db.withSystem("test", {}, (tx) =>
      tx.execute(sql`SELECT * FROM app.end_forum_memberships(NULL, 500)`),
    );
    expect(await members(forum)).toHaveLength(2);
  });

  it("a member is taken away with a reason, objects, and is a member again when it is undone", async () => {
    const forum = await start("approval");
    await letIn(outsider, forum);
    const row = (await members(forum)).find((m) => !m.moderator)!;
    await ok(api(first, "POST", `/forums/${forum}/members/${row.id}/take-away`, HIDE));
    await no(api(outsider, "GET", `/forum-threads/${uuidv7()}`), 404);
    expect((await read(outsider, forum)).reads).toBe(false);
    await no(join(outsider, forum), 409);
    const { items } = await ok<ForumDecisionPage>(api(outsider, "GET", "/me/forum-decisions"));
    expect(items).toMatchObject([
      { kind: "removed", reason: HIDE.reason, forumName: "Tränare i trakten", ended: false },
    ]);
    const objection = { body: "Det var inte jag." };
    await ok(api(outsider, "POST", `/me/forum-decisions/${items[0]!.id}/objection`, objection));
    const answer = `/forums/${forum}/decisions/${items[0]!.id}/answer`;
    const undone = { outcome: "undone", answer: "Det var fel av oss." };
    await no(api(first, "POST", answer, undone), 409);
    await ok(api(second, "POST", answer, undone));
    expect((await read(outsider, forum)).member).toBe(true);
    // Moderators do not take each other away.
    const other = (await members(forum)).at(1)!;
    await no(api(first, "POST", `/forums/${forum}/members/${other.id}/take-away`, HIDE), 409);
  });
});

describe("inviting a club", () => {
  it("is seen by those there who can start forums, who join for themselves", async () => {
    const forum = await start("invitation");
    const clubs = `/forums/${forum}/clubs?q=${encodeURIComponent("bävern")}`;
    const { items } = await ok<{ items: { id: string; state: string | null }[] }>(
      api(first, "GET", clubs),
    );
    expect(items.find((c) => c.id === clubB.id)).toMatchObject({ state: null });
    await ok(api(first, "POST", `/forums/${forum}/invitations`, { clubId: clubB.id }));
    await no(api(first, "POST", `/forums/${forum}/invitations`, { clubId: clubB.id }), 409);
    await no(api(first, "POST", `/forums/${forum}/invitations`, { clubId: clubC.id }), 400);

    const leader = clubB.manager;
    await no(api(outsider, "GET", `/forums/${forum}`), 404);
    const invited = await read(leader, forum);
    expect(invited).toMatchObject({ reads: false, member: false, members: null });
    expect(invited.joinFrom).toEqual([{ id: clubB.id, name: "Bävern IF" }]);
    expect(invited.invitations).toMatchObject([{ club: { id: clubB.id } }]);
    expect((await find(leader)).items[0]).toMatchObject({ id: forum, place: "invited" });
    expect(await ok(join(leader, forum))).toEqual({ result: "member" });
    expect((await read(leader, forum)).reads).toBe(true);
    await no(api(outsider, "GET", `/forums/${forum}`), 404);
  });

  it("a no is for the club, and the same forum does not ask it again", async () => {
    const forum = await start("invitation");
    await ok(api(first, "POST", `/forums/${forum}/invitations`, { clubId: clubB.id }));
    const page = `/clubs/${clubB.id}/forum-invitations`;
    await no(api(outsider, "GET", page), 403);
    const { items } = await ok<{ items: { id: string }[] }>(api(clubB.manager, "GET", page));
    expect(items).toMatchObject([{ forum: { id: forum, name: "Tränare i trakten" } }]);
    await no(api(outsider, "POST", `${page}/${items[0]!.id}/decline`), 403);
    await ok(api(clubB.manager, "POST", `${page}/${items[0]!.id}/decline`));
    await no(api(clubB.manager, "GET", `/forums/${forum}`), 404);
    await no(api(first, "POST", `/forums/${forum}/invitations`, { clubId: clubB.id }), 409);
    const sent = await ok<{ items: object[] }>(api(first, "GET", `/forums/${forum}/invitations`));
    expect(sent.items).toMatchObject([{ name: "Bävern IF", declined: true }]);
  });

  it("at most twenty in a day, over all the forums somebody moderates", async () => {
    const forum = await start("open");
    for (let n = 1; n <= 20; n += 1) {
      const { id } = await buildClub(s, { name: `Nr ${n} IF` });
      await admin("INSERT INTO forum_invitations (forum_id, invited_club_id) VALUES ($1, $2)", [
        ...[forum, id],
      ]);
    }
    const other = await start("open", { name: "Ett annat" });
    await no(api(first, "POST", `/forums/${other}/invitations`, { clubId: clubB.id }), 429);
  });
});

describe("moderating one's own", () => {
  const report = (who: BuiltPerson, id: string, ground = "spam") =>
    ok(api(who, "POST", `/forum-posts/${id}/reports`, { ground, body: TEXT }));
  const reports = async (who: BuiltPerson, forum: string) =>
    (await ok<OpsForumReportPage>(api(who, "GET", `/forums/${forum}/reports`))).items;
  const atOperators = async (forum: string) =>
    (await ok<OpsForumReportPage>(queue("GET", "/reports?limit=50"))).items.filter(
      (r) => r.forum?.id === forum,
    );

  it("a post is hidden with a reason, objected to, and shown again by another moderator", async () => {
    const forum = await start("approval");
    await letIn(outsider, forum);
    const thread = await ask(outsider, forum);
    await report(second, thread);
    expect(await reports(first, forum)).toMatchObject([{ ground: "spam", post: { id: thread } }]);
    expect(await atOperators(forum)).toEqual([]);
    await no(api(operator, "GET", `/forum-threads/${thread}`, undefined, true), 404);
    await no(queue("POST", `/posts/${thread}/hide`, HIDE), 404);

    await ok(api(first, "POST", `/forums/${forum}/posts/${thread}/hide`, HIDE));
    expect(await reports(first, forum)).toEqual([]);
    const { items } = await ok<ForumDecisionPage>(api(outsider, "GET", "/me/forum-decisions"));
    const id = items[0]!.id;
    await ok(api(outsider, "POST", `/me/forum-decisions/${id}/objection`, { body: "Nej." }));
    const waiting = `/forums/${forum}/decisions?objections=1`;
    const page = await ok<OpsForumDecisionPage>(api(second, "GET", waiting));
    expect(page.items).toMatchObject([{ id, objection: "Nej.", author: { name: "Ute Utanför" } }]);
    const answer = { outcome: "undone", answer: "Vi ändrar oss." };
    await no(api(first, "POST", `/forums/${forum}/decisions/${id}/answer`, answer), 409);
    await ok(api(second, "POST", `/forums/${forum}/decisions/${id}/answer`, answer));
    expect(
      (await ok<ForumThread>(api(outsider, "GET", `/forum-threads/${thread}`))).opening.state,
    ).toBe("shown");
  });

  it("a report about a child or about a moderator comes to the operators at once", async () => {
    const forum = await start("approval");
    await letIn(outsider, forum);
    const thread = await ask(outsider, forum);
    const theirs = await ask(second, forum, clubA);
    await report(first, thread, "child");
    await report(outsider, theirs);
    // The moderator sees nothing about themselves; the other sees both.
    expect((await reports(second, forum)).map((r) => r.post?.id)).toEqual([thread]);
    expect((await reports(first, forum)).map((r) => r.post?.id)).toEqual([thread, theirs]);
    const come = await atOperators(forum);
    expect(come.map((r) => r.post?.id).sort()).toEqual([thread, theirs].sort());
    expect(come[0]!.post).toMatchObject({ body: TEXT });
    // Hidden by an operator, the forum's own moderators do not show it again.
    await ok(queue("POST", `/posts/${theirs}/hide`, HIDE));
    await no(api(first, "POST", `/forums/${forum}/posts/${theirs}/show`), 409);
    const other = await ask(outsider, forum);
    await no(queue("POST", `/posts/${other}/hide`, HIDE), 404);
  });

  it("what has waited three days, or that nobody is left for, comes to the operators", async () => {
    const raise = () =>
      t.db.withSystem("test", {}, (tx) =>
        tx.execute(sql`SELECT * FROM app.raise_forum_waiting(500)`),
      );
    const forum = await start("approval");
    await letIn(outsider, forum);
    const thread = await ask(outsider, forum);
    await report(first, thread);
    await raise();
    expect(await atOperators(forum)).toEqual([]);
    await admin(
      "UPDATE forum_reports SET created_at = now() - interval '73 hours' WHERE post_id = $1",
      [thread],
    );
    expect((await raise()).rows).toHaveLength(1);
    expect(await atOperators(forum)).toHaveLength(1);

    const later = await ask(second, forum, clubA);
    await ok(api(outsider, "PUT", `/forum-posts/${later}/hidden-author`));
    const another = await ask(outsider, forum);
    await report(second, another);
    await ok(api(first, "POST", `/forums/${forum}/moderators/step-down`));
    await ok(api(second, "POST", `/forums/${forum}/moderators/step-down`));
    await raise();
    expect(await atOperators(forum)).toHaveLength(2);
  });

  it("without a moderator it is closed for posts, and an operator asks a member", async () => {
    const forum = await start("approval");
    await letIn(outsider, forum);
    await no(ops("GET", `/${forum}/members`), 200);
    expect((await ok<ForumMemberPage>(ops("GET", `/${forum}/members`))).items).toEqual([]);
    await ok(api(first, "POST", `/forums/${forum}/moderators/step-down`));
    await ok(api(second, "DELETE", `/forums/${forum}/membership`));
    expect(await read(outsider, forum)).toMatchObject({ state: "unmoderated", stop: "closed" });
    await no(askRaw(outsider, forum), 403);
    const left = await ok<{ items: { id: string }[] }>(ops("GET", "?unmoderated=1"));
    expect(left.items.map((f) => f.id)).toContain(forum);
    const { items } = await ok<ForumMemberPage>(ops("GET", `/${forum}/members`));
    expect(items.map((m) => m.person?.name)).toContain("Ute Utanför");
    const memberId = items.find((m) => m.person?.name === "Ute Utanför")!.id;
    await ok(ops("POST", `/${forum}/moderators`, { memberId }));
    await ok(api(outsider, "POST", `/forums/${forum}/moderators/answer`, { accept: true }));
    expect(await read(outsider, forum)).toMatchObject({ state: "open", stop: null });
    await ask(outsider, forum);
  });

  it("an operator closes one with a reason that its moderators read, and only they open it", async () => {
    const forum = await start("open");
    await ok(join(outsider, forum));
    await ok(ops("POST", `/${forum}/close`, { reason: "Det handlar om personer." }));
    expect(await read(first, forum)).toMatchObject({
      ...{ state: "closed_by_operator", closedReason: "Det handlar om personer." },
    });
    expect((await read(outsider, forum)).closedReason).toBeNull();
    await no(api(first, "POST", `/forums/${forum}/open`), 409);
    await no(api(first, "PATCH", `/forums/${forum}`, { name: "Något annat" }), 409);
    await no(askRaw(outsider, forum), 403);
    await ok(ops("POST", `/${forum}/open`));
    expect(await read(first, forum)).toMatchObject({ state: "open", closedReason: null });
  });

  it("somebody shut out of one forum writes in another; an operator's is for a moderator too", async () => {
    const forum = await start("open");
    await ok(join(outsider, forum));
    const thread = await ask(outsider, forum);
    const other = await start("open", { name: "Ett annat" });
    await ok(join(outsider, other));
    const shut = { ...HIDE, days: 7 };
    await ok(api(first, "POST", `/forums/${forum}/posts/${thread}/shut-out`, shut));
    expect(await read(outsider, forum)).toMatchObject({ stop: "shut_out", reads: true });
    await no(askRaw(outsider, forum), 403);
    await ask(outsider, other);
    await ask(outsider, product, clubB, { kind: "question" }).catch(() => undefined);

    const theirs = await ask(second, forum, clubA);
    await no(api(first, "POST", `/forums/${forum}/posts/${theirs}/shut-out`, shut), 409);
    await ok(queue("POST", `/posts/${theirs}/shut-out`, shut));
    expect((await read(second, forum)).moderates).toBe(false);
    expect((await read(second, other)).moderates).toBe(true);
    // A post of another forum is not one here.
    await no(api(first, "POST", `/forums/${other}/posts/${thread}/hide`, HIDE), 404);
  });
});

describe("the list", () => {
  it("has one's own, then invitations, then one's activities, then the rest; page by page", async () => {
    await admin("UPDATE forums SET closed_at = now() WHERE kind = 'subject' AND closed_at IS NULL");
    await admin(
      "INSERT INTO club_nearby_activities (club_id, activity, group_count, found, name, slug, country) VALUES ($1, 'volleyball', 1, false, 'x', 'x', 'SE') ON CONFLICT DO NOTHING",
      [clubB.id],
    );
    const other = await start("open", { name: "Vad som helst" });
    const theirs = await start("approval", { name: "Volleyboll", activity: "volleyball" });
    const mine = await start("open", { name: "Mitt eget" });
    const leader = clubB.manager;
    await ok(join(leader, mine));
    const invited = await start("invitation", { name: "Ni är inbjudna" });
    await ok(api(first, "POST", `/forums/${invited}/invitations`, { clubId: clubB.id }));
    const { items } = await find(leader);
    expect(items.map((f) => [f.id, f.place])).toEqual([
      [mine, "own"],
      [invited, "invited"],
      [theirs, "activity"],
      [other, "other"],
    ]);
    const paged: string[] = [];
    let cursor: string | null = null;
    do {
      const page: ForumList = await find(leader, `?limit=1${cursor ? `&cursor=${cursor}` : ""}`);
      paged.push(...page.items.map((f) => f.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(paged).toEqual([mine, invited, theirs, other]);
    expect((await find(leader, "?q=volley")).items.map((f) => f.id)).toEqual([theirs]);
    // A percent sign is a percent sign.
    expect((await find(leader, "?q=%25%25")).items).toEqual([]);
  });
});

describe("what is left, and what is told", () => {
  it("erasing somebody takes every membership, request and question", async () => {
    const forum = await start("open");
    const approval = await start("approval", { name: "Bara vi" });
    await ok(join(outsider, forum));
    await ok(join(outsider, approval));
    const memberId = (await members(forum)).find((m) => m.person?.name === "Ute Utanför")!.id;
    await ok(api(first, "POST", `/forums/${forum}/moderators`, { memberId }));
    await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [outsider.id]);
    for (const table of ["forum_members", "forum_requests", "forum_namings"]) {
      const { rows } = await admin(`SELECT 1 FROM ${table} WHERE person_id = $1`, [outsider.id]);
      expect(rows, table).toEqual([]);
    }
    expect((await read(first, forum)).members).toBe(2);
  });

  it("merging two people leaves one membership, which moderates if either did; undoing gives back", async () => {
    const forum = await start("open");
    const twin = await member(clubA, { givenName: "Siv", familyName: "Andra" });
    await ok(join(twin, forum, clubA));
    const alone = await start("open", { name: "Bara tvillingen" });
    await ok(join(twin, alone, clubA));
    await admin("DELETE FROM accounts WHERE person_id = $1", [second.id]);
    const merge = await s.merge.merge(clubA.ctx, twin.id, second.id);
    const rows = async (who: string) =>
      (
        await admin<{ forum_id: string; moderator: boolean }>(
          "SELECT forum_id, moderator FROM forum_members WHERE person_id = $1 ORDER BY forum_id",
          [who],
        )
      ).rows;
    expect(await rows(twin.id)).toEqual(
      [forum, alone].sort().map((forum_id) => ({ forum_id, moderator: true })),
    );
    expect(await rows(second.id)).toEqual([]);
    await s.merge.undo(clubA.ctx, merge.id);
    expect(await rows(twin.id)).toHaveLength(2);
  });

  it("no log, history or event says who is a member or has a text", async () => {
    const forum = await start("approval", { name: "Kapten Kroks forum" });
    await letIn(outsider, forum);
    await ok(api(outsider, "DELETE", `/forums/${forum}/membership`));
    const { rows: outbox } = await admin<{ keys: string[] }>(
      "SELECT DISTINCT ARRAY(SELECT jsonb_object_keys(payload)) AS keys FROM outbox.events WHERE type LIKE 'forum.%'",
    );
    for (const { keys } of outbox) {
      expect(keys).toHaveLength(1);
      expect(keys[0]).toMatch(/^(post|report|decision|forum|naming|request|member|invitation)Id$/);
    }
    const { rows } = await admin<{ row: string }>(`
      SELECT h::text AS row FROM history.record_changes h WHERE table_name LIKE 'public.forum%'
      UNION ALL SELECT a::text FROM audit.events a WHERE action LIKE 'forum.%'
      UNION ALL SELECT x::text FROM ops.operator_actions x WHERE action LIKE 'forum.%'`);
    const text = rows.map((r) => r.row).join("\n");
    expect(text).not.toMatch(/public\.forum_(members|requests|namings)/);
    for (const secret of [TEXT, HIDE.reason, "Det handlar om personer", "Det var inte jag"]) {
      expect(text).not.toContain(secret);
    }
    // Asking, being let in and leaving: nothing names the person.
    expect(text).not.toContain(outsider.id);
    // Nor does the club's own log.
    expect(
      (await api(clubB.manager, "GET", `/clubs/${clubB.id}/audit`, undefined, true)).body,
    ).not.toContain("forum.");
  });

  it("the nightly clean-up: 30 days for a yes, 90 for an answer, a closed forum when it is empty", async () => {
    const clean = () =>
      t.db.withSystem("test", {}, (tx) => tx.execute(sql`SELECT app.clean_up_forums(500)`));
    const { id: unopened } = await ok<{ id: string }>(
      api(first, "POST", `/clubs/${clubA.id}/forums`, { ...about(), moderatorPersonId: second.id }),
    );
    const forum = await start("approval");
    await ok(join(outsider, forum));
    await ok(api(first, "POST", `/forums/${forum}/invitations`, { clubId: clubB.id }));
    const closed = await start("open", { name: "Tomt" });
    const age = async (days: number) => {
      const ago = `now() - interval '${days} days'`;
      await admin(`UPDATE forums SET created_at = ${ago} WHERE id = $1`, [unopened]);
      await admin(`UPDATE forum_requests SET created_at = ${ago} WHERE forum_id = $1`, [forum]);
      await admin(`UPDATE forum_invitations SET created_at = ${ago} WHERE forum_id = $1`, [forum]);
      await admin(`UPDATE forums SET closed_at = ${ago} WHERE id = $1`, [closed]);
      await clean();
      const { rows } = await admin<{ what: string }>(
        `SELECT 'unopened' AS what FROM forums WHERE id = $1 UNION ALL SELECT 'closed' FROM forums WHERE id = $2
         UNION ALL SELECT 'request' FROM forum_requests WHERE forum_id = $3
         UNION ALL SELECT 'invitation' FROM forum_invitations WHERE forum_id = $3`,
        [unopened, closed, forum],
      );
      return rows.map((r) => r.what);
    };
    expect(await age(29)).toEqual(["unopened", "closed", "request", "invitation"]);
    expect(await age(31)).toEqual(["closed", "request", "invitation"]);
    expect(await age(91)).toEqual(["closed"]);
    expect(await age(400)).toEqual([]);
  });
});
