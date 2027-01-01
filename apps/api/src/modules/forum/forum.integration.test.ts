// SPDX-License-Identifier: AGPL-3.0-only
// The forum (P3.42 part B, ADR 0104, docs/dpia-forum.md) through the HTTP API,
// and in the database on its own: who reads and who writes; that the path to
// an author's name reaches a name and a club and nothing else; one's own
// posts, votes, marked answers; reports, hidden posts, being shut out and
// objections; leaving, erasing, merging, the file with one's data; and that no
// log, event or history has a text.

import { sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import {
  type Forum,
  FORUM_DAILY,
  FORUM_RULES_VERSION,
  type ForumDecision,
  type ForumHiddenAuthorPage,
  type ForumThread,
  type ForumThreadPage,
  type OpsForum,
  type OpsForumAnswerPage,
  type OpsForumDecisionPage,
  type OpsForumReportPage,
  type OwnForumPostPage,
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
let env: Record<string, string>;
let forumId: string;
/** Open to the forum; the third is not. */
let clubA: BuiltClub;
let clubB: BuiltClub;
let clubC: BuiltClub;
let asker: BuiltPerson;
let helper: BuiltPerson;
let moderator: BuiltPerson;
let other: BuiltPerson;

const TEXT = "Hemligheten om kapten Krok";
const TRIES = { tries: true, reason: "They asked", explanation: "You wanted to try it" };
const RULES = { acceptRules: FORUM_RULES_VERSION };

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  env = {
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    S3_ENDPOINT: "http://127.0.0.1:1",
    S3_REGION: "garage",
    S3_ACCESS_KEY_ID: "test",
    S3_SECRET_ACCESS_KEY: "test",
    ...NO_RATE_LIMITS,
  };
  app = await createTestApp(env);
  await addOperator(t, (await buildPerson(s)).id, { label: "Alla" });
  moderator = await buildPerson(s, { givenName: "Moa", familyName: "Moderator" });
  other = await buildPerson(s, { givenName: "Olle", familyName: "Annan" });
  for (const p of [moderator, other]) {
    await addOperator(t, p.id, { label: p.givenName, capabilities: ["forum"] });
  }
  clubA = await buildClub(s, { name: "Ankan IF" });
  clubB = await buildClub(s, { name: "Bävern IF" });
  clubC = await buildClub(s, { name: "Cikadan IF" });
  const { rows } = await admin<{ id: string }>("SELECT id FROM forums");
  forumId = rows[0]!.id;
  for (const club of [clubA, clubB]) {
    expect((await ops(moderator, "PUT", `/clubs/${club.id}`, TRIES)).statusCode).toBe(200);
  }
  expect(
    (await ops(moderator, "PATCH", "", { reach: "clubs", reason: "Two try it" })).statusCode,
  ).toBe(200);
});
// New ones for each test: the limits of a day and of a minute are per person.
beforeEach(async () => {
  asker = await member(clubA, { givenName: "Astrid", familyName: "Frågare" });
  helper = await member(clubB, { givenName: "Bo", familyName: "Hjälpare" });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

type Method = "GET" | "PUT" | "POST" | "PATCH" | "DELETE";
async function api(
  personId: string,
  method: Method,
  url: string,
  body?: unknown,
  { mfa = false, on = app }: { mfa?: boolean; on?: TestApp } = {},
) {
  return on.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(personId, { mfa })}` },
      ...(body === undefined ? {} : { payload: body as Record<string, unknown> }),
    } satisfies InjectOptions);
}
const ops = (by: BuiltPerson, method: Method, path: string, body?: unknown) =>
  api(by.id, method, `/ops/forum${path}`, body, { mfa: true });
const code = (res: { json: () => unknown }) => (res.json() as { detail?: string }).detail;
const admin = <R extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
  t.query<R>("admin", text, values);
const count = async (table: string, where: string, value: string) =>
  (
    await admin<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where} = $1`, [
      value,
    ])
  ).rows[0]!.n;

async function member(club: BuiltClub, over: Parameters<typeof buildPerson>[1] = {}) {
  const person = await buildPerson(s, over);
  await s.memberships.addMember(club.ctx, person.id);
  await admin("UPDATE club_memberships SET status = 'active' WHERE person_id = $1", [person.id]);
  return person;
}
const post = (over: object = {}) => ({ clientId: uuidv7(), body: TEXT, ...RULES, ...over });
const askRaw = (who: BuiltPerson, club: BuiltClub, over: object = {}) =>
  api(who.id, "POST", `/forums/${forumId}/threads`, {
    ...post(),
    clubId: club.id,
    kind: "question",
    title: "Hur byter man säsong?",
    ...over,
  });
async function ask(who = asker, club = clubA, over: object = {}) {
  const res = await askRaw(who, club, over);
  expect(res.statusCode, res.body).toBe(201);
  return res.json<{ id: string }>().id;
}
const answerRaw = (threadId: string, who = helper, club = clubB, over: object = {}) =>
  api(who.id, "POST", `/forum-threads/${threadId}/posts`, { ...post(), clubId: club.id, ...over });
