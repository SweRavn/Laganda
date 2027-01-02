// SPDX-License-Identifier: AGPL-3.0-only
// Friends in "Min träning" (P3.25 part E, ADR 0082; docs/dpia-my-training.md,
// section 14) through the HTTP API. Who may be friends is asked at every
// request: the ages, the team, the protected identity and the consents. A
// friend gets what the document lists and no sign of the rest; everybody else
// gets nothing. The rule in the API and the one in the database are asked the
// same questions and answer alike.

import { sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { createKeyring, generateKeyBase64, parseMasterKeys } from "@laganda/server-kit/crypto";
import {
  FRIEND_CHOICES,
  FRIEND_SHARE_SCOPES,
  type FriendCommentReportPage,
  friendshipKind,
  type FriendWorkoutPage,
  type FriendWorkoutView,
  type MyFriendCommentPage,
  ON_BEHALF_OF_HEADER,
  type OpsFriendCommentReportPage,
  shownToFriends,
  TRAINING_CONSENT_TEXT_VERSION,
  TRAINING_FRIENDS_TEXT_VERSION,
  type TrainingFriendCandidatePage,
  type TrainingFriendCode,
  type TrainingFriends,
  uuidv7,
  type Workout,
  type WorkoutFriends,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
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

async function api(
  personId: string,
  method: Method,
  url: string,
  body?: unknown,
  options: { onBehalfOf?: string; on?: TestApp } = {},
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
      },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
async function ok<T = null>(
  personId: string,
  method: Method,
  url: string,
  body?: unknown,
): Promise<T> {
  const res = await api(personId, method, url, body);
  expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeLessThan(300);
  return res.body ? res.json<T>() : (null as T);
}
/** The answer to something refused, but for what differs between any two requests. */
async function refusal(personId: string, method: Method, url: string, body?: unknown) {
  const res = await api(personId, method, url, body);
  expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeGreaterThanOrEqual(400);
  const { instance: _, requestId: __, ...rest } = res.json<Record<string, unknown>>();
  return rest;
}
const refused = async (personId: string, method: Method, url: string, body?: unknown) =>
  (await refusal(personId, method, url, body)).detail;
const admin = <R extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
) => t.query<R>("admin", text, values);

const HOUR = 3_600_000;
const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
const NOTE = "Ont i knät på slutet";
const OWN = "Rehab efter operationen";
const TITLE = "Mitt hemliga pass";

/** A birth date that makes the person this old today, `days` later (or, negative, earlier). */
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

const gym = (more: Record<string, unknown> = {}) => ({
  clientId: uuidv7(),
  form: "gym",
  startedAt: at(0),
  timeZone: "Europe/Stockholm",
  durationS: 3600,
  title: TITLE,
  note: NOTE,
  feeling: "hard",
  pulse: 151,
  exercises: [
    { name: "Knäböj", sets: [{ reps: 5, weightG: 55_000, seconds: null }] },
    { name: OWN, sets: [{ reps: 12, weightG: null, seconds: null }] },
  ],
  ...more,
});
const add = (by: string, more: Record<string, unknown> = {}) =>
  ok<Workout>(by, "POST", "/me/workouts", gym(more));

const consent = (by: string) =>
  ok(by, "PUT", "/me/training/consent", { textVersion: TRAINING_CONSENT_TEXT_VERSION });
const sharing = (by: string, scope: string) =>
  ok(by, "PUT", "/me/training/friends/sharing", {
    scope,
    textVersion: TRAINING_FRIENDS_TEXT_VERSION,
    timeZone: "Europe/Stockholm",
  });
/** Agrees to "Min träning" and to friends, and shares this much with them. */
const agree = async (by: string, scope = "all") => {
  await consent(by);
  await sharing(by, scope);
};
const friendsOf = (by: string, childId?: string) =>
  ok<TrainingFriends>(by, "GET", `/me/training/friends${childId ? `?personId=${childId}` : ""}`);
const ask = (by: string, personId: string) =>
  ok<{ status: string }>(by, "POST", "/me/training/friends/questions", { personId });
const answer = async (by: string, accept: boolean) => {
  const { received } = await friendsOf(by);
  await ok(by, "POST", `/me/training/friends/questions/${received[0]!.id}/answer`, { accept });
};
const befriend = async (one: string, other: string) => {
  await ask(one, other);
  await answer(other, true);
};
const codeOf = async (by: string) =>
  (await ok<TrainingFriendCode>(by, "POST", "/me/training/friends/code")).code;
const useCode = (by: string, code: string) =>
  api(by, "POST", "/me/training/friends/code/use", { code });
const befriendByCode = async (one: string, other: string) => {
  expect((await useCode(other, await codeOf(one))).statusCode).toBeLessThan(300);
};
const feed = async (by: string, query = "") =>
  (await ok<FriendWorkoutPage>(by, "GET", `/me/training/friends/feed${query}`)).items;
const viewOf = (by: string, ref: string, childId?: string) =>
  ok<FriendWorkoutView>(
    by,
    "GET",
    `/friend-workouts/${ref}${childId ? `?personId=${childId}` : ""}`,
  );
const commentOn = (by: string, ref: string, text: string) =>
  ok<{ id: string }>(by, "POST", `/friend-workouts/${ref}/comments`, { text });
const events = async (personId: string) =>
  (
    await admin<{ type: string; payload: Record<string, unknown> }>(
      `SELECT o.type, o.payload FROM outbox.events o WHERE o.type LIKE 'training_friend.%'
         AND EXISTS (SELECT 1 FROM training_friendships f WHERE f.id::text = o.payload->>'friendshipId'
           AND $1::uuid IN (f.asked_by_person_id, f.asked_person_id)) ORDER BY o.id`,
      [personId],
    )
  ).rows;
const between = async (one: string, other: string) =>
  (
    await admin(
      `SELECT 1 FROM training_friendships WHERE $1::uuid IN (asked_by_person_id, asked_person_id)
         AND $2::uuid IN (asked_by_person_id, asked_person_id)`,
      [one, other],
    )
  ).rows.length;

interface World {
  club: BuiltClub;
  groupId: string;
  otherGroupId: string;
  coach: BuiltPerson;
  adult: BuiltPerson;
  mate: BuiltPerson;
  third: BuiltPerson;
  parent: BuiltPerson;
  otherParent: BuiltPerson;
  /** `parent`'s, 15 and 11; `otherParent`'s, 14. */
  teen: { id: string };
  child: { id: string };
  pal: { id: string };
}

/** A club with two teams; in the first the coach, three adults and three children. */
async function world(): Promise<World> {
  const club = await buildClub(s);
  const group = await s.groups.createGroup(club.ctx, { name: "Blandat", kind: "team" });
  const other = await s.groups.createGroup(club.ctx, { name: "Andra", kind: "team" });
  const p = {
    coach: await buildPerson(s),
    adult: await buildPerson(s),
    mate: await buildPerson(s),
    third: await buildPerson(s),
    parent: await buildPerson(s),
    otherParent: await buildPerson(s),
  };
  for (const { id } of [p.coach, p.adult, p.mate, p.third]) {
    await s.memberships.addMember(club.ctx, id);
    await setAge(id, 30);
    await s.memberships.addToGroup(
      club.ctx,
      group.id,
      id,
      id === p.coach.id ? "head_coach" : "member",
    );
  }
  const addChild = async (parent: BuiltPerson, givenName: string, years: number) => {
    const { child } = await s.guardianships.addChild(actor(parent.id), {
      givenName,
      familyName: parent.familyName,
      birthDate: bornYearsAgo(years, -40),
    });
    await s.memberships.addMember(club.ctx, child.id);
    await s.memberships.addToGroup(club.ctx, group.id, child.id, "member");
    return child;
  };
  const teen = await addChild(p.parent, "Oskar", 15);
  const child = await addChild(p.parent, "Alva", 11);
  const pal = await addChild(p.otherParent, "Nora", 14);
  await buildBackgroundCheck(s, club, p.coach.id);
  return { ...p, club, groupId: group.id, otherGroupId: other.id, teen, child, pal };
}
const leave = (personId: string, groupId: string) =>
  admin("UPDATE group_memberships SET valid_to = now() WHERE person_id = $1 AND group_id = $2", [
    personId,
    groupId,
  ]);

/** Two of 14 and 15 in the same team, friends, the first with a workout shown. */
async function twoYoung() {
  const x = await world();
  await agree(x.teen.id);
  await agree(x.pal.id);
  await befriend(x.teen.id, x.pal.id);
  const own = await add(x.teen.id);
  const [shown] = await feed(x.pal.id);
  return { ...x, own, ref: shown!.id };
}
async function twoAdults() {
  const x = await world();
  await agree(x.adult.id);
  await agree(x.mate.id);
  await befriend(x.adult.id, x.mate.id);
  const own = await add(x.adult.id);
  const [shown] = await feed(x.mate.id);
  return { ...x, own, ref: shown!.id };
}

describe("agreeing", () => {
  it("comes first, with its own text, and being friends shows nothing by itself", async () => {
    const x = await world();
    const me = x.adult.id;
    const put = (body: unknown) => refused(me, "PUT", "/me/training/friends/sharing", body);
    expect(await put({ scope: "none", textVersion: TRAINING_FRIENDS_TEXT_VERSION })).toBe(
      "training_consent_required",
    );
    await consent(me);
    expect(await friendsOf(me)).toMatchObject({ allowed: "yes", canChange: true, sharing: null });
    expect(await put({ scope: "none" })).toBe("training_friends_text");
    expect(await put({ scope: "all", textVersion: 99 })).toBe("training_friends_text");
    for (const [method, url, body] of [
      ["POST", "/me/training/friends/questions", { personId: x.mate.id }],
      ["POST", "/me/training/friends/code"],
      ["POST", "/me/training/friends/code/use", { code: "x" }],
      ["GET", `/groups/${x.groupId}/training-friends/candidates`],
    ] as const) {
      expect(await refused(me, method, url, body), url).toBe("training_friends_consent");
    }
    await add(me);
    await sharing(me, "none");
    // Somebody with an older text who shows nothing: only a yes to the new one counts as one.
    const agreed = async () => (await friendsOf(me)).sharing;
    await admin("UPDATE training_friend_shares SET text_version = 1 WHERE person_id = $1", [me]);
    await ok(me, "PUT", "/me/training/friends/sharing", { scope: "none" });
    expect(await agreed()).toMatchObject({ scope: "none", textVersion: 1 });
    await sharing(me, "none");
    expect(await agreed()).toMatchObject({
      scope: "none",
      textVersion: TRAINING_FRIENDS_TEXT_VERSION,
    });
    await agree(x.mate.id, "none");
    await befriend(me, x.mate.id);
    expect(await feed(x.mate.id)).toEqual([]);
    await sharing(me, "all");
    expect(await feed(x.mate.id)).toHaveLength(1);
    const { rows } = await admin<{ action: string }>(
      `SELECT action FROM audit.events WHERE actor_person_id = $1
         AND action LIKE 'training_friends.%' ORDER BY id`,
      [me],
    );
    expect(rows.map((r) => r.action)).toEqual([
      "training_friends.agreed",
      "training_friends.changed",
      // The new text, and then what is shown.
      "training_friends.agreed",
      "training_friends.changed",
    ]);
  });

  it("is from 13, needs a birth date, and is nobody else's to do", async () => {
    const x = await world();
    const body = { scope: "all", textVersion: TRAINING_FRIENDS_TEXT_VERSION };
    // A guardian decides about "Min träning" below 13, and there are no friends.
    await ok(x.parent.id, "PUT", "/me/training/consent", {
      textVersion: TRAINING_CONSENT_TEXT_VERSION,
      personId: x.child.id,
    });
    expect((await friendsOf(x.parent.id, x.child.id)).allowed).toBe("too_young");
    expect(await refused(x.child.id, "PUT", "/me/training/friends/sharing", body)).toBe(
      "training_friends_age",
    );
    await consent(x.adult.id);
    await admin("UPDATE people SET birth_date = NULL WHERE id = $1", [x.adult.id]);
    expect((await friendsOf(x.adult.id)).allowed).toBe("no_birth_date");
    expect(await refused(x.adult.id, "PUT", "/me/training/friends/sharing", body)).toBe(
      "training_birth_date",
    );
    // A guardian who acts for a teenager changes nothing.
    await agree(x.teen.id);
    for (const [method, url, payload] of [
      ["PUT", "/me/training/friends/sharing", body],
      ["DELETE", "/me/training/friends/sharing"],
      ["POST", "/me/training/friends/questions", { personId: x.pal.id }],
      ["POST", "/me/training/friends/code"],
      ["DELETE", `/me/training/friends/${x.pal.id}`],
    ] as const) {
      const res = await api(x.parent.id, method, url, payload, { onBehalfOf: x.teen.id });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
    }
  });
});

describe("asking", () => {
  it("is answered with yes or no; a no is not told, and closes for 90 days", async () => {
    const x = await world();
    for (const id of [x.adult.id, x.mate.id, x.third.id]) await agree(id);
    expect(await ask(x.adult.id, x.mate.id)).toEqual({ status: "asked" });
    // Again: the same question.
    expect(await ask(x.adult.id, x.mate.id)).toEqual({ status: "asked" });
    expect((await friendsOf(x.mate.id)).received).toMatchObject([
      { person: { personId: x.adult.id } },
    ]);
    const before = await friendsOf(x.adult.id);
    expect(before.sent).toHaveLength(1);
    await answer(x.mate.id, false);
    // Nothing has changed for whoever asked, also when they ask again.
    expect(await friendsOf(x.adult.id)).toEqual(before);
    expect(await ask(x.adult.id, x.mate.id)).toEqual({ status: "asked" });
    expect((await friendsOf(x.mate.id)).received).toEqual([]);
    expect((await events(x.mate.id)).map((e) => e.type)).toEqual(["training_friend.asked"]);
    // When the question is too old it is refused as all others are, for 90 days.
    await admin("UPDATE training_friendships SET asked_at = asked_at - interval '14 days'");
    expect((await friendsOf(x.adult.id)).sent).toEqual([]);
    const url = "/me/training/friends/questions";
    expect(await refused(x.adult.id, "POST", url, { personId: x.mate.id })).toBe(
      "training_friend_cannot_ask",
    );
    // Whoever said no may ask, and a code always works.
    await admin(
      "UPDATE training_friend_refusals SET until = now() - interval '1 second' WHERE asker_person_id = $1",
      [x.adult.id],
    );
    expect(await ask(x.adult.id, x.mate.id)).toEqual({ status: "asked" });
    // Both have asked: that is a yes.
    expect(await ask(x.mate.id, x.adult.id)).toEqual({ status: "friends" });
    expect((await friendsOf(x.adult.id)).friends.map((f) => f.personId)).toEqual([x.mate.id]);
  });

  it("refuses with one and the same answer, whatever the reason", async () => {
    const x = await world();
    const me = x.adult.id;
    await agree(me);
    const url = "/me/training/friends/questions";
    const answers: unknown[] = [];
    const asked = async (personId: string) =>
      answers.push(await refusal(me, "POST", url, { personId }));
    await asked(x.mate.id); // has not agreed
    await agree(x.mate.id);
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [x.mate.id]);
    await asked(x.mate.id);
    await admin("UPDATE people SET protected_identity = false WHERE id = $1", [x.mate.id]);
    await admin("UPDATE club_profiles SET protected_identity_club = true WHERE person_id = $1", [
      x.mate.id,
    ]);
    await asked(x.mate.id);
    await admin("UPDATE club_profiles SET protected_identity_club = false WHERE person_id = $1", [
      x.mate.id,
    ]);
    await admin("UPDATE people SET birth_date = NULL WHERE id = $1", [x.mate.id]);
    await asked(x.mate.id);
    await setAge(x.mate.id, 17);
    await asked(x.mate.id);
    await setAge(x.mate.id, 30);
    await leave(x.mate.id, x.groupId);
    await asked(x.mate.id); // no team in common
    await agree(x.teen.id);
    await asked(x.teen.id); // under 18
    await asked(uuidv7()); // nobody
    await asked(me);
    expect(answers[0]).toMatchObject({ detail: "training_friend_cannot_ask" });
    for (const a of answers) expect(a).toEqual(answers[0]);
  });

  it("is at most ten a day, also when they are taken back", async () => {
    const x = await world();
    const me = x.adult.id;
    await agree(me);
    const others: string[] = [];
    for (let i = 0; i < 11; i++) {
      const p = await buildPerson(s);
      await setAge(p.id, 30);
      await s.memberships.addMember(x.club.ctx, p.id);
      await s.memberships.addToGroup(x.club.ctx, x.groupId, p.id, "member");
      await agree(p.id, "none");
      others.push(p.id);
    }
    for (const id of others.slice(0, 10)) await ask(me, id);
    const url = "/me/training/friends/questions";
    expect(await refused(me, "POST", url, { personId: others[10] })).toBe(
      "training_friend_questions_limit",
    );
    await ok(me, "DELETE", `/me/training/friends/${others[0]}`);
    await ok(me, "DELETE", `/me/training/friends/${others[1]}`);
    expect(await refused(me, "POST", url, { personId: others[10] })).toBe(
      "training_friend_questions_limit",
    );
    // Taking the consent back does not start the day anew either.
    await ok(me, "DELETE", "/me/training/friends/sharing");
    await sharing(me, "none");
    expect(await refused(me, "POST", url, { personId: others[10] })).toBe(
      "training_friend_questions_limit",
    );
    await admin(
      "UPDATE training_friend_refusals SET asked_at = asked_at - interval '1 day' WHERE asker_person_id = $1",
      [me],
    );
    expect(await ask(me, others[10]!)).toEqual({ status: "asked" });
  });

  it("starts from a list of those in the team whom one may ask, without a protected identity", async () => {
    const x = await world();
    const url = `/groups/${x.groupId}/training-friends/candidates`;
    const list = async (by: string) =>
      (await ok<TrainingFriendCandidatePage>(by, "GET", url)).items
        .map((c) => [c.person.id, c.state])
        .sort();
    await agree(x.adult.id);
    const all = [x.coach.id, x.mate.id, x.third.id];
    // The coach leads the team and does not take part in it.
    const adults = all.filter((id) => id !== x.coach.id);
    expect(await list(x.adult.id)).toEqual(adults.map((id) => [id, "none"]).sort());
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [x.third.id]);
    expect(await list(x.adult.id)).toEqual([[x.mate.id, "none"]]);
    await agree(x.mate.id);
    await ask(x.adult.id, x.mate.id);
    expect(await list(x.adult.id)).toEqual([[x.mate.id, "asked"]]);
    expect(await list(x.mate.id)).toEqual([[x.adult.id, "asks"]]);
    await answer(x.mate.id, true);
    expect(await list(x.mate.id)).toEqual([[x.adult.id, "friends"]]);
    // Somebody under 18 sees those under 18 from 13, and no adult.
    await agree(x.teen.id);
    expect(await list(x.teen.id)).toEqual([[x.pal.id, "none"]]);
    // Whoever has a protected identity asks nobody.
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [x.teen.id]);
    expect(await list(x.teen.id)).toEqual([]);
    for (const id of [x.club.manager.id, x.parent.id, x.otherParent.id]) {
      expect((await api(id, "GET", url)).statusCode).toBe(403);
    }
  });
});

