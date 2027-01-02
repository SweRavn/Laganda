// SPDX-License-Identifier: AGPL-3.0-only
// What is new in the product (P3.49, ADR 0112), with the news as they are
// written: only what concerns the reader and what the installation has on,
// nothing from before the account, seen once on every device, and always the
// logged-in person's own account.
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { news } from "@laganda/help/news";
import type { MeResponse, NewsList } from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  buildClub,
  buildFamily,
  buildPerson,
  type BuiltClub,
  type BuiltFamily,
  type BuiltPerson,
} from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

type Audience = ReturnType<typeof news>["en"][number]["audience"][number];

let t: TestDatabase;
let app: TestApp;
/** Without the chat and "Min träning". */
let less: TestApp;
let club: BuiltClub;
let member: BuiltPerson;
let coach: BuiltPerson;
let operator: BuiltPerson;
let family: BuiltFamily;

const OFF = ["chat", "my_training"];
/** The news as the files say: the numbers of the ten newest for these readers. */
const written = (audiences: Audience[], off: string[] = []) =>
  news()
    .en.filter(
      (n) =>
        n.audience.some((a) => audiences.includes(a)) &&
        (n.feature === null || !off.includes(n.feature)),
    )
    .slice(0, 10)
    .map((n) => n.number);
const latest = () => news().en[0]!.number;

interface Options {
  on?: TestApp;
  body?: unknown;
  /** The child the caller acts for. */
  for?: string;
  language?: string;
}
async function call<T>(
  method: "GET" | "POST",
  url: string,
  person: { id: string } | null,
  options: Options = {},
) {
  const res = await (options.on ?? app).app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: {
        ...(person ? { authorization: `Bearer ${await devToken(person.id)}` } : {}),
        ...(options.for ? { "x-on-behalf-of": options.for } : {}),
        ...(options.language ? { "accept-language": options.language } : {}),
      },
      ...(options.body === undefined ? {} : { payload: options.body as object }),
    });
  return { status: res.statusCode, json: () => res.json<T>() };
}
const list = async (person: { id: string }, options: Options = {}) =>
  (await call<NewsList>("GET", "/news", person, options)).json();
const unseen = async (person: { id: string }, options: Options = {}) =>
  (await call<MeResponse>("GET", "/me", person, options)).json().unseenNews;
const see = (person: { id: string }, upTo: unknown, options: Options = {}) =>
  call("POST", "/me/news/seen", person, { ...options, body: { upTo } });
const numbers = (answer: NewsList) => answer.items.map((item) => item.number);
const fresh = (answer: NewsList) => answer.items.filter((i) => i.new).map((i) => i.number);

const account = async (person: { id: string }) =>
  (
    await t.query<{ news_seen: number; updated_at: Date }>(
      "admin",
      "SELECT news_seen, updated_at FROM public.accounts WHERE person_id = $1",
      [person.id],
    )
  ).rows[0]!;
/** The account was made then, and has seen nothing. */
const madeAt = (person: { id: string }, at: string) =>
  t.query(
    "admin",
    "UPDATE public.accounts SET created_at = $2, news_seen = 0 WHERE person_id = $1",
    [person.id, at],
  );

beforeAll(async () => {
  t = await createTestDatabase();
  const s = createCoreServices(t.db);
  club = await buildClub(s);
  member = await buildPerson(s);
  await s.memberships.addMember(club.ctx, member.id);
  coach = await buildPerson(s);
  await s.memberships.addMember(club.ctx, coach.id);
  const team = await s.groups.createGroup(club.ctx, { name: "F2016", kind: "team" });
  await s.memberships.addToGroup(club.ctx, team.id, coach.id, "head_coach");
  operator = await buildPerson(s);
  await addOperator(t, operator.id, { label: "Drift", capabilities: ["maintenance"] });
  family = await buildFamily(s, { club });
  // Accounts from before the first news: everything written is new to them.
  await t.query(
    "admin",
    "UPDATE public.accounts SET created_at = '2026-01-01T00:00:00Z', news_seen = 0",
  );
  const env = {
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
  };
  app = await createTestApp(env);
  less = await createTestApp({ ...env, FEATURE_CHAT: "false", FEATURE_MY_TRAINING: "false" });
});
afterAll(async () => {
  await app?.close();
  await less?.close();
  await t?.drop();
});