async function answer(threadId: string, who = helper, club = clubB, over: object = {}) {
  const res = await answerRaw(threadId, who, club, over);
  expect(res.statusCode, res.body).toBe(201);
  return res.json<{ id: string }>().id;
}
async function read(threadId: string, who = helper) {
  const res = await api(who.id, "GET", `/forum-threads/${threadId}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<ForumThread>();
}
const listed = async (who: BuiltPerson, query = "") => {
  const res = await api(who.id, "GET", `/forums/${forumId}/threads${query}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<ForumThreadPage>();
};
const HIDE = { ground: "person", reason: "Den nämner en medlem." };

describe("who reads", () => {
  it("adults of a club that tries it, as they are told themselves", async () => {
    const res = await api(asker.id, "GET", "/me/forums");
    expect(res.json<{ items: Forum[] }>().items).toEqual([
      {
        id: forumId,
        kind: "product",
        stop: null,
        shutOut: null,
        rulesVersion: FORUM_RULES_VERSION,
        rulesAccepted: false,
        clubs: [{ id: clubA.id, name: "Ankan IF" }],
      },
    ]);
  });

  /** Everything there is, asked by somebody it is not for. */
  const everything = async (who: BuiltPerson, thread: string, on = app) => {
    const club = { clubId: clubA.id };
    const calls: [Method, string, unknown?][] = [
      ["GET", "/me/forums"],
      ["GET", "/me/forum-posts"],
      ["GET", "/me/forum-decisions"],
      ["GET", "/me/forum-hidden-authors"],
      ["GET", `/forums/${forumId}/threads`],
      ["GET", `/forums/${forumId}/search?q=byter`],
      ["GET", `/forum-threads/${thread}`],
      ["POST", `/forums/${forumId}/threads`, { ...post(club), kind: "question", title: "x" }],
      ["POST", `/forum-threads/${thread}/posts`, post(club)],
      ["PUT", `/forum-threads/${thread}/vote`],
      ["DELETE", `/forum-threads/${thread}/vote`],
      ["PUT", `/forum-threads/${thread}/helped`, { postId: null }],
      ["PATCH", `/forum-posts/${thread}`, { body: "x" }],
      ["DELETE", `/forum-posts/${thread}`],
      ["POST", `/forum-posts/${thread}/reports`, { ground: "spam" }],
      ["PUT", `/forum-posts/${thread}/hidden-author`],
      ["POST", `/forums/${forumId}/pictures`, { contentType: "image/png", size: 10 }],
    ];
    for (const [method, url, body] of calls) {
      const res = await api(who.id, method, url, body, { on });
      expect(res.statusCode, `${method} ${url}: ${res.body}`).toBe(404);
      expect(res.body).not.toContain("forum_");
    }
    expect((await api(who.id, "GET", "/me", undefined, { on })).body).not.toContain("forum");
  };

  it("nobody under 18 or without a birth date, nobody in other clubs: no sign that it exists", async () => {
    const thread = await ask();
    const today = new Date();
    // The same day that many years ago; on 29 February the 28th, when that year had none.
    const born = (years: number, days: number) => {
      const year = today.getUTCFullYear() - years;
      const month = today.getUTCMonth();
      const day = Math.min(today.getUTCDate(), new Date(Date.UTC(year, month + 1, 0)).getUTCDate());
      return new Date(Date.UTC(year, month, day + days)).toISOString().slice(0, 10);
    };
    const almost = await member(clubA, { birthDate: born(18, 1) });
    const unknown = await member(clubA);
    await admin("UPDATE people SET birth_date = NULL WHERE id = $1", [unknown.id]);
    const elsewhere = await member(clubC);
    const nowhere = await buildPerson(s);
    for (const who of [almost, unknown, elsewhere, nowhere]) {
      await everything(who, thread);
      // The database on its own, whatever the policy says.
      const rows = await t.db.withActor(actor(who.id), async (tx) => {
        const seen = [];
        for (const table of ["forums", "forum_threads", "forum_posts", "forum_pictures"]) {
          const { rows } = await tx.execute(sql`SELECT id FROM ${sql.raw(`public.${table}`)}`);
          seen.push(...rows);
        }
        return seen;
      });
      expect(rows).toEqual([]);
    }
    const justNow = await member(clubA, { birthDate: born(18, 0) });
    expect((await api(justNow.id, "GET", `/forum-threads/${thread}`)).statusCode).toBe(200);
  });

  it("nobody at all with FEATURE_FORUM off", async () => {
    const thread = await ask();
    const off = await createTestApp({ ...env, FEATURE_FORUM: "false" });
    try {
      await everything(asker, thread, off);
      const res = await api(moderator.id, "GET", "/ops/forum", undefined, { on: off, mfa: true });
      expect(res.statusCode).toBe(404);
    } finally {
      await off.close();
    }
  });

  it("is open for everyone only when two moderate, in the database too", async () => {
    const elsewhere = await member(clubC);
    await expect(
      admin(
        "UPDATE platform_operator_capabilities SET valid_to = now() WHERE person_id = $1 AND capability = 'forum'",
        [other.id],
      ).then(async () => {
        await admin(
          "UPDATE platform_operator_capabilities SET valid_to = now() WHERE capability = 'forum' AND person_id <> $1",
          [moderator.id],
        );
      }),
    ).resolves.toBeUndefined();
    const few = await ops(moderator, "PATCH", "", { reach: "everyone", reason: "All of them" });
    expect([few.statusCode, code(few)]).toEqual([409, "forum_moderators_too_few"]);
    await expect(admin("UPDATE forums SET reach = 'everyone'")).rejects.toMatchObject({
      constraint: "forums_moderators",
    });
    await admin(
      "UPDATE platform_operator_capabilities SET valid_to = NULL WHERE capability = 'forum'",
    );
    const open = await ops(moderator, "PATCH", "", { reach: "everyone", reason: "All of them" });
    expect(open.statusCode, open.body).toBe(200);
    expect((await listed(elsewhere)).items).toBeInstanceOf(Array);
    await ops(moderator, "PATCH", "", { reach: "clubs", reason: "Not yet after all" });
    expect((await api(elsewhere.id, "GET", `/forums/${forumId}/threads`)).statusCode).toBe(404);
  });

  it("is closed for new posts when nobody moderates", async () => {
    await admin(
      "UPDATE platform_operator_capabilities SET valid_to = now() WHERE capability = 'forum'",
    );
    try {
      expect((await askRaw(asker, clubA)).statusCode).toBe(403);
      const res = await api(asker.id, "GET", "/me/forums");
      expect(res.json<{ items: Forum[] }>().items[0]!.stop).toBe("closed");
      expect((await listed(asker)).items.length).toBeGreaterThan(0);
    } finally {
      await admin(
        "UPDATE platform_operator_capabilities SET valid_to = NULL WHERE capability = 'forum'",
      );
    }
  });
});

describe("the path to an author", () => {
  it("is a name and the club they wrote from, and nothing else about them", async () => {
    const thread = await ask();
    const reply = await answer(thread);
    const { statusCode, body } = await api(asker.id, "GET", `/forum-threads/${thread}`);
    expect(statusCode).toBe(200);
    const page = JSON.parse(body) as ForumThread;
    expect(page.opening.author).toEqual({ name: "Astrid Frågare", club: "Ankan IF" });
    expect(page.posts[0]!.author).toEqual({ name: "Bo Hjälpare", club: "Bävern IF" });
    const list = JSON.stringify(await listed(asker));
    // No ID of a person or a club, in any answer.
    for (const secret of [asker.id, helper.id, clubA.id, clubB.id, "1985", "example.test"]) {
      expect(body).not.toContain(secret);
      expect(list).not.toContain(secret);
    }

    // The database: Astrid reaches Bo's name through the function, and no row of his.
    await t.db.withActor(actor(asker.id), async (tx) => {
      const { rows } = await tx.execute(
        sql`SELECT * FROM app.forum_authors(${`{${thread},${reply}}`}::uuid[]) ORDER BY post_id`,
      );
      expect(rows).toEqual([
        {
          post_id: thread,
          author: { givenName: "Astrid", familyName: "Frågare", club: "Ankan IF" },
        },
        { post_id: reply, author: { givenName: "Bo", familyName: "Hjälpare", club: "Bävern IF" } },
      ]);
      for (const table of [
        "people",
        "club_profiles",
        "club_memberships",
        "club_role_assignments",
        "accounts",
      ]) {
        const column = table === "people" ? "id" : "person_id";
        const { rows } = await tx.execute(
          sql`SELECT * FROM ${sql.raw(`public.${table}`)} WHERE ${sql.raw(column)} = ${helper.id}::uuid`,
        );
        expect(rows, table).toEqual([]);
      }
      const { rows: clubs } = await tx.execute(
        sql`SELECT * FROM public.clubs WHERE id = ${clubB.id}::uuid`,
      );
      expect(clubs).toEqual([]);
      // The helpers behind it are not for the application's role.
      for (const helperFunction of [
        sql`app.forum_belongs(${helper.id}::uuid, ${clubB.id}::uuid)`,
        sql`app.forum_shown(${helper.id}::uuid)`,
        sql`app.forum_adult(${helper.id}::uuid)`,
      ]) {
        await tx.execute(sql`SAVEPOINT asked`);
        await expect(tx.execute(sql`SELECT ${helperFunction}`)).rejects.toThrow();
        await tx.execute(sql`ROLLBACK TO SAVEPOINT asked`);
      }
      // Nor does it leave the door open behind itself.
      const { rows: left } = await tx.execute<{ lookup: string | null }>(
        sql`SELECT app.setting('app.lookup') AS lookup`,
      );
      expect(left[0]!.lookup ?? "").toBe("");
    });

    // Somebody who does not read the forum gets nothing for the same posts.
    const outside = await member(clubC);
    await t.db.withActor(actor(outside.id), async (tx) => {
      const { rows } = await tx.execute(
        sql`SELECT * FROM app.forum_authors(${`{${thread},${reply}}`}::uuid[])`,
      );
      expect(rows).toEqual([]);
    });
  });

  it("shows the club only while they belong to it; with a child there too", async () => {
    const writer = await member(clubB, { givenName: "Gunnar", familyName: "Går" });
    await s.memberships.addMember(clubA.ctx, writer.id);
    await admin("UPDATE club_memberships SET status = 'active' WHERE person_id = $1", [writer.id]);
    const thread = await ask(writer, clubB);
    // The one written from, not another they are in.
    expect((await read(thread, asker)).opening.author).toEqual({
      name: "Gunnar Går",
      club: "Bävern IF",
    });
    await admin(
      "UPDATE club_memberships SET valid_to = now(), status = 'left' WHERE person_id = $1 AND club_id = $2",
      [writer.id, clubB.id],
    );
    expect((await read(thread, asker)).opening.author).toEqual({ name: "Gunnar Går", club: null });
    expect((await askRaw(writer, clubB)).statusCode).toBe(400);
  });

  it("a protected identity reads and does not write; protected later, the name goes at once", async () => {
    const writer = await member(clubB, { givenName: "Siv", familyName: "Skyddad" });
    const thread = await ask(writer, clubB);
    for (const [on, off] of [
      [
        "UPDATE people SET protected_identity = true WHERE id = $1",
        "UPDATE people SET protected_identity = false WHERE id = $1",
      ],
      [
        "UPDATE club_profiles SET protected_identity_club = true WHERE person_id = $1",
        "UPDATE club_profiles SET protected_identity_club = false WHERE person_id = $1",
      ],
    ] as const) {
      await admin(on, [writer.id]);
      const page = await read(thread, asker);
      expect(page.opening).toMatchObject({ author: null, body: TEXT, state: "shown" });
      expect(JSON.stringify(page)).not.toContain("Skyddad");
      expect((await listed(asker)).items.find((x) => x.id === thread)!.author).toBeNull();
      // They read, and nothing more.
      expect((await read(thread, writer)).opening.mine).toBe(true);
      expect((await askRaw(writer, clubB)).statusCode).toBe(403);
      expect((await answerRaw(thread, writer)).statusCode).toBe(403);
      expect((await api(writer.id, "PUT", `/forum-threads/${thread}/vote`)).statusCode).toBe(403);
      // In the database too.
      await expect(
        t.db.withActor(actor(writer.id), (tx) =>
          tx.execute(sql`INSERT INTO public.forum_posts (forum_id, thread_id, author_person_id, from_club_id, body)
            VALUES (${forumId}::uuid, ${thread}::uuid, ${writer.id}::uuid, ${clubB.id}::uuid, 'x')`),
        ),
      ).rejects.toThrow();
      await admin(off, [writer.id]);
      expect((await read(thread, asker)).opening.author).toMatchObject({ name: "Siv Skyddad" });
    }
  });
});

describe("writing", () => {
  it("the rules are accepted with the first post, and only then", async () => {
    const writer = await member(clubA);
    const without = await askRaw(writer, clubA, { acceptRules: undefined });
    expect([without.statusCode, code(without)]).toEqual([409, "forum_rules_required"]);
    expect(await count("forum_posts", "author_person_id", writer.id)).toBe(0);
    expect((await askRaw(writer, clubA, { acceptRules: FORUM_RULES_VERSION + 1 })).statusCode).toBe(
      409,
    );
    await ask(writer, clubA);
    await ask(writer, clubA, { acceptRules: undefined });
    expect(await count("forum_rule_acceptances", "person_id", writer.id)).toBe(1);
  });

  it("the same post sent twice is one, also at the same time", async () => {
    const same = { clientId: uuidv7() };
    const ids = await Promise.all([ask(asker, clubA, same), ask(asker, clubA, same)]);
    expect(ids[0]).toBe(ids[1]);
    const once = { clientId: uuidv7() };
    const first = await answer(ids[0], helper, clubB, once);
    expect(await answer(ids[0], helper, clubB, once)).toBe(first);
    expect((await read(ids[0])).replies).toBe(1);
  });

  it("only from a club of one's own, only a question or a wish, and so much in a day", async () => {
    const res = await askRaw(asker, clubB);
    expect([res.statusCode, code(res)]).toEqual([400, "forum_club_unknown"]);
    expect((await askRaw(asker, clubA, { kind: "news" })).statusCode).toBe(400);
    const writer = await member(clubA);
    for (let i = 0; i < FORUM_DAILY.threads; i++) await ask(writer, clubA);
    const over = await askRaw(writer, clubA);
    expect([over.statusCode, code(over)]).toEqual([429, "forum_daily_limit"]);
  });

  it("one changes and deletes one's own at any time, and nobody else's", async () => {
    const thread = await ask();
    const reply = await answer(thread);
    expect(
      (await api(helper.id, "PATCH", `/forum-posts/${thread}`, { body: "x" })).statusCode,
    ).toBe(403);
    expect((await api(helper.id, "DELETE", `/forum-posts/${thread}`)).statusCode).toBe(403);
    const edit = { title: "Ny rubrik", body: "Ny text" };
    expect((await api(asker.id, "PATCH", `/forum-posts/${thread}`, edit)).statusCode).toBe(200);
    expect((await read(thread)).opening).toMatchObject({
      body: "Ny text",
      editedAt: expect.any(String) as string,
    });
    expect((await read(thread)).title).toBe("Ny rubrik");

    // The question goes; what others wrote stays, under "a deleted post".
    expect((await api(asker.id, "DELETE", `/forum-posts/${thread}`)).statusCode).toBe(200);
    const left = await read(thread);
    expect(left.title).toBeNull();
    expect(left.opening).toMatchObject({ state: "deleted", body: null, author: null, mine: false });
    expect(left.posts).toHaveLength(1);
    const { rows } = await admin("SELECT * FROM forum_posts WHERE id = $1", [thread]);
    expect(rows[0]).toMatchObject({
      author_person_id: null,
      title: null,
      body: null,
      from_club_id: null,
    });
    expect((await answerRaw(thread)).statusCode).toBe(409);
    // With the last post the thread goes too.
    expect((await api(helper.id, "DELETE", `/forum-posts/${reply}`)).statusCode).toBe(200);
    expect((await api(helper.id, "GET", `/forum-threads/${thread}`)).statusCode).toBe(404);
    expect(await count("forum_threads", "id", thread)).toBe(0);
  });

  it("whoever asked marks the answer that helped, and takes it back", async () => {
    const thread = await ask();
    const reply = await answer(thread);
    const mark = (who: BuiltPerson, postId: string | null) =>
      api(who.id, "PUT", `/forum-threads/${thread}/helped`, { postId });
    expect((await mark(helper, reply)).statusCode).toBe(403);
    expect((await mark(asker, thread)).statusCode).toBe(409);
    expect((await mark(asker, await answer(await ask()))).statusCode).toBe(409);
    expect((await mark(asker, reply)).statusCode).toBe(200);
    expect(await read(thread)).toMatchObject({ helped: true, helpedPost: { id: reply } });
    expect((await mark(asker, null)).statusCode).toBe(200);
    expect((await read(thread)).helped).toBe(false);
    await mark(asker, reply);
    await api(helper.id, "DELETE", `/forum-posts/${reply}`);
    expect(await read(thread)).toMatchObject({ helped: false, helpedPost: null, replies: 0 });
  });

  it("one vote for each person and wish; the number is told, never who", async () => {
    const wish = await ask(asker, clubA, { kind: "wish", title: "Mörkt läge i kalendern" });
    const vote = (who: BuiltPerson, method: "PUT" | "DELETE" = "PUT", id = wish) =>
      api(who.id, method, `/forum-threads/${id}/vote`);
    for (const who of [helper, helper, asker]) expect((await vote(who)).statusCode).toBe(200);
    expect(await read(wish)).toMatchObject({ votes: 2, voted: true });
    await vote(helper, "DELETE");
    expect(await read(wish)).toMatchObject({ votes: 1, voted: false });
    const question = await ask();
    expect(code(await vote(helper, "PUT", question))).toBe("forum_not_a_wish");
    // Neither the operators nor any log can be asked who.
    for (const who of [helper.id, moderator.id]) {
      const { rows } = await t.db.withActor(actor(who), (tx) =>
        tx.execute(sql`SELECT person_id FROM public.forum_votes WHERE thread_id = ${wish}::uuid`),
      );
      expect(rows).toEqual([]);
    }
    const { rows: history } = await admin(
      "SELECT 1 FROM history.record_changes WHERE table_name = 'public.forum_votes'",
    );
    expect(history).toEqual([]);
    const { items } = await listed(asker, "?sort=votes");
    expect(items.every((x) => x.kind === "wish")).toBe(true);
    expect(items[0]!.id).toBe(wish);
  });

  it("search finds threads by their words, never people", async () => {
    const thread = await ask(asker, clubA, {
      title: "Importera medlemmar från kalkylark",
      body: "Xylofonfilen",
    });
    const reply = await ask(helper, clubB, { title: "Något helt annat" });
    await answer(reply, asker, clubA, { body: "Det står i xylofonboken." });
    const search = async (q: string, alike = "") =>
      (await api(helper.id, "GET", `/forums/${forumId}/search?q=${encodeURIComponent(q)}${alike}`))
        .json<ForumThreadPage>()
        .items.map((x) => x.id);
    expect(await search("import kalkyl")).toEqual([thread]);
    expect((await search("xylofon")).sort()).toEqual([thread, reply].sort());
    expect(await search("import saknas")).toEqual([]);
    // Like a question that is being written: any of its words.
    expect(await search("Hur importerar man något från ett kalkylark?", "&alike=1")).toContain(
      thread,
    );
    expect(await search("Astrid Frågare")).toEqual([]);
    expect(await search("Ankan")).toEqual([]);
    expect(await search("' | & ! ( :*")).toEqual([]);
  });

  it("pages by key through threads and answers", async () => {
    const thread = await ask();
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push(await answer(thread));
    const first = (
      await api(asker.id, "GET", `/forum-threads/${thread}?limit=3`)
    ).json<ForumThread>();
    expect(first.posts.map((p) => p.id)).toEqual(ids.slice(0, 3));
    const rest = (
      await api(asker.id, "GET", `/forum-threads/${thread}?limit=3&cursor=${first.nextCursor!}`)
    ).json<ForumThread>();
    expect(rest.posts.map((p) => p.id)).toEqual(ids.slice(3));
    expect(rest.nextCursor).toBeNull();
    for (const query of ["?limit=2", "?limit=2&kind=question", "?limit=2&sort=votes"]) {
      const all = (await listed(asker, query.replace("limit=2", "limit=50"))).items.map(
        (x) => x.id,
      );
      const paged: string[] = [];
      let cursor: string | null = null;
      do {
        const page: ForumThreadPage = await listed(
          asker,
          `${query}${cursor ? `&cursor=${cursor}` : ""}`,
        );
        paged.push(...page.items.map((x) => x.id));
        cursor = page.nextCursor;
      } while (cursor);
      expect(paged.slice(0, all.length), query).toEqual(all);
      expect(new Set(paged).size).toBe(paged.length);
    }
  });

  it("pictures: one's own, in one post, and gone with it", async () => {
    const upload = async (who = asker) => {
      const started = await api(who.id, "POST", `/forums/${forumId}/pictures`, {
        contentType: "image/png",
        size: 1000,
      });
      expect(started.statusCode, started.body).toBe(201);
      return started.json<{ pictureId: string }>().pictureId;
    };
    const done = (id: string, who = asker) => api(who.id, "POST", `/forum-pictures/${id}/uploaded`);
    const film = { contentType: "video/mp4", size: 1000 };
    expect((await api(asker.id, "POST", `/forums/${forumId}/pictures`, film)).statusCode).toBe(400);
    const mine = await upload();
    // Not received yet.
    expect((await askRaw(asker, clubA, { pictures: [{ id: mine }] })).statusCode).toBe(400);
    expect((await done(mine, helper)).statusCode).toBe(404);
    expect((await done(mine)).statusCode).toBe(200);
    const theirs = await upload(helper);
    await done(theirs, helper);
    expect((await askRaw(asker, clubA, { pictures: [{ id: theirs }] })).statusCode).toBe(400);
    const thread = await ask(asker, clubA, { pictures: [{ id: mine, alt: "Knappen" }] });
    expect((await askRaw(asker, clubA, { pictures: [{ id: mine }] })).statusCode).toBe(400);
    expect((await read(thread)).opening.pictures).toMatchObject([
      { id: mine, alt: "Knappen", status: "processing", urls: null },
    ]);
    await admin(
      "UPDATE forum_pictures SET status = 'ready', width = 10, height = 10 WHERE id = $1",
      [mine],
    );
    expect((await read(thread)).opening.pictures[0]!.urls!.small).toContain(
      `forum-pictures/${mine}/480.webp`,
    );
    await api(asker.id, "DELETE", `/forum-posts/${thread}`);
    expect(await count("forum_pictures", "id", mine)).toBe(0);
    const { rows } = await admin(
      "SELECT payload FROM outbox.events WHERE type = 'forum.picture.deleted' AND payload ->> 'pictureId' = $1",
      [mine],
    );
    expect(rows).toHaveLength(1);
  });
});

describe("moderating", () => {
  const report = (postId: string, who = asker, body: object = { ground: "person" }) =>
    api(who.id, "POST", `/forum-posts/${postId}/reports`, body);
  const queue = async (by = moderator, query = "") => {
    const res = await ops(by, "GET", `/reports${query}`);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<OpsForumReportPage>();
  };
  const decisions = async (by: BuiltPerson, query = "") =>
    (await ops(by, "GET", `/decisions${query}`)).json<OpsForumDecisionPage>();
  const own = async (who: BuiltPerson) =>
    (await api(who.id, "GET", "/me/forum-decisions")).json<{ items: ForumDecision[] }>().items;

  it("a report about a child goes first, and nobody is told who reported", async () => {
    const thread = await ask();
    const reply = await answer(thread);
    expect((await report(reply, asker, { ground: "spam" })).statusCode).toBe(201);
    // Once more is the same report.
    expect((await report(reply, asker, { ground: "hate" })).statusCode).toBe(201);
    const second = await answer(thread);
    expect((await report(second, asker, { ground: "child", body: "Ser fel ut" })).statusCode).toBe(
      201,
    );
    const { items } = await queue();
    expect(items[0]).toMatchObject({ ground: "child", urgent: true, body: "Ser fel ut" });
    expect(items[0]!.post).toMatchObject({
      id: second,
      body: TEXT,
      threadId: thread,
      threadTitle: "Hur byter man säsong?",
      author: { name: "Bo Hjälpare", club: "Bävern IF" },
    });
    expect(items.filter((r) => r.post?.id === reply)).toHaveLength(1);
    expect(JSON.stringify(items)).not.toContain(asker.id);
    expect(JSON.stringify(items)).not.toContain(helper.id);
    expect((await ops(moderator, "GET", "")).json<OpsForum>()).toMatchObject({
      reach: "clubs",
      moderators: 3,
      urgentReports: 1,
    });
    // Nothing wrong: closed for everybody who reported it.
    const closing = await ops(moderator, "POST", `/reports/${items[0]!.id}/close`);
    expect(closing.statusCode, closing.body).toBe(200);
    expect((await queue()).items.some((r) => r.post?.id === second)).toBe(false);
    expect((await queue(moderator, "?closed=1")).items[0]).toMatchObject({ outcome: "kept" });
    // Two reports in the order they came.
    const page = await queue(moderator, "?limit=1");
    expect(page.items).toHaveLength(1);
  });

  it("a hidden post is gone for others at once; its author reads why, and another moderator answers", async () => {
    const thread = await ask(helper, clubB);
    await answer(thread, asker, clubA);
    await report(thread);
    expect((await ops(moderator, "POST", `/posts/${thread}/hide`, HIDE)).statusCode).toBe(200);
    expect((await listed(asker)).items.some((x) => x.id === thread)).toBe(false);
    const seen = await read(thread, asker);
    expect(seen).toMatchObject({ title: null, author: null });
    expect(seen.opening).toMatchObject({
      state: "hidden",
      hiddenGround: "person",
      body: null,
      author: null,
    });
    expect(JSON.stringify(seen)).not.toContain(HIDE.reason);
    expect((await read(thread, helper)).opening).toMatchObject({
      state: "hidden",
      body: TEXT,
      mine: true,
    });
    expect((await queue()).items.some((r) => r.post?.id === thread)).toBe(false);

    const [decision] = await own(helper);
    expect(decision).toMatchObject({
      kind: "hidden",
      reason: HIDE.reason,
      postId: thread,
      ended: false,
    });
    const object = (who: BuiltPerson) =>
      api(who.id, "POST", `/me/forum-decisions/${decision!.id}/objection`, {
        body: "Jag menade inte så.",
      });
    expect((await object(asker)).statusCode).toBe(409);
    expect((await object(helper)).statusCode).toBe(201);
    expect((await object(helper)).statusCode).toBe(409);

    const answering = (by: BuiltPerson) =>
      ops(by, "POST", `/decisions/${decision!.id}/answer`, {
        outcome: "undone",
        answer: "Du har rätt.",
      });
    expect((await decisions(other, "?objections=1")).items[0]).toMatchObject({
      id: decision!.id,
      objection: "Jag menade inte så.",
      mine: false,
    });
    expect(code(await answering(moderator))).toBe("forum_other_moderator");
    expect((await answering(other)).statusCode).toBe(200);
    expect((await read(thread, asker)).opening).toMatchObject({ state: "shown", body: TEXT });
    expect((await listed(asker)).items.some((x) => x.id === thread)).toBe(true);
    expect((await own(helper))[0]).toMatchObject({ answer: "Du har rätt.", ended: true });
  });

  it("whoever is shut out reads, deletes and objects, and neither writes nor votes", async () => {
    const writer = await member(clubB);
    const thread = await ask(writer, clubB);
    const wish = await ask(asker, clubA, { kind: "wish" });
    const out = { ...HIDE, days: 30 };
    expect((await ops(moderator, "POST", `/posts/${thread}/shut-out`, out)).statusCode).toBe(201);
    const [forum] = (await api(writer.id, "GET", "/me/forums")).json<{ items: Forum[] }>().items;
    expect(forum).toMatchObject({
      stop: "shut_out",
      shutOut: { reason: HIDE.reason, kind: "shut_out" },
    });
    expect((await askRaw(writer, clubB)).statusCode).toBe(403);
    expect((await answerRaw(wish, writer)).statusCode).toBe(403);
    expect((await api(writer.id, "PUT", `/forum-threads/${wish}/vote`)).statusCode).toBe(403);
    expect((await read(wish, writer)).id).toBe(wish);
    expect(
      (await api(writer.id, "PATCH", `/forum-posts/${thread}`, { body: "Ändrad" })).statusCode,
    ).toBe(200);
    expect((await api(writer.id, "DELETE", `/forum-posts/${thread}`)).statusCode).toBe(200);
    const id = forum!.shutOut!.id;
    expect((await ops(other, "POST", `/decisions/${id}/end`)).statusCode).toBe(200);
    expect((await askRaw(writer, clubB)).statusCode).toBe(201);
    // Until further notice, and over by itself after its time.
    const again = await ask(writer, clubB);
    await ops(moderator, "POST", `/posts/${again}/shut-out`, { ...HIDE, days: null });
    expect((await askRaw(writer, clubB)).statusCode).toBe(403);
    await admin(
      "UPDATE forum_decisions SET until = now() - interval '1 minute' WHERE person_id = $1",
      [writer.id],
    );
    expect((await askRaw(writer, clubB)).statusCode).toBe(201);
  });

  it("no moderator sees or decides what is about themselves", async () => {
    const both = await member(clubA, { givenName: "Dubbla", familyName: "Roller" });
    await addOperator(t, both.id, { label: "Dubbel", capabilities: ["forum"] });
    try {
      const thread = await ask(both, clubA);
      await report(thread, asker, { ground: "hate" });
      expect((await queue(moderator)).items.some((r) => r.post?.id === thread)).toBe(true);
      const seen = await queue(both);
      expect(seen.items.some((r) => r.post?.id === thread)).toBe(false);
      const waiting = async (by: BuiltPerson) =>
        (await ops(by, "GET", "")).json<OpsForum>().reports;
      expect(await waiting(both)).toBe((await waiting(moderator)) - 1);
      const id = (await queue(moderator)).items.find((r) => r.post?.id === thread)!.id;
      expect((await ops(both, "POST", `/reports/${id}/close`)).statusCode).toBe(404);
      for (const path of ["hide", "shut-out"]) {
        const res = await ops(both, "POST", `/posts/${thread}/${path}`, {
          ...HIDE,
          ...(path === "hide" ? {} : { days: 7 }),
        });
        expect(code(res)).toBe("forum_other_moderator");
      }
      await ops(moderator, "POST", `/posts/${thread}/hide`, HIDE);
      expect((await decisions(both)).items.some((d) => d.postId === thread)).toBe(false);
    } finally {
      await admin(
        "UPDATE platform_operator_capabilities SET valid_to = now() WHERE person_id = $1",
        [both.id],
      );
    }
  });

  it("is for operators with the capability and a second factor", async () => {
    const support = await buildPerson(s);
    await addOperator(t, support.id, {
      label: "Stöd",
      capabilities: ["support"],
      agreementSignedOn: "2026-12-01",
    });
    expect((await ops(support, "GET", "")).statusCode).toBe(403);
    expect((await ops(asker, "GET", "")).statusCode).toBe(403);
    expect((await api(moderator.id, "GET", "/ops/forum")).statusCode).toBe(403);
    // A moderator of no club reads the forum with it, and does not write as themselves.
    const thread = await ask();
    expect((await api(moderator.id, "GET", `/forum-threads/${thread}`)).statusCode).toBe(403);
    const seen = await api(moderator.id, "GET", `/forum-threads/${thread}`, undefined, {
      mfa: true,
    });
    expect(seen.statusCode).toBe(200);
    expect((await askRaw(moderator, clubA)).statusCode).toBe(403);
  });

  it("news and answers from whoever runs the service have no person on them", async () => {
    const news = { clientId: uuidv7(), title: "Nytt i januari", body: "Kalendern är snabbare." };
    const written = await ops(moderator, "POST", "/posts", news);
    expect(written.statusCode, written.body).toBe(201);
    const { id } = written.json<{ id: string }>();
    expect((await ops(other, "POST", "/posts", news)).json<{ id: string }>().id).toBe(id);
    const page = await read(id, asker);
    expect(page).toMatchObject({ kind: "news", official: true, author: null });
    expect((await listed(asker, "?kind=news")).items.map((x) => x.id)).toEqual([id]);
    const thread = await ask();
    const reply = await ops(moderator, "POST", "/posts", {
      clientId: uuidv7(),
      threadId: thread,
      body: "Så här.",
    });
    expect(reply.statusCode, reply.body).toBe(201);
    expect((await read(thread)).posts[0]).toMatchObject({
      official: true,
      author: null,
      mine: false,
    });
    const { rows } = await admin("SELECT author_person_id FROM forum_posts WHERE by_operator");
    expect(rows.every((r) => r.author_person_id === null)).toBe(true);
    expect(
      (await ops(other, "PATCH", `/posts/${id}`, { title: "Nytt", body: "Ändrat" })).statusCode,
    ).toBe(200);
    expect((await api(asker.id, "PUT", `/forum-posts/${id}/hidden-author`)).statusCode).toBe(409);
    expect((await ops(other, "PATCH", `/posts/${thread}`, { body: "x" })).statusCode).toBe(404);
    expect((await ops(other, "DELETE", `/posts/${thread}`)).statusCode).toBe(404);
    expect((await ops(other, "DELETE", `/posts/${id}`)).statusCode).toBe(200);
    expect((await api(asker.id, "GET", `/forum-threads/${id}`)).statusCode).toBe(404);
  });

  it("marked answers are looked through each year", async () => {
    const thread = await ask();
    const reply = await answer(thread);
    await api(asker.id, "PUT", `/forum-threads/${thread}/helped`, { postId: reply });
    const waiting = async () =>
      (await ops(moderator, "GET", "/answers"))
        .json<OpsForumAnswerPage>()
        .items.map((x) => x.threadId);
    expect(await waiting()).not.toContain(thread);
    const old = () =>
      admin(
        `UPDATE forum_threads SET helped_at = now() - interval '13 months',
           looked_at = CASE WHEN looked_at IS NULL THEN NULL ELSE now() - interval '13 months' END WHERE id = $1`,
        [thread],
      );
    await old();
    expect(await waiting()).toContain(thread);
    await ops(moderator, "POST", `/answers/${thread}`, { outcome: "right" });
    expect(await waiting()).not.toContain(thread);
    await old();
    await ops(moderator, "POST", `/answers/${thread}`, { outcome: "outdated" });
    expect((await read(thread)).helped).toBe(false);
  });

  it("one hides somebody's posts for oneself, and shows them again", async () => {
    const thread = await ask();
    const reply = await answer(thread);
    const theirs = await ask(helper, clubB);
    expect((await api(asker.id, "PUT", `/forum-posts/${reply}/hidden-author`)).statusCode).toBe(
      200,
    );
    expect((await api(asker.id, "PUT", `/forum-posts/${thread}/hidden-author`)).statusCode).toBe(
      409,
    );
    expect((await read(thread, asker)).posts[0]).toMatchObject({
      state: "muted",
      body: null,
      author: null,
    });
    expect((await listed(asker)).items.some((x) => x.id === theirs)).toBe(false);
    expect((await read(thread, helper)).posts[0]!.state).toBe("shown");
    const list = await api(asker.id, "GET", "/me/forum-hidden-authors");
    const [hidden] = list.json<ForumHiddenAuthorPage>().items;
    expect(hidden!.author).toEqual({ name: "Bo Hjälpare", club: "Bävern IF" });
    expect(list.body).not.toContain(helper.id);
    expect(
      (await api(helper.id, "DELETE", `/me/forum-hidden-authors/${hidden!.id}`)).statusCode,
    ).toBe(404);
    expect(
      (await api(asker.id, "DELETE", `/me/forum-hidden-authors/${hidden!.id}`)).statusCode,
    ).toBe(200);
    expect((await read(thread, asker)).posts[0]!.state).toBe("shown");
  });
});

describe("one's own, and what is left", () => {
  it("one's own page is one's own", async () => {
    const thread = await ask();
    await answer(thread, asker, clubA);
    const { items } = (await api(asker.id, "GET", "/me/forum-posts")).json<OwnForumPostPage>();
    // An answer has the question's title.
    expect(items.slice(0, 2).map((p) => [p.threadId, p.opening, p.title])).toEqual([
      [thread, false, items[1]!.title],
      [thread, true, expect.any(String)],
    ]);
    const theirs = (await api(helper.id, "GET", "/me/forum-posts")).body;
    expect(theirs).not.toContain(thread);
  });

  it("one writes from the clubs that try it, while only some do", async () => {
    const both = await member(clubA);
    await s.memberships.addMember(clubC.ctx, both.id);
    const [forum] = (await api(both.id, "GET", "/me/forums")).json<{ items: Forum[] }>().items;
    expect(forum!.clubs.map((c) => c.id)).toEqual([clubA.id]);
    const thread = await ask();
    for (const res of [await askRaw(both, clubC), await answerRaw(thread, both, clubC)]) {
      expect(code(res)).toBe("forum_club_unknown");
    }
  });

  it("whoever leaves every club still finds and deletes what they wrote", async () => {
    const writer = await member(clubB);
    const thread = await ask(writer, clubB);
    await admin(
      "UPDATE club_memberships SET valid_to = now(), status = 'left' WHERE person_id = $1",
      [writer.id],
    );
    expect((await api(writer.id, "GET", `/forum-threads/${thread}`)).statusCode).toBe(404);
    const own = await api(writer.id, "GET", "/me/forum-posts");
    expect(own.json<OwnForumPostPage>().items.map((p) => p.id)).toEqual([thread]);
    expect((await api(writer.id, "DELETE", `/forum-posts/${thread}`)).statusCode).toBe(200);
    expect((await api(writer.id, "GET", "/me/forum-posts")).statusCode).toBe(404);
  });

  it("erasing somebody takes every post, picture, vote and name, also answers that helped", async () => {
    const writer = await member(clubB, { givenName: "Rut", familyName: "Raderad" });
    const thread = await ask();
    const reply = await answer(thread, writer, clubB);
    await api(asker.id, "PUT", `/forum-threads/${thread}/helped`, { postId: reply });
    const alone = await ask(writer, clubB);
    const wish = await ask(asker, clubA, { kind: "wish" });
    await api(writer.id, "PUT", `/forum-threads/${wish}/vote`);
    await api(writer.id, "POST", `/forum-posts/${thread}/reports`, { ground: "other", body: TEXT });
    await api(asker.id, "PUT", `/forum-posts/${reply}/hidden-author`);
    await ops(moderator, "POST", `/posts/${alone}/hide`, HIDE);
    await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [writer.id]);
    expect(await read(thread, helper)).toMatchObject({
      helped: false,
      replies: 0,
      posts: [{ state: "deleted" }],
    });
    expect(await count("forum_threads", "id", alone)).toBe(0);
    expect((await read(wish)).votes).toBe(0);
    for (const [table, column] of [
      ["forum_posts", "author_person_id"],
      ["forum_votes", "person_id"],
      ["forum_rule_acceptances", "person_id"],
      ["forum_muted_authors", "muted_person_id"],
      ["forum_reports", "reporter_person_id"],
      ["forum_decisions", "person_id"],
    ] as const) {
      expect(await count(table, column, writer.id), table).toBe(0);
    }
    const { rows } = await admin(
      "SELECT 1 FROM history.record_changes WHERE table_name LIKE 'public.forum%' AND record_id = ANY ($1)",
      [[reply, alone]],
    );
    expect(rows).toEqual([]);
  });

  it("merging two people leaves one vote and one of each; undoing gives back", async () => {
    const kept = await member(clubA, { givenName: "Kim", familyName: "Dubbel" });
    const twin = await member(clubA, { givenName: "Kim", familyName: "Dubbel" });
    const wish = await ask(asker, clubA, { kind: "wish" });
    for (const p of [kept, twin]) await api(p.id, "PUT", `/forum-threads/${wish}/vote`);
    const thread = await ask(twin, clubA);
    await ask(kept, clubA);
    await admin("DELETE FROM accounts WHERE person_id = $1", [twin.id]);
    const merge = await s.merge.merge(clubA.ctx, kept.id, twin.id);
    expect((await read(wish)).votes).toBe(1);
    expect(await count("forum_posts", "author_person_id", kept.id)).toBe(2);
    expect(await count("forum_rule_acceptances", "person_id", kept.id)).toBe(1);
    await s.merge.undo(clubA.ctx, merge.id);
    expect(await count("forum_posts", "author_person_id", kept.id)).toBe(1);
    const { rows } = await admin("SELECT author_person_id AS by FROM forum_posts WHERE id = $1", [
      thread,
    ]);
    expect(rows[0]!.by).toBe(twin.id);
  });

  it("no log, history, event or notice has a text or who voted, reported or hid somebody", async () => {
    const { rows } = await admin<{ n: string; row: string }>(`
      SELECT 'history' AS n, h::text AS row FROM history.record_changes h WHERE table_name LIKE 'public.forum%'
      UNION ALL SELECT 'audit', a::text FROM audit.events a WHERE action LIKE 'forum.%'
      UNION ALL SELECT 'outbox', o::text FROM outbox.events o WHERE type LIKE 'forum.%'
      UNION ALL SELECT 'operators', x::text FROM ops.operator_actions x WHERE action LIKE 'forum.%'`);
    expect(new Set(rows.map((r) => r.n)).size).toBe(4);
    const text = rows.map((r) => r.row).join("\n");
    for (const secret of [
      TEXT,
      HIDE.reason,
      "Hur byter",
      "Jag menade",
      "Du har rätt",
      "Knappen",
      "Ser fel ut",
    ]) {
      expect(text).not.toContain(secret);
    }
    const history = rows
      .filter((r) => r.n === "history")
      .map((r) => r.row)
      .join("\n");
    expect(history).not.toMatch(/forum_(votes|reports|muted_authors)/);
    const { rows: events } = await admin<{ keys: string[] }>(
      "SELECT DISTINCT ARRAY(SELECT jsonb_object_keys(payload)) AS keys FROM outbox.events WHERE type LIKE 'forum.%'",
    );
    for (const { keys } of events) {
      expect(["postId", "reportId", "decisionId", "pictureId"]).toContain(keys.join());
    }
  });

  it("a club's own transaction reaches nothing of the forum", async () => {
    const manager = clubC.manager.id;
    await t.db.withTenant(actor(manager, clubC.id), async (tx) => {
      const { rows } = await tx.execute(sql`SELECT id FROM public.forum_posts`);
      expect(rows).toEqual([]);
    });
  });
});