describe("codes", () => {
  it("work once and for 24 hours, a new one ends the old, and all that fail read the same", async () => {
    const x = await world();
    for (const id of [x.adult.id, x.mate.id, x.third.id]) await agree(id);
    // They share no team: a code needs none between adults.
    await leave(x.mate.id, x.groupId);
    const answers: unknown[] = [];
    const fails = async (by: string, code: string) => {
      const res = await useCode(by, code);
      const { instance: _, requestId: __, ...rest } = res.json<Record<string, unknown>>();
      answers.push(rest);
    };
    const old = await codeOf(x.adult.id);
    const code = await codeOf(x.adult.id);
    await fails(x.mate.id, old);
    await fails(x.adult.id, code); // one's own
    await fails(x.mate.id, "nothing");
    await agree(x.teen.id);
    await fails(x.teen.id, code); // under 18, and the code is still there
    expect((await friendsOf(x.adult.id)).codeUntil).not.toBeNull();
    const res = await useCode(x.mate.id, code);
    expect(res.json()).toMatchObject({ personId: x.adult.id });
    await fails(x.third.id, code); // used
    const late = await codeOf(x.adult.id);
    const { rows } = await admin<{ hours: number }>(
      `SELECT extract(epoch FROM expires_at - now()) / 3600 AS hours FROM training_friend_codes
       WHERE person_id = $1`,
      [x.adult.id],
    );
    expect(Number(rows[0]!.hours)).toBeGreaterThan(23);
    expect(Number(rows[0]!.hours)).toBeLessThanOrEqual(24);
    await admin("UPDATE training_friend_codes SET expires_at = now() WHERE person_id = $1", [
      x.adult.id,
    ]);
    await fails(x.third.id, late);
    expect(answers[0]).toMatchObject({ detail: "training_friend_code_invalid" });
    for (const a of answers) expect(a).toEqual(answers[0]);
    // Whoever showed it is told; the code itself is kept nowhere.
    expect((await events(x.mate.id)).map((e) => e.type)).toEqual(["training_friend.code_used"]);
    const { rows: kept } = await admin(
      "SELECT 1 FROM training_friend_codes WHERE code_hash = ANY ($1)",
      [[old, code, late]],
    );
    expect(kept).toEqual([]);
  });

  it("give one friend when two use one at the same time", async () => {
    const x = await world();
    for (const id of [x.adult.id, x.mate.id, x.third.id]) await agree(id);
    for (let i = 0; i < 3; i++) {
      const code = await codeOf(x.adult.id);
      const both = await Promise.all([useCode(x.mate.id, code), useCode(x.third.id, code)]);
      expect(both.map((r) => r.statusCode < 300).sort()).toEqual([false, true]);
      const { friends } = await friendsOf(x.adult.id);
      expect(friends).toHaveLength(1);
      await ok(x.adult.id, "DELETE", `/me/training/friends/${friends[0]!.personId}`);
    }
  });

  it("let somebody with a protected identity choose, and work after a no", async () => {
    const x = await world();
    await agree(x.adult.id);
    await agree(x.mate.id);
    await ask(x.adult.id, x.mate.id);
    await answer(x.mate.id, false);
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [x.mate.id]);
    await befriendByCode(x.mate.id, x.adult.id);
    expect((await friendsOf(x.adult.id)).friends).toHaveLength(1);
    await add(x.mate.id);
    expect(await feed(x.adult.id)).toHaveLength(1);
  });

  it("do not pass by the team for those under 18", async () => {
    const x = await world();
    await agree(x.teen.id);
    await agree(x.pal.id);
    await leave(x.pal.id, x.groupId);
    const code = await codeOf(x.teen.id);
    expect((await useCode(x.pal.id, code)).json()).toMatchObject({
      detail: "training_friend_code_invalid",
    });
    await s.memberships.addToGroup(x.club.ctx, x.groupId, x.pal.id, "member");
    expect((await useCode(x.pal.id, code)).statusCode).toBeLessThan(300);
  });
});