describe("GET /news", () => {
  it("needs a login", async () => {
    expect((await call("GET", "/news", null)).status).toBe(401);
    expect((await call("POST", "/me/news/seen", null, { body: { upTo: 1 } })).status).toBe(401);
  });

  it("gives each reader what concerns them, the newest first", async () => {
    expect(numbers(await list(member))).toEqual(written(["everyone"]));
    expect(numbers(await list(coach))).toEqual(written(["everyone", "leaders"]));
    expect(numbers(await list(operator))).toEqual(written(["everyone", "operators"]));
    // Whoever runs the club also leads its groups.
    expect(numbers(await list(club.manager))).toEqual(
      written(["everyone", "leaders", "administrators"]),
    );
    // The news as they are written do differ between these readers.
    expect(written(["everyone"])).not.toEqual(written(["everyone", "leaders"]));
    expect(written(["everyone"])).not.toEqual(written(["everyone", "operators"]));
  });

  it("gives the texts in the language asked for, else the account's, with the product's name", async () => {
    const swedish = await list(member, { language: "sv" });
    const norwegian = await list(member, { language: "nb, en;q=0.5" });
    expect(swedish.locale).toBe("sv");
    expect(norwegian.locale).toBe("nb");
    const first = news().sv.find((n) => n.number === swedish.items[0]!.number)!;
    expect(swedish.items[0]).toMatchObject({
      title: first.title,
      date: first.date,
      help: first.help,
    });
    expect(norwegian.items[0]!.title).not.toBe(swedish.items[0]!.title);
    expect(JSON.stringify(swedish)).not.toContain("{product}");
    await t.query("admin", "UPDATE public.accounts SET locale = 'sv' WHERE person_id = $1", [
      member.id,
    ]);
    expect((await list(member)).locale).toBe("sv");
    expect((await list(member, { language: "nb" })).locale).toBe("nb");
    await t.query("admin", "UPDATE public.accounts SET locale = NULL WHERE person_id = $1", [
      member.id,
    ]);
    expect((await list(member)).locale).toBe("en");
  });

  it("neither shows nor counts a news of a function that is off", async () => {
    const expected = written(["everyone"], OFF);
    expect(expected).not.toEqual(written(["everyone"]));
    await madeAt(member, "2026-01-01T00:00:00Z");
    expect(numbers(await list(member, { on: less }))).toEqual(expected);
    expect(await unseen(member, { on: less })).toBe(expected.length);
    expect(await unseen(member)).toBe(written(["everyone"]).length);
  });

  it("does not mark as new what came before the account", async () => {
    const all = news().en.filter((n) => n.audience.includes("everyone"));
    const day = all[1]!.date;
    // Made late that day: what came then or earlier was already there.
    await madeAt(member, `${day}T22:00:00Z`);
    const expected = written(["everyone"]).filter(
      (number) => all.find((n) => n.number === number)!.date > day,
    );
    const answer = await list(member);
    expect(fresh(answer)).toEqual(expected);
    expect(numbers(answer)).toEqual(written(["everyone"]));
    expect(await unseen(member)).toBe(expected.length);
    await madeAt(member, "2026-01-01T00:00:00Z");
  });

  it("marks nothing as new for a person without an account", async () => {
    const s = createCoreServices(t.db);
    const without = await buildPerson(s, { email: null });
    const answer = await list(without);
    expect(numbers(answer)).toEqual(written(["everyone"]));
    expect(fresh(answer)).toEqual([]);
    expect(await unseen(without)).toBe(0);
    expect((await see(without, 1)).status).toBe(204);
  });
});

describe("POST /me/news/seen", () => {
  it("is seen once, everywhere, and is never lowered", async () => {
    await madeAt(coach, "2026-01-01T00:00:00Z");
    const before = await list(coach);
    expect(fresh(before)).toEqual(numbers(before));
    expect(await unseen(coach)).toBe(before.items.length);

    // The second newest: the newest is still new.
    expect((await see(coach, before.items[1]!.number)).status).toBe(204);
    expect(fresh(await list(coach))).toEqual([before.items[0]!.number]);
    expect(await unseen(coach)).toBe(1);

    expect((await see(coach, before.items[0]!.number)).status).toBe(204);
    expect(fresh(await list(coach))).toEqual([]);
    expect(await unseen(coach)).toBe(0);
    // Another process (another device) reads the same account.
    expect(await unseen(coach, { on: less })).toBe(0);

    // The same again, and a lower number: nothing is written.
    const stored = await account(coach);
    expect(stored.news_seen).toBe(before.items[0]!.number);
    expect((await see(coach, before.items[0]!.number)).status).toBe(204);
    expect((await see(coach, 1)).status).toBe(204);
    expect(await account(coach)).toEqual(stored);
    expect(await unseen(coach)).toBe(0);
  });

  it("never stores a number of a news that does not exist yet", async () => {
    await madeAt(operator, "2026-01-01T00:00:00Z");
    expect((await see(operator, 999_999)).status).toBe(204);
    expect((await account(operator)).news_seen).toBe(latest());
  });

  it("refuses what is not a number of a news", async () => {
    for (const upTo of [0, -1, 1.5, "3", null, 1_000_001]) {
      expect((await see(member, upTo)).status).toBe(400);
    }
    expect((await call("POST", "/me/news/seen", member, { body: {} })).status).toBe(400);
  });

  it("is the guardian's own account, also when they act for a child", async () => {
    const { guardian, child } = family;
    await madeAt(guardian, "2026-01-01T00:00:00Z");
    const as = { for: child.id };
    // For the child's sake only what is for everyone, marked by the guardian's account.
    const before = await list(guardian, as);
    expect(numbers(before)).toEqual(written(["everyone"]));
    expect(fresh(before)).toEqual(numbers(before));
    expect(await unseen(guardian, as)).toBe(before.items.length);

    expect((await see(guardian, before.items[0]!.number, as)).status).toBe(204);
    expect((await account(guardian)).news_seen).toBe(before.items[0]!.number);
    expect(fresh(await list(guardian, as))).toEqual([]);
    expect(fresh(await list(guardian))).toEqual([]);
    expect(await unseen(guardian)).toBe(0);
    // The other guardian of the same child has an account of their own.
    expect(await unseen(family.coGuardian, as)).toBe(before.items.length);
  });
});