describe("an adult and somebody under 18", () => {
  it("never become friends, by asking, answering or a code", async () => {
    const x = await world();
    await agree(x.adult.id);
    await agree(x.teen.id);
    const url = "/me/training/friends/questions";
    for (const [one, other] of [
      [x.adult.id, x.teen.id],
      [x.teen.id, x.adult.id],
    ] as const) {
      expect(await refused(one, "POST", url, { personId: other })).toBe(
        "training_friend_cannot_ask",
      );
      expect((await useCode(one, await codeOf(other))).statusCode).toBeGreaterThanOrEqual(400);
    }
    // Asked while both were under 18, answered on the birthday of one.
    await agree(x.pal.id);
    await ask(x.pal.id, x.teen.id);
    const [question] = (await friendsOf(x.teen.id)).received;
    await setAge(x.teen.id, 18);
    expect((await friendsOf(x.teen.id)).received).toEqual([]);
    expect((await friendsOf(x.pal.id)).sent).toEqual([]);
    expect(
      await refused(x.teen.id, "POST", `${url}/${question!.id}/answer`, { accept: true }),
    ).toBe("not_found");
    expect(await between(x.teen.id, x.adult.id)).toBe(0);
  });

  it("do not stay friends: it ends on the birthday, and for good", async () => {
    const x = await twoYoung();
    await commentOn(x.pal.id, x.ref, "Bra jobbat");
    // The day before.
    await setAge(x.teen.id, 18, 1);
    expect(await feed(x.pal.id)).toHaveLength(1);
    expect((await friendsOf(x.pal.id)).friends).toHaveLength(1);
    await setAge(x.teen.id, 18);
    for (const [one, other] of [
      [x.pal.id, x.teen.id],
      [x.teen.id, x.pal.id],
    ] as const) {
      expect(await feed(one)).toEqual([]);
      const page = await friendsOf(one);
      expect(page.friends, other).toEqual([]);
    }
    expect((await api(x.pal.id, "GET", `/friend-workouts/${x.ref}`)).statusCode).toBe(404);
    // Also when the other one has had theirs, before the worker has come round.
    await setAge(x.pal.id, 18);
    expect(await feed(x.pal.id)).toEqual([]);
    expect((await friendsOf(x.teen.id)).friends).toEqual([]);
    await t.db.withSystem("test", {}, (tx) =>
      tx.execute(sql`SELECT app.clean_up_training_friends()`),
    );
    expect(await between(x.teen.id, x.pal.id)).toBe(0);
    const { rows } = await admin("SELECT 1 FROM workout_friend_comments WHERE person_id = $1", [
      x.teen.id,
    ]);
    expect(rows).toEqual([]);
    // As adults they may become friends anew.
    await befriend(x.pal.id, x.teen.id);
    expect(await feed(x.pal.id)).toHaveLength(1);
  });

  it("a birth date that is taken away or corrected ends it at once", async () => {
    const x = await twoAdults();
    await admin("UPDATE people SET birth_date = NULL WHERE id = $1", [x.adult.id]);
    expect(await feed(x.mate.id)).toEqual([]);
    await setAge(x.adult.id, 16);
    expect(await feed(x.mate.id)).toEqual([]);
    await setAge(x.adult.id, 30);
    expect(await feed(x.mate.id)).toHaveLength(1);
  });
});

describe("what a friend gets", () => {
  it("is what the document lists, never the rest nor a sign of it", async () => {
    const x = await twoAdults();
    // The first is from the training library, the second is one's own.
    await admin(
      `UPDATE workout_exercises SET from_library = true WHERE id = (SELECT id FROM workout_exercises
         WHERE workout_id = $1 ORDER BY sort_order LIMIT 1)`,
      [x.own.id],
    );
    const [item] = await feed(x.mate.id);
    const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(
      new Date(x.own.startedAt),
    );
    expect(item).toEqual({
      id: x.ref,
      person: { personId: x.adult.id, name: `${x.adult.givenName} ${x.adult.familyName}` },
      form: "gym",
      day,
      durationS: 3600,
      distanceM: null,
      climbM: null,
      cheered: false,
    });
    const view = await viewOf(x.mate.id, x.ref);
    expect(view).toEqual({
      ...item,
      exercises: [
        { name: "Knäböj", sets: [{ reps: 5, weightG: 55_000, seconds: null }] },
        { name: null, sets: [{ reps: 12, weightG: null, seconds: null }] },
      ],
      comments: [],
      canWrite: true,
      guardiansRead: false,
    });
    // Its own ID says when it was written down: friends have another.
    expect(x.ref).not.toBe(x.own.id);
    const texts = JSON.stringify([item, view]);
    // The pulse as a value: three digits alone may be part of a random ID.
    for (const word of [
      NOTE,
      OWN,
      TITLE,
      ":151",
      "hard",
      x.own.id,
      x.own.startedAt.slice(11, 19),
    ]) {
      expect(texts).not.toContain(word);
    }
    expect((await api(x.mate.id, "GET", `/friend-workouts/${x.own.id}`)).statusCode).toBe(404);
  });

  it("has no splits, and nothing that says that there are any", async () => {
    const x = await twoAdults();
    const run = {
      form: "run",
      durationS: 2900,
      startedAt: new Date().toISOString(),
      timeZone: "Europe/Stockholm",
    };
    const answers: string[] = [];
    for (const [distanceM, splits] of [
      [8000, undefined],
      [8001, [{ distanceM: 1234, durationS: 567 }]],
    ] as const) {
      await ok(x.adult.id, "POST", "/me/workouts", {
        ...run,
        distanceM,
        clientId: uuidv7(),
        ...(splits ? { splits } : {}),
      });
      const shown = (await feed(x.mate.id)).find((w) => w.distanceM === distanceM)!;
      const view = await viewOf(x.mate.id, shown.id);
      answers.push(
        JSON.stringify([shown, view])
          .replaceAll(shown.id, "ref")
          .replaceAll(String(distanceM), "metres"),
      );
    }
    expect(answers[1]).toBe(answers[0]);
    expect(answers[1]).not.toMatch(/split|1234/);
  });

  it("is chosen for all friends together, workout by workout or from that day", async () => {
    const x = await world();
    const me = x.adult.id;
    await agree(me, "chosen");
    await agree(x.mate.id);
    await befriend(me, x.mate.id);
    const old = await add(me, { startedAt: at(-72 * HOUR) });
    const today = await add(me);
    const choose = (id: string, choice: string) =>
      ok(me, "PUT", `/me/workouts/${id}/friends`, { choice });
    expect(await feed(x.mate.id)).toEqual([]);
    await choose(old.id, "shared");
    expect(await feed(x.mate.id)).toHaveLength(1);
    expect(await ok<WorkoutFriends>(me, "GET", `/me/workouts/${old.id}/friends`)).toMatchObject({
      shown: true,
      choice: "shared",
      canChange: true,
    });
    await sharing(me, "all");
    expect(await feed(x.mate.id)).toHaveLength(2);
    await choose(old.id, "default");
    expect(await feed(x.mate.id)).toHaveLength(1);
    await choose(today.id, "left_out");
    // As if there had never been any.
    expect(await ok(x.mate.id, "GET", "/me/training/friends/feed")).toEqual({
      items: [],
      nextCursor: null,
    });
    await choose(old.id, "shared");
    // "Nothing" is nothing, and does not wait to be shown again; "left out" stays.
    await sharing(me, "none");
    expect(await feed(x.mate.id)).toEqual([]);
    await sharing(me, "all");
    expect(await feed(x.mate.id)).toEqual([]);
    expect(await friendsOf(x.mate.id)).toMatchObject({ friends: [{ personId: me }] });
    expect(Object.keys((await friendsOf(x.mate.id)).friends[0]!).sort()).toEqual([
      "name",
      "personId",
      "since",
    ]);
  });

  it("is never the result of a session with a club, whatever was chosen", async () => {
    const x = await twoAdults();
    const { id } = await ok<{ id: string }>(x.coach.id, "POST", `/groups/${x.groupId}/activities`, {
      kind: "training",
      title: "Hemlig träning",
      startsAt: at(-HOUR),
      endsAt: at(-1000),
    });
    await ok(x.coach.id, "PUT", `/activities/${id}/attendance`, {
      marks: [{ personId: x.adult.id, status: "present", recordedAt: at(0) }],
    });
    const before = await feed(x.mate.id);
    const session = await add(x.adult.id, { activityId: id });
    expect(await feed(x.mate.id)).toEqual(before);
    const url = `/me/workouts/${session.id}/friends`;
    expect(await refused(x.adult.id, "PUT", url, { choice: "shared" })).toBe(
      "training_friends_club_session",
    );
    expect(await ok<WorkoutFriends>(x.adult.id, "GET", url)).toMatchObject({
      shown: false,
      clubSession: true,
    });
  });

  it("comes page by page, newest first, friend by friend", async () => {
    const x = await twoAdults();
    await agree(x.third.id);
    await befriend(x.third.id, x.mate.id);
    for (let i = 1; i <= 3; i++)
      await add(x.third.id, { startedAt: at(i * 1000), form: "run", exercises: undefined });
    const all = await feed(x.mate.id);
    expect(all.map((w) => w.form)).toEqual(["run", "run", "run", "gym"]);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: FriendWorkoutPage = await ok(
        x.mate.id,
        "GET",
        `/me/training/friends/feed?limit=2${cursor ? `&cursor=${cursor}` : ""}`,
      );
      seen.push(...page.items.map((w) => w.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(all.map((w) => w.id));
    expect(await feed(x.mate.id, `?friendId=${x.adult.id}`)).toHaveLength(1);
    // Two who have a friend in common get nothing of each other.
    expect(await feed(x.mate.id, `?friendId=${x.coach.id}`)).toEqual([]);
    expect(await feed(x.adult.id)).toEqual([]);
    expect(await feed(x.adult.id, `?cursor=${seen[0]}`)).toEqual([]);
  });
});

describe("leaving the team", () => {
  it("rests the friendship at once, and it is deleted after 30 days", async () => {
    const x = await twoYoung();
    const cleanUp = () =>
      t.db.withSystem("test", {}, (tx) => tx.execute(sql`SELECT app.clean_up_training_friends()`));
    await leave(x.pal.id, x.groupId);
    expect(await feed(x.pal.id)).toEqual([]);
    expect((await api(x.pal.id, "GET", `/friend-workouts/${x.ref}`)).statusCode).toBe(404);
    expect((await friendsOf(x.teen.id)).friends).toEqual([]);
    await cleanUp();
    // Back within the 30 days: as before.
    await s.memberships.addToGroup(x.club.ctx, x.otherGroupId, x.pal.id, "member");
    expect(await feed(x.pal.id)).toEqual([]);
    await s.memberships.addToGroup(x.club.ctx, x.otherGroupId, x.teen.id, "member");
    expect(await feed(x.pal.id)).toHaveLength(1);
    await cleanUp();
    await leave(x.pal.id, x.otherGroupId);
    await cleanUp();
    expect(await between(x.teen.id, x.pal.id)).toBe(1);
    await admin(
      "UPDATE training_friendships SET rests_since = rests_since - interval '30 days' WHERE rests_since IS NOT NULL",
    );
    await cleanUp();
    expect(await between(x.teen.id, x.pal.id)).toBe(0);
  });

  it("means nothing between adults", async () => {
    const x = await twoAdults();
    await leave(x.mate.id, x.groupId);
    expect(await feed(x.mate.id)).toHaveLength(1);
  });
});

describe("nobody else", () => {
  it("reads anything: a former friend, leader, club manager, relative, stranger or operator", async () => {
    const x = await twoYoung();
    const comment = await commentOn(x.pal.id, x.ref, "Kommentaren");
    await agree(x.adult.id);
    const operator = await buildPerson(s);
    await addOperator(t, operator.id);
    const relative = await buildPerson(s);
    await s.guardianships.addGuardian(actor(x.parent.id), {
      guardianPersonId: relative.id,
      wardPersonId: x.teen.id,
      kind: "relative",
      rights: ["view_schedule", "see_medical"],
    });
    const stranger = await buildPerson(s);
    const other = await buildClub(s);
    const nobody = [
      x.coach.id,
      x.club.manager.id,
      x.adult.id,
      operator.id,
      relative.id,
      stranger.id,
      other.manager.id,
    ];
    const addresses: [Method, string, unknown?][] = [
      ["GET", `/friend-workouts/${x.ref}`],
      ["GET", `/friend-workouts/${x.ref}?personId=${x.pal.id}`],
      ["PUT", `/friend-workouts/${x.ref}/cheer`],
      ["DELETE", `/friend-workouts/${x.ref}/cheer`],
      ["POST", `/friend-workouts/${x.ref}/comments`, { text: "x" }],
      ["POST", `/friend-workouts/${x.ref}/comments/${comment.id}/report`, { reason: "other" }],
      ["GET", `/me/workouts/${x.own.id}/friends`],
      ["PUT", `/me/workouts/${x.own.id}/friends`, { choice: "shared" }],
      ["POST", `/me/workouts/${x.own.id}/friends/comments`, { friendId: x.pal.id, text: "x" }],
      ["DELETE", `/me/workouts/${x.own.id}/friends/comments/${comment.id}`],
      [
        "POST",
        `/me/workouts/${x.own.id}/friends/comments/${comment.id}/report`,
        { reason: "other" },
      ],
      ["DELETE", `/me/training/friends/comments/${comment.id}`],
      ["GET", `/me/training/friends?personId=${x.teen.id}`],
      ["GET", `/me/training/friends/feed?personId=${x.pal.id}`],
    ];
    const none = async (ids: string[]) => {
      for (const id of ids) {
        for (const [method, url, body] of addresses) {
          const res = await api(id, method, url, body);
          expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeGreaterThanOrEqual(403);
          expect(res.body).not.toContain("Kommentaren");
        }
        expect(await feed(id)).toEqual([]);
        expect((await friendsOf(id)).friends).toEqual([]);
      }
    };
    await none(nobody);
    // The database's own tools of the application answer nobody but the two.
    for (const id of nobody) {
      await t.db.withActor(actor(id), async (tx) => {
        for (const query of [
          sql`SELECT * FROM app.friend_workouts(${x.pal.id})`,
          sql`SELECT * FROM app.friend_workouts(${id}, ${x.teen.id})`,
          sql`SELECT 1 FROM training_friendships`,
          sql`SELECT 1 FROM training_friend_shares WHERE person_id <> ${id}`,
          sql`SELECT 1 FROM workout_friend_comments`,
          sql`SELECT 1 FROM workout_cheers`,
        ]) {
          expect((await tx.execute(query)).rows).toEqual([]);
        }
        const { rows } = await tx.execute<{ facts: unknown; page: unknown; own: unknown }>(sql`
          SELECT app.friend_workout_facts(${x.pal.id}, ${x.ref}) AS facts,
            app.training_friends_page(${x.pal.id}) AS page, app.workout_friends(${x.own.id}) AS own`);
        expect(rows).toEqual([{ facts: null, page: null, own: null }]);
      });
    }
    // The friend, no longer one: the comment is gone as well.
    await ok(x.teen.id, "DELETE", `/me/training/friends/${x.pal.id}`);
    expect((await friendsOf(x.pal.id)).friends).toEqual([]);
    expect(await feed(x.pal.id)).toEqual([]);
    expect((await api(x.pal.id, "GET", `/friend-workouts/${x.ref}`)).statusCode).toBe(404);
    expect(await feed(x.otherParent.id, `?personId=${x.pal.id}`)).toEqual([]);
    expect(
      (await admin("SELECT 1 FROM workout_friend_comments WHERE id = $1", [comment.id])).rows,
    ).toEqual([]);
    // Neither asks the other for 90 days.
    for (const [one, two] of [
      [x.teen.id, x.pal.id],
      [x.pal.id, x.teen.id],
    ] as const) {
      expect(await refused(one, "POST", "/me/training/friends/questions", { personId: two })).toBe(
        "training_friend_cannot_ask",
      );
    }
  });

  it("finds the addresses while the function is off", async () => {
    const x = await twoAdults();
    const off = await createTestApp({ ...env, FEATURE_TRAINING_FRIENDS: "false" });
    try {
      for (const [method, url, body] of [
        ["GET", "/me/training/friends"],
        ["GET", "/me/training/friends/feed"],
        ["PUT", "/me/training/friends/sharing", { scope: "none" }],
        ["GET", `/friend-workouts/${x.ref}`],
        ["GET", `/me/workouts/${x.own.id}/friends`],
        ["GET", `/groups/${x.groupId}/training-friends/candidates`],
      ] as const) {
        const person = url.includes("/me/workouts") ? x.adult.id : x.mate.id;
        expect((await api(person, method, url, body, { on: off })).statusCode, url).toBe(404);
      }
      const me = (await api(x.mate.id, "GET", "/me", undefined, { on: off })).json<{
        myTraining: boolean;
        trainingFriends: boolean;
      }>();
      expect(me).toMatchObject({ myTraining: true, trainingFriends: false });
    } finally {
      await off.close();
    }
    expect(await ok(x.mate.id, "GET", "/me")).toMatchObject({ trainingFriends: true });
  });
});

describe('"Heja!" and comments', () => {
  it("are between the two: another friend sees neither, nor how many", async () => {
    const x = await twoAdults();
    await agree(x.third.id);
    await befriend(x.third.id, x.adult.id);
    const heja = `/friend-workouts/${x.ref}/cheer`;
    await ok(x.mate.id, "PUT", heja);
    await ok(x.mate.id, "PUT", heja);
    const first = await commentOn(x.mate.id, x.ref, "Från Mate");
    await ok(x.third.id, "PUT", heja);
    await commentOn(x.third.id, x.ref, "Från Third");
    const own = `/me/workouts/${x.own.id}/friends`;
    await ok(x.adult.id, "POST", `${own}/comments`, { friendId: x.mate.id, text: "Tack Mate" });
    const mine = await ok<WorkoutFriends>(x.adult.id, "GET", own);
    expect(mine.cheers.map((p) => p.personId)).toEqual([x.mate.id, x.third.id]);
    expect(mine.threads.map((h) => [h.friend.personId, h.comments.map((c) => c.text)])).toEqual([
      [x.mate.id, ["Från Mate", "Tack Mate"]],
      [x.third.id, ["Från Third"]],
    ]);
    const view = await viewOf(x.mate.id, x.ref);
    expect(view.cheered).toBe(true);
    expect(view.comments.map((c) => [c.text, c.mine, c.author.personId])).toEqual([
      ["Från Mate", true, x.mate.id],
      ["Tack Mate", false, x.adult.id],
    ]);
    expect(JSON.stringify(view)).not.toContain(x.third.id);
    await ok(x.mate.id, "DELETE", heja);
    expect((await viewOf(x.mate.id, x.ref)).cheered).toBe(false);
    // Written is sealed, and what one wrote can always be found and deleted.
    const { rows } = await admin<{ sealed: string }>(
      "SELECT sealed FROM workout_friend_comments WHERE id = $1",
      [first.id],
    );
    expect(rows[0]!.sealed).not.toContain("Mate");
    await sharing(x.adult.id, "none");
    const written = await ok<MyFriendCommentPage>(
      x.mate.id,
      "GET",
      "/me/training/friends/comments",
    );
    expect(written.items).toMatchObject([{ id: first.id, onOwnWorkout: false, text: "Från Mate" }]);
    // Not what the other one wrote.
    const other = await ok<MyFriendCommentPage>(x.third.id, "GET", "/me/training/friends/comments");
    expect(
      (await api(x.mate.id, "DELETE", `/me/training/friends/comments/${other.items[0]!.id}`))
        .statusCode,
    ).toBe(404);
    await ok(x.mate.id, "DELETE", `/me/training/friends/comments/${first.id}`);
    // The owner removes any on their own.
    await ok(x.adult.id, "DELETE", `${own}/comments/${other.items[0]!.id}`);
    const left = await ok<WorkoutFriends>(x.adult.id, "GET", own);
    expect(left.threads.flatMap((h) => h.comments.map((c) => c.text))).toEqual(["Tack Mate"]);
  });

  it("are not written once the workout is no longer shown", async () => {
    const x = await twoAdults();
    await sharing(x.adult.id, "none");
    for (const [method, url, body] of [
      ["PUT", `/friend-workouts/${x.ref}/cheer`],
      ["POST", `/friend-workouts/${x.ref}/comments`, { text: "x" }],
    ] as const) {
      expect((await api(x.mate.id, method, url, body)).statusCode).toBe(404);
    }
    expect(
      await refused(x.adult.id, "POST", `/me/workouts/${x.own.id}/friends/comments`, {
        friendId: x.mate.id,
        text: "x",
      }),
    ).toBe("not_found");
  });

  it("are read by the guardians on both sides, who change nothing", async () => {
    const x = await twoYoung();
    await commentOn(x.pal.id, x.ref, "Snyggt");
    await ok(x.pal.id, "PUT", `/friend-workouts/${x.ref}/cheer`);
    // The writer's.
    expect(await friendsOf(x.otherParent.id, x.pal.id)).toMatchObject({
      canChange: false,
      guardiansRead: true,
      friends: [{ personId: x.teen.id }],
    });
    expect(await feed(x.otherParent.id, `?personId=${x.pal.id}`)).toHaveLength(1);
    expect(await viewOf(x.otherParent.id, x.ref, x.pal.id)).toMatchObject({
      canWrite: false,
      guardiansRead: true,
      cheered: true,
      comments: [{ text: "Snyggt" }],
    });
    // The owner's.
    const own = `/me/workouts/${x.own.id}/friends`;
    expect(await ok<WorkoutFriends>(x.parent.id, "GET", own)).toMatchObject({
      canChange: false,
      cheers: [{ personId: x.pal.id }],
      threads: [{ guardiansRead: true, comments: [{ text: "Snyggt" }] }],
    });
    // Not the friend's own page of the other side.
    expect(
      (await api(x.parent.id, "GET", `/me/training/friends?personId=${x.pal.id}`)).statusCode,
    ).toBeGreaterThanOrEqual(403);
    const [comment] = (await viewOf(x.pal.id, x.ref)).comments;
    for (const [by, method, url, body] of [
      [x.otherParent.id, "PUT", `/friend-workouts/${x.ref}/cheer?personId=${x.pal.id}`],
      [
        x.otherParent.id,
        "POST",
        `/friend-workouts/${x.ref}/comments?personId=${x.pal.id}`,
        { text: "x" },
      ],
      [x.parent.id, "PUT", own, { choice: "left_out" }],
      [x.parent.id, "POST", `${own}/comments`, { friendId: x.pal.id, text: "x" }],
      [x.parent.id, "DELETE", `${own}/comments/${comment!.id}`],
    ] as [string, Method, string, unknown?][]) {
      const res = await api(by, method, url, body);
      expect(res.statusCode, `${method} ${url}`).toBe(403);
    }
    // From 18 a guardian reads nothing (and the friendship is over).
    await setAge(x.pal.id, 18);
    expect(
      (await api(x.otherParent.id, "GET", `/me/training/friends?personId=${x.pal.id}`)).statusCode,
    ).toBeGreaterThanOrEqual(403);
  });
});

describe("reports", () => {
  const list = (by: string, clubId: string) =>
    ok<FriendCommentReportPage>(by, "GET", `/clubs/${clubId}/safeguarding/friend-comments`);
  const opsList = (by: string) =>
    ok<OpsFriendCommentReportPage>(by, "GET", "/ops/training-friends/reports");

  it("about somebody under 18 hide the comment and go to the club's officers", async () => {
    const x = await twoYoung();
    const { id } = await commentOn(x.pal.id, x.ref, "Elakt ord");
    const own = `/me/workouts/${x.own.id}/friends`;
    const report = `${own}/comments/${id}/report`;
    // The writer does not report their own, nor does their guardian.
    for (const by of [x.pal.id, x.otherParent.id]) {
      expect(
        await refused(
          by,
          "POST",
          `/friend-workouts/${x.ref}/comments/${id}/report?personId=${x.pal.id}`,
          { reason: "other" },
        ),
      ).toBe("chat_report_own");
    }
    await ok(x.parent.id, "POST", report, { reason: "bullying", note: "Se detta" });
    await ok(x.parent.id, "POST", report, { reason: "bullying" });
    const texts = async () => ({
      owner: (await ok<WorkoutFriends>(x.teen.id, "GET", own)).threads.flatMap((h) => h.comments)
        .length,
      guardian: (await ok<WorkoutFriends>(x.parent.id, "GET", own)).threads.length,
      writer: (await viewOf(x.pal.id, x.ref)).comments.length,
    });
    // Hidden for all but its author, who is not told.
    expect(await texts()).toEqual({ owner: 0, guardian: 0, writer: 1 });
    const officer = await buildPerson(s);
    await s.memberships.addMember(x.club.ctx, officer.id);
    await s.roles.assignRole(x.club.ctx, officer.id, "safeguarding_officer");
    const page = await list(officer.id, x.club.id);
    expect(page.items).toMatchObject([
      {
        text: "Elakt ord",
        reason: "bullying",
        note: "Se detta",
        status: "open",
        commentRemains: true,
        reported: { id: x.pal.id },
      },
    ]);
    // Never the workout.
    expect(JSON.stringify(page)).not.toContain(x.ref);
    expect(JSON.stringify(page)).not.toContain(x.own.id);
    const { rows } = await admin<{ payload: Record<string, unknown> }>(
      "SELECT payload FROM outbox.events WHERE type = 'friend_comment.reported' AND payload->>'reportId' = $1",
      [page.items[0]!.id],
    );
    expect(rows).toEqual([{ payload: { reportId: page.items[0]!.id, clubId: x.club.id } }]);
    // Neither the coach, the manager, another club nor the operators.
    const operator = await buildPerson(s);
    await addOperator(t, operator.id);
    for (const by of [x.coach.id, x.club.manager.id, operator.id]) {
      expect(
        (await api(by, "GET", `/clubs/${x.club.id}/safeguarding/friend-comments`)).statusCode,
      ).toBeGreaterThanOrEqual(403);
    }
    expect((await opsList(operator.id)).items.map((r) => r.id)).not.toContain(page.items[0]!.id);
    const close = `/clubs/${x.club.id}/safeguarding/friend-comments/${page.items[0]!.id}/close`;
    await ok(officer.id, "POST", close, { outcome: "no_action" });
    expect(await texts()).toEqual({ owner: 1, guardian: 1, writer: 1 });
    expect(await refused(officer.id, "POST", close, { outcome: "no_action" })).toBe(
      "chat_report_closed",
    );
    await ok(x.teen.id, "POST", report, { reason: "bullying" });
    const [again] = (await list(officer.id, x.club.id)).items;
    await ok(
      officer.id,
      "POST",
      `/clubs/${x.club.id}/safeguarding/friend-comments/${again!.id}/close`,
      {
        outcome: "comment_removed",
        note: "Pratat med båda",
      },
    );
    expect(await texts()).toEqual({ owner: 0, guardian: 0, writer: 0 });
    expect((await list(officer.id, x.club.id)).items[0]).toMatchObject({
      status: "closed",
      commentRemains: false,
      text: "Elakt ord",
    });
  });

  it("between adults go to those who moderate, never to the one it is about", async () => {
    const x = await twoAdults();
    const operators = [await buildPerson(s), x.mate];
    for (const o of operators) await addOperator(t, o.id);
    const { id } = await commentOn(x.mate.id, x.ref, "Otrevligt");
    await ok(x.adult.id, "POST", `/me/workouts/${x.own.id}/friends/comments/${id}/report`, {
      reason: "other",
    });
    const mine = (page: OpsFriendCommentReportPage) =>
      page.items.filter((r) => r.text === "Otrevligt");
    const [report] = mine(await opsList(operators[0]!.id));
    expect(report).toMatchObject({
      author: { personId: x.mate.id },
      status: "open",
      commentRemains: true,
    });
    // Neither who reported nor the workout.
    for (const secret of [x.adult.id, x.own.id, x.ref]) {
      expect(JSON.stringify(report)).not.toContain(secret);
    }
    // The one it is about moderates too, and finds nothing.
    expect(mine(await opsList(x.mate.id))).toEqual([]);
    const close = `/ops/training-friends/reports/${report!.id}/close`;
    expect(await refused(x.mate.id, "POST", close, { outcome: "no_action" })).toBe("not_found");
    // No club has anything to do with it.
    const officer = await buildPerson(s);
    await s.memberships.addMember(x.club.ctx, officer.id);
    await s.roles.assignRole(x.club.ctx, officer.id, "safeguarding_officer");
    expect((await list(officer.id, x.club.id)).items).toEqual([]);
    for (const by of [officer.id, x.club.manager.id, x.adult.id]) {
      expect((await api(by, "GET", "/ops/training-friends/reports")).statusCode).toBe(403);
    }
    await ok(operators[0]!.id, "POST", close, { outcome: "referred" });
    expect(
      (await ok<WorkoutFriends>(x.adult.id, "GET", `/me/workouts/${x.own.id}/friends`)).threads,
    ).toEqual([]);
    expect((await viewOf(x.mate.id, x.ref)).comments).toHaveLength(1);
  });

  it("are not shown to the officer they are about, and are gone 12 months after they closed", async () => {
    const x = await twoYoung();
    const own = `/me/workouts/${x.own.id}/friends`;
    const { id } = await commentOn(x.pal.id, x.ref, "Om mig");
    await ok(x.teen.id, "POST", `${own}/comments/${id}/report`, { reason: "other" });
    const officer = await buildPerson(s);
    await s.memberships.addMember(x.club.ctx, officer.id);
    await s.roles.assignRole(x.club.ctx, officer.id, "safeguarding_officer");
    const [report] = (await list(officer.id, x.club.id)).items;
    await admin("UPDATE workout_friend_comment_reports SET reported_person_id = $2 WHERE id = $1", [
      report!.id,
      officer.id,
    ]);
    expect((await list(officer.id, x.club.id)).items).toEqual([]);
    expect(
      await refused(
        officer.id,
        "POST",
        `/clubs/${x.club.id}/safeguarding/friend-comments/${report!.id}/close`,
        { outcome: "no_action" },
      ),
    ).toBe("not_found");
    const cleanUp = () =>
      t.db.withSystem("test", {}, (tx) => tx.execute(sql`SELECT app.clean_up_training_friends()`));
    const left = async () =>
      (await admin("SELECT 1 FROM workout_friend_comment_reports WHERE id = $1", [report!.id])).rows
        .length;
    await cleanUp();
    expect(await left()).toBe(1);
    await admin(
      `UPDATE workout_friend_comment_reports SET status = 'closed', outcome = 'no_action',
         closed_at = now() - interval '12 months' - interval '1 day' WHERE id = $1`,
      [report!.id],
    );
    await cleanUp();
    expect(await left()).toBe(0);
  });
});

describe("taking it back", () => {
  const LEFT = `SELECT
    (SELECT count(*) FROM training_friend_shares WHERE person_id = $1)
    + (SELECT count(*) FROM training_friendships WHERE $1::uuid IN (asked_by_person_id, asked_person_id))
    + (SELECT count(*) FROM training_friend_codes WHERE person_id = $1)
    + (SELECT count(*) FROM workout_cheers WHERE person_id = $1)
    + (SELECT count(*) FROM workout_friend_comments WHERE person_id = $1) AS n`;
  const left = async (id: string) => Number((await admin<{ n: string }>(LEFT, [id])).rows[0]!.n);

  it("the consent for friends, or for Min träning, ends everything; the workouts stay with the first", async () => {
    for (const url of ["/me/training/friends/sharing", "/me/training/consent"]) {
      const x = await twoAdults();
      await commentOn(x.mate.id, x.ref, "Bra");
      await ok(x.mate.id, "PUT", `/friend-workouts/${x.ref}/cheer`);
      await codeOf(x.adult.id);
      expect(await left(x.adult.id)).toBeGreaterThan(3);
      await ok(x.adult.id, "DELETE", url);
      expect(await left(x.adult.id), url).toBe(0);
      expect(await feed(x.mate.id)).toEqual([]);
      expect((await friendsOf(x.mate.id)).friends).toEqual([]);
      const { rows } = await admin("SELECT 1 FROM workouts WHERE person_id = $1", [x.adult.id]);
      expect(rows).toHaveLength(url.endsWith("sharing") ? 1 : 0);
    }
  });

  it("erasing leaves nothing, also in the history", async () => {
    const x = await twoAdults();
    await commentOn(x.mate.id, x.ref, "Bra");
    await ok(x.mate.id, "PUT", `/friend-workouts/${x.ref}/cheer`);
    await add(x.mate.id);
    const [back] = await feed(x.adult.id);
    await commentOn(x.adult.id, back!.id, "Detsamma");
    await admin("SELECT privacy.erase_person_workouts($1)", [x.adult.id]);
    expect(await left(x.adult.id)).toBe(0);
    expect(
      (await admin("SELECT 1 FROM workout_friend_comments WHERE person_id = $1", [x.mate.id])).rows,
    ).toEqual([]);
    const { rows } = await admin(
      `SELECT table_name FROM history.record_changes WHERE table_name IN ('public.training_friendships',
         'public.training_friend_shares', 'public.workout_friend_comments', 'public.workout_cheers')
         AND (new_values::text LIKE '%' || $1 || '%' OR old_values::text LIKE '%' || $1 || '%')`,
      [x.adult.id],
    );
    expect(rows).toEqual([]);
  });

  it("the file has it as whoever asks may read it, with IDs and not names", async () => {
    const x = await twoYoung();
    await ok(x.pal.id, "PUT", `/friend-workouts/${x.ref}/cheer`);
    await commentOn(x.pal.id, x.ref, "Snyggt");
    const file = (requester: string, subject: string) =>
      t.db.withSystem("test", {}, (tx) => s.trainingFriends.exportInTx(tx, subject, requester));
    const own = await file(x.teen.id, x.teen.id);
    expect(own).toMatchObject({
      sharing: { scope: "all", textVersion: TRAINING_FRIENDS_TEXT_VERSION },
      friends: [{ personId: x.pal.id, askedByMe: true, status: "friends", byCode: false }],
      cheers: [{ workoutId: x.own.id }],
      comments: [{ workoutId: x.own.id, mine: false, text: "Snyggt" }],
    });
    expect(await file(x.parent.id, x.teen.id)).toEqual(own);
    // Whose workout a friend's is, is not in the friend's.
    const theirs = await file(x.pal.id, x.pal.id);
    expect(theirs).toMatchObject({
      cheers: [{ workoutId: null }],
      comments: [{ workoutId: null, mine: true, text: "Snyggt" }],
    });
    expect(JSON.stringify(theirs)).not.toContain(x.own.id);
    for (const by of [x.coach.id, x.otherParent.id, x.pal.id]) {
      expect(await file(by, x.teen.id)).toBeNull();
    }
    // One who was asked and has said no: only their own file does not have it.
    await agree(x.adult.id);
    await agree(x.mate.id);
    await ask(x.adult.id, x.mate.id);
    await answer(x.mate.id, false);
    expect((await file(x.adult.id, x.adult.id))!.friends).toMatchObject([{ status: "asked" }]);
    expect((await file(x.mate.id, x.mate.id))!.friends).toEqual([]);
  });

  it("a merge takes the friends along, each once, and undoing it gives them back", async () => {
    const x = await twoAdults();
    const duplicate = x.adult.id;
    const kept = await buildPerson(s, {
      givenName: x.adult.givenName,
      familyName: x.adult.familyName,
    });
    await setAge(kept.id, 30);
    await s.memberships.addMember(x.club.ctx, kept.id);
    await s.memberships.addToGroup(x.club.ctx, x.groupId, kept.id, "member");
    await agree(kept.id);
    await agree(x.third.id);
    await befriend(kept.id, x.mate.id);
    await befriend(duplicate, x.third.id);
    await admin("DELETE FROM accounts WHERE person_id = $1", [duplicate]);
    const merge = await s.merge.merge(x.club.ctx, kept.id, duplicate);
    expect((await friendsOf(kept.id)).friends.map((f) => f.personId).sort()).toEqual(
      [x.mate.id, x.third.id].sort(),
    );
    expect((await friendsOf(x.mate.id)).friends.map((f) => f.personId)).toEqual([kept.id]);
    expect(await feed(x.mate.id)).toHaveLength(1);
    await s.merge.undo(x.club.ctx, merge.id);
    expect((await friendsOf(duplicate)).friends.map((f) => f.personId).sort()).toEqual(
      [x.mate.id, x.third.id].sort(),
    );
    expect((await friendsOf(kept.id)).friends.map((f) => f.personId)).toEqual([x.mate.id]);
  });
});

describe("the rule in the API and in the database", () => {
  it("is the same over every combination", async () => {
    const ages = [null, 0, 12, 13, 14, 17, 18, 19, 80];
    const flags = [false, true];
    const asked = ages.flatMap((a) =>
      ages.flatMap((b) =>
        flags.flatMap((protectedIdentity) =>
          flags.flatMap((byCode) =>
            flags.flatMap((teamInCommon) =>
              flags.map((bothAgreed) => ({
                ages: [a, b] as const,
                protectedIdentity,
                byCode,
                teamInCommon,
                bothAgreed,
              })),
            ),
          ),
        ),
      ),
    );
    const since = new Date("2026-05-01T10:00:00Z");
    const shown = FRIEND_SHARE_SCOPES.flatMap((scope) =>
      [null, ...FRIEND_CHOICES].flatMap((choice) =>
        [-1, 0, 1].flatMap((ms) =>
          flags.map((clubSession) => ({
            scope,
            since: scope === "all" ? since : null,
            choice,
            startedAt: new Date(since.getTime() + ms),
            clubSession,
          })),
        ),
      ),
    );
    await t.db.withSystem("test", {}, async (tx) => {
      const kinds = await tx.execute<{ kind: string | null }>(sql`
        SELECT app.friendship_kind((f->'ages'->>0)::int, (f->'ages'->>1)::int,
          (f->>'protectedIdentity')::boolean, (f->>'byCode')::boolean,
          (f->>'teamInCommon')::boolean, (f->>'bothAgreed')::boolean) AS kind
        FROM jsonb_array_elements(${JSON.stringify(asked)}::jsonb) WITH ORDINALITY x(f, n) ORDER BY n`);
      expect(kinds.rows.map((r) => r.kind)).toEqual(asked.map(friendshipKind));
      const seen = await tx.execute<{ shown: boolean }>(sql`
        SELECT app.shown_to_friends(f->>'scope', (f->>'since')::timestamptz, f->>'choice',
          (f->>'startedAt')::timestamptz, (f->>'clubSession')::boolean) AS shown
        FROM jsonb_array_elements(${JSON.stringify(shown)}::jsonb) WITH ORDINALITY x(f, n) ORDER BY n`);
      expect(seen.rows.map((r) => r.shown)).toEqual(shown.map(shownToFriends));
    });
  });

  it("lets the same people in: the list has what the address of one opens", async () => {
    const x = await twoYoung();
    const changes: [string, () => Promise<unknown>, boolean][] = [
      ["as they are", () => Promise.resolve(), true],
      [
        "left out",
        () => ok(x.teen.id, "PUT", `/me/workouts/${x.own.id}/friends`, { choice: "left_out" }),
        false,
      ],
      [
        "shown again",
        () => ok(x.teen.id, "PUT", `/me/workouts/${x.own.id}/friends`, { choice: "default" }),
        true,
      ],
      [
        "protected",
        () => admin("UPDATE people SET protected_identity = true WHERE id = $1", [x.teen.id]),
        false,
      ],
      [
        "not protected",
        () => admin("UPDATE people SET protected_identity = false WHERE id = $1", [x.teen.id]),
        true,
      ],
      ["12 years", () => setAge(x.pal.id, 12), false],
      ["13 years", () => setAge(x.pal.id, 13), true],
      [
        "the team is archived",
        () => admin("UPDATE groups SET archived_at = now() WHERE id = $1", [x.groupId]),
        false,
      ],
    ];
    for (const [name, change, shown] of changes) {
      await change();
      expect(await feed(x.pal.id), name).toHaveLength(shown ? 1 : 0);
      const { statusCode } = await api(x.pal.id, "GET", `/friend-workouts/${x.ref}`);
      expect(statusCode, name).toBe(shown ? 200 : 404);
    }
  });
});
