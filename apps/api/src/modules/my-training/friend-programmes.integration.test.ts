// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes between friends (P3.38 part C, ADR 0100;
// docs/dpia-my-training.md, section 12, K1 to K7) through the HTTP API. The
// rules of friendship are asked at every request; the giver never learns what
// became of what they gave; under 18 no picture or film goes along.

import { sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { loadEnvFiles } from "@laganda/server-kit";
import { createKeyring, generateKeyBase64, parseMasterKeys } from "@laganda/server-kit/crypto";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import {
  FRIEND_PROGRAMMES_A_DAY,
  FRIEND_PROGRAMMES_AT_A_TIME,
  type FriendProgramme,
  type FriendProgrammeOffers,
  type FriendProgrammeReportDetail,
  type FriendProgrammeReportPage,
  type GivenToFriend,
  type GivenToFriendPage,
  type GivenToFriends,
  ON_BEHALF_OF_HEADER,
  type OpsFriendProgrammeReportDetail,
  type OpsFriendProgrammeReportPage,
  TRAINING_CONSENT_TEXT_VERSION,
  TRAINING_FRIENDS_TEXT_VERSION,
  type TrainingProgramme,
  type TrainingProgrammes,
  uuidv7,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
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

loadEnvFiles();
const s3 = {
  S3_ENDPOINT: process.env.S3_ENDPOINT,
  S3_REGION: process.env.S3_REGION ?? "garage",
  S3_BUCKET_FILES: process.env.S3_BUCKET_FILES ?? "laganda-files",
  S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
  S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
};
const storageConfig = objectStorageConfig(s3);
if (!storageConfig) throw new Error("S3_* must be set (pnpm dev:services)");
const storage = new ObjectStorage(storageConfig);

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;
let env: Record<string, string>;

beforeAll(async () => {
  t = await createTestDatabase();
  const keys = { masterKeys: `test:${generateKeyBase64()}`, blindIndexKey: generateKeyBase64() };
  s = createCoreServices(t.db, {
    storage,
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
    ...(s3 as Record<string, string>),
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
const status = async (personId: string, method: Method, url: string, body?: unknown) =>
  (await api(personId, method, url, body)).statusCode;
const admin = <R extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
) => t.query<R>("admin", text, values);

const TITLE = "Rehab för axeln";
const REASON = { reason: "bullying", note: "Se detta" };

const bornYearsAgo = (years: number, days = 0) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const setAge = (personId: string, years: number, days = 0) =>
  admin("UPDATE people SET birth_date = $2 WHERE id = $1", [personId, bornYearsAgo(years, days)]);

const content = (media: string[] = [], title = TITLE) => ({
  title,
  text: "Sex veckor.",
  sessions: [
    {
      id: uuidv7(),
      title: "Gym",
      form: "gym",
      week: 6,
      exercises: [
        {
          id: uuidv7(),
          name: "Axelrotation",
          text: "Långsamt",
          sets: [{ reps: 12 }],
          media: media.map((mediaId) => ({ mediaId, alt: "Så ser det ut" })),
        },
      ],
    },
  ],
});
/** A row as the worker leaves it, without the way there. */
async function media(personId: string, shows = "adult"): Promise<string> {
  const { rows } = await admin<{ id: string }>(
    `INSERT INTO training_media (id, person_id, kind, state, shows, content_type, size, width, height)
     VALUES (uuidv7(), $1, 'picture', 'ready', $2, 'image/webp', 1000, 1600, 900) RETURNING id`,
    [personId, shows],
  );
  return rows[0]!.id;
}
const mediaRow = async (id: string) =>
  (
    await admin<{ gone: boolean }>(
      "SELECT gone_at IS NOT NULL AS gone FROM training_media WHERE id = $1",
      [id],
    )
  ).rows[0] ?? null;

const agree = async (by: string) => {
  await ok(by, "PUT", "/me/training/consent", { textVersion: TRAINING_CONSENT_TEXT_VERSION });
  await ok(by, "PUT", "/me/training/friends/sharing", {
    scope: "none",
    textVersion: TRAINING_FRIENDS_TEXT_VERSION,
  });
};
const befriend = async (one: string, other: string) => {
  await ok(one, "POST", "/me/training/friends/questions", { personId: other });
  const { received } = await ok<{ received: { id: string; person: { personId: string } }[] }>(
    other,
    "GET",
    "/me/training/friends",
  );
  const { id } = received.find((q) => q.person.personId === one)!;
  await ok(other, "POST", `/me/training/friends/questions/${id}/answer`, { accept: true });
};

const write = (by: string, body: unknown = content()) =>
  ok<TrainingProgramme>(by, "POST", "/me/training-programmes", {
    clientId: uuidv7(),
    content: body,
  });
const rewrite = (by: string, p: TrainingProgramme, body: unknown) =>
  ok<TrainingProgramme>(by, "PUT", `/me/training-programmes/${p.id}`, {
    revision: p.revision,
    content: body,
  });
const giveUrl = (programmeId: string) => `/me/training-programmes/${programmeId}/friends`;
const giveAll = (by: string, programmeId: string, personIds: string[], clientId = uuidv7()) =>
  ok<GivenToFriends>(by, "POST", giveUrl(programmeId), { clientId, personIds });
const give = async (by: string, programmeId: string, personId: string, clientId?: string) =>
  (await giveAll(by, programmeId, [personId], clientId)).items[0]!;
const query = (personId?: string) => (personId ? `?personId=${personId}` : "");
const MINE = "/me/training/friend-programmes";
const offers = (by: string, personId?: string) =>
  ok<FriendProgrammeOffers>(by, "GET", `${MINE}${query(personId)}`);
const given = (by: string, personId?: string) =>
  ok<GivenToFriendPage>(by, "GET", `${MINE}/given${query(personId)}`);
const at = (id: string, rest = "") => `/friend-programmes/${id}${rest}`;
const read = (by: string, id: string) => ok<FriendProgramme>(by, "GET", at(id));
const add = (by: string, id: string, revision = 1) =>
  ok<TrainingProgramme>(by, "POST", at(id, "/add"), { revision });
const own = async (by: string, personId?: string) =>
  (await ok<TrainingProgrammes>(by, "GET", `/me/training-programmes${query(personId)}`)).items;
const open = (by: string, id: string) =>
  ok<TrainingProgramme>(by, "GET", `/me/training-programmes/${id}`);
/** So many days pass for this one. */
const older = (id: string, days: number) =>
  admin(
    `UPDATE friend_programmes SET offered_at = offered_at - make_interval(days => $2),
       created_at = created_at - make_interval(days => $2),
       taken_back_at = taken_back_at - make_interval(days => $2) WHERE id = $1`,
    [id, days],
  );
const cleanUp = () =>
  t.db.withSystem("test", {}, (tx) => tx.execute(sql`SELECT app.clean_up_training_friends()`));

interface World {
  club: BuiltClub;
  groupId: string;
  adult: BuiltPerson;
  mate: BuiltPerson;
  third: BuiltPerson;
  coach: BuiltPerson;
  parent: BuiltPerson;
  otherParent: BuiltPerson;
  /** `parent`'s, 15; `otherParent`'s, 14. */
  teen: { id: string };
  pal: { id: string };
}
async function world(): Promise<World> {
  const club = await buildClub(s);
  const group = await s.groups.createGroup(club.ctx, { name: "Blandat", kind: "team" });
  const p = {
    adult: await buildPerson(s),
    mate: await buildPerson(s),
    third: await buildPerson(s),
    coach: await buildPerson(s),
    parent: await buildPerson(s),
    otherParent: await buildPerson(s),
  };
  for (const { id } of [p.adult, p.mate, p.third, p.coach]) {
    await s.memberships.addMember(club.ctx, id);
    await setAge(id, 30);
    await s.memberships.addToGroup(club.ctx, group.id, id, "member");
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
  const pal = await addChild(p.otherParent, "Nora", 14);
  return { ...p, club, groupId: group.id, teen, pal };
}
/** Two adults who are friends; the first has written a programme with a picture. */
async function twoAdults() {
  const x = await world();
  for (const { id } of [x.adult, x.mate]) await agree(id);
  await befriend(x.adult.id, x.mate.id);
  const picture = await media(x.adult.id);
  const programme = await write(x.adult.id, content([picture]));
  return { ...x, picture, programme };
}
/** Two of 14 and 15 in the same team; the older has written one with a picture. */
async function twoYoung() {
  const x = await world();
  for (const { id } of [x.teen, x.pal]) await agree(id);
  await befriend(x.teen.id, x.pal.id);
  const picture = await media(x.teen.id, "nobody");
  const programme = await write(x.teen.id, content([picture]));
  return { ...x, picture, programme };
}
async function officerOf(x: World) {
  const officer = await buildPerson(s);
  await s.memberships.addMember(x.club.ctx, officer.id);
  await s.roles.assignRole(x.club.ctx, officer.id, "safeguarding_officer");
  return officer;
}

/** All that the giver can ask of it: every answer and refusal, times and all. */
async function giverSees(by: string, id: string, programmeId: string, guardian?: [string, string]) {
  const one = await api(by, "GET", at(id));
  // A picture's address is signed anew each time.
  const { media: shown, ...programme } = one.json<FriendProgramme>();
  return {
    status: one.statusCode,
    programme,
    media: shown.map((m) => ({ id: m.id, state: m.state })),
    list: await given(by),
    pictures: (await ok<{ items: { id: string }[] }>(by, "GET", "/me/training-media/given")).items
      .length,
    own: { ...(await open(by, programmeId)), media: [] },
    refusals: [
      await refusal(by, "POST", at(id, "/add"), { revision: 1 }),
      await refusal(by, "POST", at(id, "/put-aside")),
      await refusal(by, "POST", at(id, "/report"), REASON),
    ],
    guardian: guardian ? await given(guardian[0], guardian[1]) : null,
  };
}

describe("giving", () => {
  it("reaches several friends at once with a copy of one's own, and each only their own", async () => {
    const x = await twoAdults();
    await agree(x.third.id);
    await befriend(x.adult.id, x.third.id);
    const { items, mediaLeftOut } = await giveAll(x.adult.id, x.programme.id, [
      x.mate.id,
      x.third.id,
    ]);
    expect(mediaLeftOut).toBe(false);
    expect(items.map((i) => i.person.personId).sort()).toEqual([x.mate.id, x.third.id].sort());
    expect(items[0]).toMatchObject({ title: TITLE, sessions: 1, changedAt: null, newer: false });
    const [offer] = (await offers(x.mate.id)).items;
    expect(offer).toMatchObject({ title: TITLE, state: "new", person: { personId: x.adult.id } });
    const got = await read(x.mate.id, offer!.id);
    expect(got).toMatchObject({
      given: false,
      state: "new",
      canAnswer: true,
      canReport: true,
      canChange: false,
      media: [{ id: x.picture, state: "ready" }],
    });
    expect(got.content).toEqual(x.programme.content);
    // Neither of them knows of the other.
    expect(JSON.stringify([offer, got])).not.toContain(x.third.id);
    const other = items.find((i) => i.person.personId === x.third.id)!;
    expect(await refused(x.mate.id, "GET", at(other.id))).toBe(
      await refused(x.mate.id, "GET", at(uuidv7())),
    );
    const { rows } = await admin<{ payload: unknown }>(
      `SELECT payload FROM outbox.events WHERE type = 'friend_programme.given'
         AND payload->>'friendProgrammeId' = $1`,
      [offer!.id],
    );
    expect(rows).toEqual([{ payload: { friendProgrammeId: offer!.id } }]);
  });

  it("sent twice gives it once", async () => {
    const x = await twoAdults();
    const clientId = uuidv7();
    const first = await give(x.adult.id, x.programme.id, x.mate.id, clientId);
    expect(await give(x.adult.id, x.programme.id, x.mate.id, clientId)).toEqual(first);
    expect((await offers(x.mate.id)).items).toHaveLength(1);
    // And after it is taken back it is not given again by the same request.
    await ok(x.adult.id, "DELETE", at(first.id));
    expect((await giveAll(x.adult.id, x.programme.id, [x.mate.id], clientId)).items).toEqual([]);
  });

  it("refuses the whole, with one answer, when somebody is not a friend", async () => {
    const x = await twoAdults();
    await agree(x.third.id);
    const answers: unknown[] = [];
    const tried = async (personId: string) =>
      answers.push(
        await refusal(x.adult.id, "POST", giveUrl(x.programme.id), {
          clientId: uuidv7(),
          personIds: [x.mate.id, personId],
        }),
      );
    await tried(x.third.id); // never asked
    await ok(x.adult.id, "POST", "/me/training/friends/questions", { personId: x.third.id });
    await tried(x.third.id); // asked
    await tried(x.teen.id); // under 18
    await tried(x.adult.id); // oneself
    await tried(uuidv7()); // nobody
    expect(answers[0]).toMatchObject({ detail: "friend_programme_people", status: 409 });
    for (const a of answers) expect(a).toEqual(answers[0]);
    expect((await offers(x.mate.id)).items).toEqual([]);
  });

  it("is of what one wrote oneself, never a leader's or another friend's", async () => {
    const x = await twoAdults();
    const gift = await give(x.adult.id, x.programme.id, x.mate.id);
    const copy = await add(x.mate.id, gift.id);
    await agree(x.third.id);
    await befriend(x.mate.id, x.third.id);
    const body = () => ({ clientId: uuidv7(), personIds: [x.third.id] });
    expect(await refused(x.mate.id, "POST", giveUrl(copy.id), body())).toBe(
      "friend_programme_not_own",
    );
    // The database says the same, whoever asks it.
    const { rows } = await t.db.withActor(actor(x.mate.id), (tx) =>
      tx.execute<{ n: number }>(sql`
        SELECT app.give_friend_programmes(${copy.id}::uuid, 1, uuidv7(), false, ARRAY[uuidv7()],
          ARRAY(SELECT friendship_id FROM app.friends_to_give_to(
            ARRAY[${x.third.id}::uuid], uuidv7())), ARRAY['x'], ARRAY['x'], '{}') AS n`),
    );
    expect(rows[0]!.n).toBe(0);
    // Nor somebody else's.
    expect(await status(x.mate.id, "POST", giveUrl(x.programme.id), body())).toBe(404);
  });

  it("needs the second text: the first said that programmes are never shown", async () => {
    const x = await twoAdults();
    const body = { clientId: uuidv7(), personIds: [x.mate.id] };
    await admin("UPDATE training_friend_shares SET text_version = 1 WHERE person_id = $1", [
      x.adult.id,
    ]);
    expect(await refused(x.adult.id, "POST", giveUrl(x.programme.id), body)).toBe(
      "training_friends_text",
    );
    // The yes is taken also while nothing of one's training is shared.
    await agree(x.adult.id);
    // Whoever gets one has not given anything away, and needs no new yes.
    await admin("UPDATE training_friend_shares SET text_version = 1 WHERE person_id = $1", [
      x.mate.id,
    ]);
    await ok(x.adult.id, "POST", giveUrl(x.programme.id), body);
    const x2 = await world();
    await ok(x2.third.id, "PUT", "/me/training/consent", {
      textVersion: TRAINING_CONSENT_TEXT_VERSION,
    });
    const p = await write(x2.third.id);
    expect(await refused(x2.third.id, "POST", giveUrl(p.id), body)).toBe(
      "training_friends_consent",
    );
    expect(
      await refused(x2.third.id, "PUT", "/me/training/friends/sharing", {
        scope: "none",
        textVersion: 1,
      }),
    ).toBe("training_friends_text");
  });

  it("leaves out pictures and films under 18, and says so", async () => {
    const x = await twoYoung();
    const { items, mediaLeftOut } = await giveAll(x.teen.id, x.programme.id, [x.pal.id]);
    expect(mediaLeftOut).toBe(true);
    expect(items[0]).toMatchObject({ mediaLeftOut: true });
    const got = await read(x.pal.id, items[0]!.id);
    expect(got.media).toEqual([]);
    expect(got.content!.sessions[0]!.exercises[0]).toMatchObject({
      name: "Axelrotation",
      media: [],
    });
    expect(JSON.stringify(got)).not.toContain(x.picture);
    const copy = await add(x.pal.id, items[0]!.id);
    expect(copy.media).toEqual([]);
    // Nor when the database is asked to put one there.
    await t.db.withActor(actor(x.teen.id), (tx) =>
      tx.execute(sql`
        SELECT app.renew_friend_programme(${items[0]!.id}::uuid, 1, true, 'x', 'x',
          ARRAY[${x.picture}::uuid])`),
    );
    const { rows } = await admin(
      "SELECT 1 FROM training_media_uses WHERE friend_programme_id = $1",
      [items[0]!.id],
    );
    expect(rows).toEqual([]);
    // One without any has nothing left out.
    const plain = await write(x.teen.id);
    expect((await giveAll(x.teen.id, plain.id, [x.pal.id])).mediaLeftOut).toBe(false);
  });

  it("leaves out an adult's picture of a person from before they were 18", async () => {
    const x = await twoAdults();
    await setAge(x.adult.id, 18, -10);
    const [old, thing] = [await media(x.adult.id), await media(x.adult.id, "nobody")];
    await admin(
      "UPDATE training_media SET created_at = now() - interval '1 year' WHERE id = ANY ($1)",
      [[old, thing]],
    );
    const p = await write(x.adult.id, content([old, thing]));
    const { items, mediaLeftOut } = await giveAll(x.adult.id, p.id, [x.mate.id]);
    expect(mediaLeftOut).toBe(true);
    expect((await read(x.mate.id, items[0]!.id)).media.map((m) => m.id)).toEqual([thing]);
  });
});

describe("what the giver sees", () => {
  it("is the same whether it is unanswered, put aside, added, deleted, reported or removed", async () => {
    for (const young of [false, true]) {
      const x = young ? await twoYoung() : await twoAdults();
      const [giver, friend] = young ? [x.teen.id, x.pal.id] : [x.adult.id, x.mate.id];
      const guardian = young ? ([x.parent.id, x.teen.id] as [string, string]) : undefined;
      const { id } = await give(giver, x.programme.id, friend);
      const look = () => giverSees(giver, id, x.programme.id, guardian);
      const before = await look();
      expect(before).toMatchObject({
        status: 200,
        programme: { given: true, state: null, programmeId: null, newer: false, canChange: true },
        pictures: young ? 0 : 1,
      });
      await ok(friend, "POST", at(id, "/put-aside"));
      expect(await look(), "put aside").toEqual(before);
      const copy = await add(friend, id);
      expect(await look(), "added").toEqual(before);
      await ok(friend, "DELETE", `/me/training-programmes/${copy.id}`);
      expect(await look(), "deleted").toEqual(before);
      await add(friend, id);
      await ok(friend, "POST", at(id, "/report"), REASON);
      expect(await look(), "reported").toEqual(before);
      const judge = young ? await officerOf(x) : await buildPerson(s);
      if (!young) await addOperator(t, judge.id);
      const list = young
        ? `/clubs/${x.club.id}/safeguarding/friend-programmes`
        : "/ops/training-friends/programme-reports";
      const page = await ok<OpsFriendProgrammeReportPage>(judge.id, "GET", list);
      await ok(judge.id, "POST", `${list}/${page.items[0]!.id}/close`, {
        outcome: "programme_removed",
      });
      expect(await look(), "removed").toEqual(before);
      expect((await offers(friend)).items).toEqual([]);
      expect(await own(friend)).toEqual([]);
      // Giving the newest version works as ever, and gives the friend nothing.
      await rewrite(giver, await open(giver, x.programme.id), content([], "Nyare"));
      expect(await ok(giver, "POST", at(id, "/newest"))).toMatchObject({ title: "Nyare" });
      expect(await read(giver, id)).toMatchObject({ content: { title: "Nyare" }, revision: 2 });
      expect((await offers(friend)).items).toEqual([]);
      expect(await status(friend, "GET", at(id))).toBe(404);
      // Nothing about it is sent to the giver, and taking it back works as ever.
      const { rows } = await admin(
        "SELECT 1 FROM outbox.events WHERE type LIKE 'friend_programme.%' AND payload::text LIKE '%' || $1 || '%'",
        [giver],
      );
      expect(rows).toEqual([]);
      await ok(giver, "DELETE", at(id));
      expect((await given(giver)).items).toEqual([]);
    }
  });

  it("does not follow from the limit of ten at a time either", async () => {
    const x = await twoAdults();
    const ids: string[] = [];
    for (let i = 0; i < FRIEND_PROGRAMMES_AT_A_TIME; i++) {
      const { id } = await give(x.adult.id, x.programme.id, x.mate.id);
      ids.push(id);
      await older(id, 2);
    }
    const next = async () => {
      const res = await api(x.adult.id, "POST", giveUrl(x.programme.id), {
        clientId: uuidv7(),
        personIds: [x.mate.id],
      });
      return res.statusCode < 300 ? "given" : res.json<{ detail: string }>().detail;
    };
    expect(await next()).toBe("friend_programmes_full");
    // Added, put aside, reported: the place is not free.
    await add(x.mate.id, ids[0]!);
    await ok(x.mate.id, "POST", at(ids[1]!, "/put-aside"));
    await ok(x.mate.id, "POST", at(ids[2]!, "/report"), REASON);
    expect(await next()).toBe("friend_programmes_full");
    // What the giver does themselves frees one, and so does the time.
    await ok(x.adult.id, "DELETE", at(ids[3]!));
    expect(await next()).toBe("given");
    expect(await next()).toBe("friend_programmes_full");
    await older(ids[4]!, 29);
    expect(await next()).toBe("given");
    // Another friend has their own ten.
    await agree(x.third.id);
    await befriend(x.adult.id, x.third.id);
    await give(x.adult.id, x.programme.id, x.third.id);
  });

  it("is refused after ten a day, also with those that were taken back", async () => {
    const x = await twoAdults();
    await agree(x.third.id);
    await befriend(x.adult.id, x.third.id);
    const both = [x.mate.id, x.third.id];
    for (let i = 0; i < FRIEND_PROGRAMMES_A_DAY / 2; i++) {
      const { items } = await giveAll(x.adult.id, x.programme.id, both);
      if (i === 0) await add(x.mate.id, items.find((g) => g.person.personId === x.mate.id)!.id);
      for (const { id } of items) await ok(x.adult.id, "DELETE", at(id));
    }
    const once = { clientId: uuidv7(), personIds: [x.mate.id] };
    const url = giveUrl(x.programme.id);
    expect(await refusal(x.adult.id, "POST", url, once)).toMatchObject({
      status: 429,
      detail: "friend_programmes_limit",
    });
    await admin(`UPDATE friend_programmes g SET offered_at = offered_at - interval '1 day'
      FROM training_friendships f WHERE f.id = g.friendship_id
        AND '${x.adult.id}' IN (f.asked_by_person_id, f.asked_person_id)`);
    await ok(x.adult.id, "POST", url, once);
  });

  it("two at the same time do not pass the limit together", async () => {
    const x = await twoAdults();
    const many = await Promise.all(
      Array.from({ length: FRIEND_PROGRAMMES_A_DAY + 4 }, () =>
        api(x.adult.id, "POST", giveUrl(x.programme.id), {
          clientId: uuidv7(),
          personIds: [x.mate.id],
        }),
      ),
    );
    expect(many.filter((r) => r.statusCode === 200)).toHaveLength(FRIEND_PROGRAMMES_A_DAY);
  });
});

describe("the friend", () => {
  it("adds it as a copy that never changes by itself, and is told of a newer version", async () => {
    const x = await twoAdults();
    const { id } = await give(x.adult.id, x.programme.id, x.mate.id);
    const copy = await add(x.mate.id, id);
    expect(copy).toMatchObject({
      content: { title: TITLE },
      given: null,
      fromFriend: { person: { personId: x.adult.id }, friendProgrammeId: id, newer: false },
      media: [{ id: x.picture }],
    });
    expect((await offers(x.mate.id)).items).toEqual([]);
    expect(await add(x.mate.id, id)).toMatchObject({ id: copy.id });
    expect(await read(x.mate.id, id)).toMatchObject({ state: "added", programmeId: copy.id });
    // It is not theirs to change.
    expect(
      await status(x.mate.id, "PUT", `/me/training-programmes/${copy.id}`, {
        revision: copy.revision,
        content: content(),
      }),
    ).toBeGreaterThanOrEqual(400);
    // The giver changes their own: nothing happens until they give it.
    const changed = await rewrite(x.adult.id, x.programme, content([x.picture], "Version två"));
    expect((await given(x.adult.id)).items).toMatchObject([{ newer: true, title: TITLE }]);
    expect((await open(x.mate.id, copy.id)).fromFriend!.newer).toBe(false);
    const line = await ok<GivenToFriend>(x.adult.id, "POST", at(id, "/newest"));
    expect(line).toMatchObject({ newer: false, title: "Version två" });
    expect(line.changedAt).not.toBeNull();
    // Said twice, or nothing changed: the same.
    expect(await ok(x.adult.id, "POST", at(id, "/newest"))).toEqual(line);
    expect(await open(x.mate.id, copy.id)).toMatchObject({
      content: { title: TITLE },
      media: [{ id: x.picture }],
      fromFriend: { newer: true },
    });
    expect((await own(x.mate.id))[0]).toMatchObject({ fromFriend: { newer: true } });
    // The version that was read, not another.
    expect(await refused(x.mate.id, "POST", at(id, "/add"), { revision: 1 })).toBe(
      "friend_programme_changed",
    );
    expect(await add(x.mate.id, id, 2)).toMatchObject({
      id: copy.id,
      content: { title: "Version två" },
      fromFriend: { newer: false },
    });
    // With its source gone there is no newer one; what was given stands.
    await ok(x.adult.id, "DELETE", `/me/training-programmes/${changed.id}`);
    expect(await refused(x.adult.id, "POST", at(id, "/newest"))).toBe(
      "friend_programme_source_gone",
    );
    expect((await given(x.adult.id)).items).toMatchObject([{ programmeId: null, newer: false }]);
    expect(await open(x.mate.id, copy.id)).toMatchObject({ content: { title: "Version två" } });
  });

  it('"Inte nu" keeps it until it goes, and a deleted copy can be added again', async () => {
    const x = await twoAdults();
    const { id } = await give(x.adult.id, x.programme.id, x.mate.id);
    await ok(x.mate.id, "POST", at(id, "/put-aside"));
    expect((await offers(x.mate.id)).items).toMatchObject([{ id, state: "put_aside" }]);
    const copy = await add(x.mate.id, id);
    await ok(x.mate.id, "DELETE", `/me/training-programmes/${copy.id}`);
    expect((await offers(x.mate.id)).items).toMatchObject([{ id, state: "put_aside" }]);
    expect((await add(x.mate.id, id)).id).not.toBe(copy.id);
  });

  it("keeps the text when it is taken back, without the name, the pictures and the films", async () => {
    const x = await twoAdults();
    const { id } = await give(x.adult.id, x.programme.id, x.mate.id);
    const waits = await give(x.adult.id, x.programme.id, x.mate.id);
    const copy = await add(x.mate.id, id);
    for (const g of [id, waits.id]) await ok(x.adult.id, "DELETE", at(g));
    expect((await offers(x.mate.id)).items).toEqual([]);
    expect(await status(x.mate.id, "GET", at(waits.id))).toBe(404);
    expect(await status(x.adult.id, "GET", at(id))).toBe(404);
    const kept = await open(x.mate.id, copy.id);
    expect(kept).toMatchObject({
      content: { title: TITLE },
      media: [],
      fromFriend: { person: null, newer: false, friendProgrammeId: id },
    });
    expect(JSON.stringify(kept)).not.toContain(x.adult.id);
    // The picture is the giver's still.
    expect(await mediaRow(x.picture)).toEqual({ gone: false });
  });

  it("no longer has a picture that the giver deletes", async () => {
    const x = await twoAdults();
    const { id } = await give(x.adult.id, x.programme.id, x.mate.id);
    const copy = await add(x.mate.id, id);
    await ok(x.adult.id, "DELETE", `/me/training-media/${x.picture}`);
    expect((await open(x.mate.id, copy.id)).media).toEqual([]);
    expect(await mediaRow(x.picture)).toBeNull();
  });
});

describe("nobody else", () => {
  it("reads, answers, reports or changes it", async () => {
    const x = await twoYoung();
    const { id } = await give(x.teen.id, x.programme.id, x.pal.id);
    const operator = await buildPerson(s);
    await addOperator(t, operator.id);
    const officer = await officerOf(x);
    await agree(x.adult.id);
    for (const by of [x.adult.id, x.coach.id, x.club.manager.id, officer.id, operator.id]) {
      for (const [method, url, body] of [
        ["GET", at(id)],
        ["POST", at(id, "/add"), { revision: 1 }],
        ["POST", at(id, "/put-aside")],
        ["POST", at(id, "/report"), REASON],
        ["POST", at(id, "/newest")],
        ["DELETE", at(id)],
        ["GET", `${MINE}?personId=${x.pal.id}`],
        ["GET", `${MINE}/given?personId=${x.teen.id}`],
      ] as const) {
        expect(await status(by, method, url, body), `${method} ${url}`).toBe(404);
      }
    }
    // The tables say nothing to anybody, not even to the two.
    for (const by of [x.teen.id, x.pal.id, operator.id]) {
      const { rows } = await t.db.withActor(actor(by), (tx) =>
        tx.execute(sql`SELECT id FROM public.friend_programmes
          UNION ALL SELECT id FROM public.friend_programme_reports WHERE club_id IS NOT NULL`),
      );
      expect(rows).toEqual([]);
    }
  });

  it("finds the addresses while the function is off; a copy stays, without where it came from", async () => {
    const x = await twoAdults();
    const { id } = await give(x.adult.id, x.programme.id, x.mate.id);
    const copy = await add(x.mate.id, id);
    const judge = await buildPerson(s);
    await addOperator(t, judge.id);
    const officer = await officerOf(x);
    const off = await createTestApp({ ...env, FEATURE_TRAINING_FRIENDS: "false" });
    try {
      const club = `/clubs/${x.club.id}/safeguarding/friend-programmes`;
      const ops = "/ops/training-friends/programme-reports";
      const close = { outcome: "no_action" };
      for (const [by, method, url, body] of [
        [x.adult.id, "POST", giveUrl(x.programme.id), { clientId: id, personIds: [x.mate.id] }],
        [x.adult.id, "GET", `${MINE}/given`],
        [x.adult.id, "GET", at(id)],
        [x.adult.id, "POST", at(id, "/newest")],
        [x.adult.id, "DELETE", at(id)],
        [x.mate.id, "GET", MINE],
        [x.mate.id, "POST", at(id, "/add"), { revision: 1 }],
        [x.mate.id, "POST", at(id, "/put-aside")],
        [x.mate.id, "POST", at(id, "/report"), REASON],
        [officer.id, "GET", club],
        [officer.id, "GET", `${club}/${id}`],
        [officer.id, "POST", `${club}/${id}/close`, close],
        [judge.id, "GET", ops],
        [judge.id, "GET", `${ops}/${id}`],
        [judge.id, "POST", `${ops}/${id}/close`, close],
      ] as [string, Method, string, unknown?][]) {
        const res = await api(by, method, url, body, { on: off });
        expect(res.statusCode, `${method} ${url}`).toBe(404);
      }
      const url = `/me/training-programmes/${copy.id}`;
      const kept: unknown = (await api(x.mate.id, "GET", url, undefined, { on: off })).json();
      expect(kept).toMatchObject({
        content: { title: TITLE },
        media: [],
        fromFriend: { person: null, friendProgrammeId: null },
      });
    } finally {
      await off.close();
    }
  });
});

describe("guardians", () => {
  it("of 13–17 read what is given and got, on both sides, and only read and report", async () => {
    const x = await twoYoung();
    const { id } = await give(x.teen.id, x.programme.id, x.pal.id);
    expect(await given(x.parent.id, x.teen.id)).toMatchObject({
      canChange: false,
      items: [{ id, title: TITLE, programmeId: null, person: { personId: x.pal.id } }],
    });
    expect(await offers(x.otherParent.id, x.pal.id)).toMatchObject({
      canAnswer: false,
      items: [{ id, title: TITLE, person: { personId: x.teen.id } }],
    });
    // The whole text, while the giver's own is only "own programme" to the guardian.
    expect(await read(x.parent.id, id)).toMatchObject({
      personId: x.teen.id,
      given: true,
      content: { title: TITLE },
      canChange: false,
      canReport: false,
    });
    expect(await read(x.otherParent.id, id)).toMatchObject({
      personId: x.pal.id,
      given: false,
      content: { title: TITLE },
      canAnswer: false,
      canReport: true,
    });
    expect((await own(x.parent.id, x.teen.id))[0]!.title).toBeNull();
    // After it is added they read the copy, whole.
    const copy = await add(x.pal.id, id);
    expect((await own(x.otherParent.id, x.pal.id))[0]).toMatchObject({
      title: TITLE,
      fromFriend: { person: { personId: x.teen.id } },
    });
    expect(await open(x.otherParent.id, copy.id)).toMatchObject({ content: { title: TITLE } });
    // They change nothing, also when they act for the child.
    for (const [by, child, method, url, body] of [
      [x.parent.id, x.teen.id, "POST", at(id, "/newest")],
      [x.parent.id, x.teen.id, "DELETE", at(id)],
      [x.otherParent.id, x.pal.id, "POST", at(id, "/add"), { revision: 1 }],
      [x.otherParent.id, x.pal.id, "POST", at(id, "/put-aside")],
      [
        x.parent.id,
        x.teen.id,
        "POST",
        giveUrl(x.programme.id),
        { clientId: uuidv7(), personIds: [x.pal.id] },
      ],
    ] as [string, string, Method, string, unknown?][]) {
      expect(await status(by, method, url, body), `${method} ${url}`).toBeGreaterThanOrEqual(403);
      const acting = await api(by, method, url, body, { onBehalfOf: child });
      expect(acting.statusCode, `for the child: ${method} ${url}`).toBeGreaterThanOrEqual(403);
    }
    // Not each other's child's list, and nothing once the child is grown up.
    expect(await status(x.parent.id, "GET", `${MINE}?personId=${x.pal.id}`)).toBe(404);
    expect(await status(x.otherParent.id, "GET", `${MINE}/given?personId=${x.teen.id}`)).toBe(404);
    await setAge(x.pal.id, 18, -1);
    for (const by of [x.parent.id, x.otherParent.id]) {
      expect(await status(by, "GET", at(id))).toBe(404);
    }
    expect(await status(x.otherParent.id, "GET", `/me/training-programmes/${copy.id}`)).toBe(404);
  });
});

describe("the friendship", () => {
  it("is asked at every request: a rule that no longer holds closes it at once", async () => {
    const x = await twoYoung();
    const { id } = await give(x.teen.id, x.programme.id, x.pal.id);
    const again = { clientId: uuidv7(), personIds: [x.pal.id] };
    const waits = await give(x.teen.id, x.programme.id, x.pal.id, again.clientId);
    const copy = await add(x.pal.id, id);
    const protect = (on: boolean) =>
      admin("UPDATE people SET protected_identity = $2 WHERE id = $1", [x.teen.id, on]);
    const archive = (on: boolean) =>
      admin(`UPDATE groups SET archived_at = ${on ? "now()" : "NULL"} WHERE id = '${x.groupId}'`);
    for (const [name, change, holds] of [
      ["as they are", () => Promise.resolve(), true],
      ["protected", () => protect(true), false],
      ["not protected", () => protect(false), true],
      ["12 years", () => setAge(x.pal.id, 12), false],
      ["13 years", () => setAge(x.pal.id, 13), true],
      ["the team is archived", () => archive(true), false],
      ["and is back", () => archive(false), true],
      ["18 years", () => setAge(x.teen.id, 18, -1), false],
    ] as [string, () => Promise<unknown>, boolean][]) {
      await change();
      // The lists and the address of one agree, on both sides.
      const lists = [(await given(x.teen.id)).items.length];
      if (name !== "12 years") lists.push((await offers(x.pal.id)).items.length);
      expect(lists, name).toEqual(name === "12 years" ? [0] : holds ? [2, 1] : [0, 0]);
      const wanted = holds ? 200 : 404;
      expect(await status(x.teen.id, "GET", at(waits.id)), name).toBe(wanted);
      expect(await status(x.pal.id, "GET", at(waits.id)), name).toBe(wanted);
      expect(await status(x.teen.id, "POST", giveUrl(x.programme.id), again), name).toBe(
        holds ? 200 : 409,
      );
      if (!holds) {
        for (const [by, method, url, body] of [
          [x.pal.id, "POST", at(waits.id, "/add"), { revision: 1 }],
          [x.pal.id, "POST", at(id, "/report"), REASON],
          [x.teen.id, "POST", at(id, "/newest")],
          [x.teen.id, "DELETE", at(id)],
        ] as [string, Method, string, unknown?][]) {
          expect(await status(by, method, url, body), `${name}: ${method} ${url}`).toBe(404);
        }
      }
    }
    // The copy stays with whoever added it, without the name.
    expect(await open(x.pal.id, copy.id)).toMatchObject({
      content: { title: TITLE },
      fromFriend: { person: null, friendProgrammeId: null },
    });
  });

  it("ended, by either or by a consent taken back, takes the offers and leaves the copy bare", async () => {
    for (const end of ["friend", "sharing", "consent", "giver erased"] as const) {
      const x = await twoAdults();
      const { id } = await give(x.adult.id, x.programme.id, x.mate.id);
      const waits = await give(x.adult.id, x.programme.id, x.mate.id);
      const copy = await add(x.mate.id, id);
      if (end === "friend") await ok(x.mate.id, "DELETE", `/me/training/friends/${x.adult.id}`);
      if (end === "sharing") await ok(x.adult.id, "DELETE", "/me/training/friends/sharing");
      if (end === "consent") await ok(x.adult.id, "DELETE", "/me/training/consent");
      if (end === "giver erased") {
        await admin("SELECT privacy.erase_person_workouts($1)", [x.adult.id]);
      }
      expect((await offers(x.mate.id)).items, end).toEqual([]);
      expect(await status(x.mate.id, "GET", at(waits.id)), end).toBe(404);
      const kept = await open(x.mate.id, copy.id);
      expect(kept, end).toMatchObject({
        content: { title: TITLE },
        media: [],
        fromFriend: { person: null, friendProgrammeId: null, newer: false },
      });
      expect(JSON.stringify(kept)).not.toContain(x.adult.id);
      const { rows } = await admin(
        `SELECT id FROM friend_programmes WHERE id = ANY ($1)
         UNION ALL SELECT id FROM training_media_uses WHERE friend_programme_id = ANY ($1)`,
        [[id, waits.id]],
      );
      expect(rows, end).toEqual([]);
      // The picture stays with its owner, or is gone with them.
      expect(await mediaRow(x.picture), end).toEqual(
        end === "friend" || end === "sharing" ? { gone: false } : null,
      );
      if (end === "giver erased") {
        const { rows: past } = await admin(
          `SELECT table_name FROM history.record_changes
           WHERE table_name IN ('public.friend_programmes', 'public.training_programmes')
             AND (new_values::text LIKE '%' || $1 || '%' OR old_values::text LIKE '%' || $1 || '%')`,
          [x.adult.id],
        );
        expect(past).toEqual([]);
      }
    }
  });

  it("the friend erased or without the consent has no copy left; the giver's line goes with the friend", async () => {
    for (const how of ["consent", "erased"]) {
      const x = await twoAdults();
      const { id } = await give(x.adult.id, x.programme.id, x.mate.id);
      await add(x.mate.id, id);
      if (how === "consent") await ok(x.mate.id, "DELETE", "/me/training/consent");
      else await admin("SELECT privacy.erase_person_workouts($1)", [x.mate.id]);
      const { rows } = await admin("SELECT 1 FROM training_programmes WHERE person_id = $1", [
        x.mate.id,
      ]);
      expect(rows, how).toEqual([]);
      expect((await given(x.adult.id)).items, how).toEqual([]);
      expect(await open(x.adult.id, x.programme.id)).toMatchObject({ content: { title: TITLE } });
    }
  });

  it("follows somebody who is merged, on both sides, and back again", async () => {
    const x = await twoAdults();
    const { id } = await give(x.adult.id, x.programme.id, x.mate.id);
    const back = await write(x.mate.id);
    const other = await give(x.mate.id, back.id, x.adult.id);
    const copy = await add(x.adult.id, other.id);
    const kept = await buildPerson(s, {
      givenName: x.adult.givenName,
      familyName: x.adult.familyName,
    });
    await setAge(kept.id, 30);
    await s.memberships.addMember(x.club.ctx, kept.id);
    await admin("DELETE FROM accounts WHERE person_id = $1", [x.adult.id]);
    const merge = await s.merge.merge(x.club.ctx, kept.id, x.adult.id);
    expect((await given(kept.id)).items).toMatchObject([{ id, programmeId: x.programme.id }]);
    expect((await offers(x.mate.id)).items).toMatchObject([{ id, person: { personId: kept.id } }]);
    expect((await given(x.mate.id)).items).toMatchObject([{ person: { personId: kept.id } }]);
    expect((await open(kept.id, copy.id)).fromFriend).toMatchObject({
      person: { personId: x.mate.id },
      friendProgrammeId: other.id,
    });
    await s.merge.undo(x.club.ctx, merge.id);
    expect((await given(x.adult.id)).items).toMatchObject([{ id }]);
    expect((await offers(x.mate.id)).items).toMatchObject([
      { id, person: { personId: x.adult.id } },
    ]);
  });
});

describe("reports", () => {
  const clubList = (clubId: string) => `/clubs/${clubId}/safeguarding/friend-programmes`;
  const OPS = "/ops/training-friends/programme-reports";

  it("under 18 hide it at once and go to the club's officers, who read the programme", async () => {
    const x = await twoYoung();
    const { id } = await give(x.teen.id, x.programme.id, x.pal.id);
    const copy = await add(x.pal.id, id);
    // The giver does not report their own, nor does their guardian.
    for (const by of [x.teen.id, x.parent.id]) {
      expect(await status(by, "POST", at(id, "/report"), REASON)).toBe(403);
    }
    await ok(x.otherParent.id, "POST", at(id, "/report"), REASON);
    // Once more, by either: the same answer, and one report.
    await ok(x.otherParent.id, "POST", at(id, "/report"), REASON);
    await ok(x.pal.id, "POST", at(id, "/report"), REASON);
    // Hidden for the friend, the copy too, and for the guardian.
    for (const by of [x.pal.id, x.otherParent.id]) {
      expect(await status(by, "GET", at(id))).toBeGreaterThanOrEqual(403);
      expect(await status(by, "GET", `/me/training-programmes/${copy.id}`)).toBe(404);
    }
    expect(await own(x.pal.id)).toEqual([]);
    const officer = await officerOf(x);
    const url = clubList(x.club.id);
    const { items } = await ok<FriendProgrammeReportPage>(officer.id, "GET", url);
    expect(items).toMatchObject([
      {
        ...REASON,
        status: "open",
        reported: { id: x.teen.id },
      },
    ]);
    const one = `${url}/${items[0]!.id}`;
    expect(await ok<FriendProgrammeReportDetail>(officer.id, "GET", one)).toMatchObject({
      content: { title: TITLE, sessions: [{ title: "Gym" }] },
      media: [],
    });
    const { rows } = await admin(
      "SELECT payload FROM outbox.events WHERE type = 'friend_programme.reported' AND payload->>'reportId' = $1",
      [items[0]!.id],
    );
    expect(rows).toEqual([{ payload: { reportId: items[0]!.id, clubId: x.club.id } }]);
    const operator = await buildPerson(s);
    await addOperator(t, operator.id);
    for (const by of [x.coach.id, x.club.manager.id, operator.id, x.pal.id]) {
      for (const address of [url, one]) {
        expect(await status(by, "GET", address)).toBeGreaterThanOrEqual(403);
      }
      expect(await status(by, "POST", `${one}/close`, { outcome: "no_action" })).toBeGreaterThan(
        402,
      );
    }
    expect(await status(operator.id, "GET", `${OPS}/${items[0]!.id}`)).toBe(404);
    // Not wrong: shown again, and the same person does not hide this version once more.
    await ok(officer.id, "POST", `${one}/close`, { outcome: "no_action" });
    expect(await refused(officer.id, "POST", `${one}/close`, { outcome: "no_action" })).toBe(
      "chat_report_closed",
    );
    expect(await open(x.pal.id, copy.id)).toMatchObject({ content: { title: TITLE } });
    await ok(x.otherParent.id, "POST", at(id, "/report"), REASON);
    expect(await status(x.pal.id, "GET", at(id))).toBe(200);
    // Somebody else may.
    await ok(x.pal.id, "POST", at(id, "/report"), REASON);
    const [again] = (await ok<FriendProgrammeReportPage>(officer.id, "GET", url)).items;
    await ok(officer.id, "POST", `${url}/${again!.id}/close`, { outcome: "programme_removed" });
    expect(await own(x.pal.id)).toEqual([]);
    expect((await offers(x.pal.id)).items).toEqual([]);
  });

  it("between adults go to those who moderate, who are not told by whom", async () => {
    const x = await twoAdults();
    const { id } = await give(x.adult.id, x.programme.id, x.mate.id);
    await ok(x.mate.id, "POST", at(id, "/report"), REASON);
    const judge = await buildPerson(s);
    for (const o of [judge, x.adult]) await addOperator(t, o.id);
    const listOf = async (by: string) =>
      (await ok<OpsFriendProgrammeReportPage>(by, "GET", OPS)).items.filter(
        (r) => r.giver?.personId === x.adult.id,
      );
    const [report] = await listOf(judge.id);
    const one = `${OPS}/${report!.id}`;
    const whole = await ok<OpsFriendProgrammeReportDetail>(judge.id, "GET", one);
    expect(whole).toMatchObject({ content: { title: TITLE }, media: [{ id: x.picture }] });
    expect(JSON.stringify([report, whole])).not.toContain(x.mate.id);
    // The one it is about moderates too, and finds nothing.
    expect(await listOf(x.adult.id)).toEqual([]);
    expect(await status(x.adult.id, "GET", one)).toBe(404);
    expect(await status(x.adult.id, "POST", `${one}/close`, { outcome: "no_action" })).toBe(404);
    const officer = await officerOf(x);
    expect(await status(officer.id, "GET", OPS)).toBe(403);
    expect(await status(officer.id, "GET", `${clubList(x.club.id)}/${report!.id}`)).toBe(404);
    // The giver deletes the picture: gone for them, while whoever judges sees it.
    await ok(x.adult.id, "DELETE", `/me/training-media/${x.picture}`);
    expect(await status(x.adult.id, "GET", `/me/training-media/${x.picture}`)).toBe(404);
    expect((await open(x.adult.id, x.programme.id)).media).toEqual([]);
    expect(await mediaRow(x.picture)).toEqual({ gone: true });
    expect(
      (await ok<OpsFriendProgrammeReportDetail>(judge.id, "GET", one)).media.map((m) => m.id),
    ).toEqual([x.picture]);
    await ok(judge.id, "POST", `${one}/close`, { outcome: "no_action" });
    expect(await mediaRow(x.picture)).toBeNull();
    const { rows } = await admin(
      "SELECT 1 FROM ops.operator_actions WHERE action = 'friend_programme.report_closed' AND resource_id = $1",
      [report!.id],
    );
    expect(rows).toHaveLength(1);
  });

  it("are possible for a copy after it was taken back, and of the version that was added", async () => {
    const x = await twoAdults();
    const { id } = await give(x.adult.id, x.programme.id, x.mate.id);
    const copy = await add(x.mate.id, id);
    await rewrite(x.adult.id, x.programme, content([], "Nyare"));
    await ok(x.adult.id, "POST", at(id, "/newest"));
    await ok(x.mate.id, "POST", at(id, "/report"), { ...REASON, copy: true });
    const judge = await buildPerson(s);
    await addOperator(t, judge.id);
    const latest = async () => {
      const [r] = (await ok<OpsFriendProgrammeReportPage>(judge.id, "GET", OPS)).items;
      return ok<OpsFriendProgrammeReportDetail>(judge.id, "GET", `${OPS}/${r!.id}`);
    };
    const first = await latest();
    expect(first.content.title).toBe(TITLE);
    await ok(judge.id, "POST", `${OPS}/${first.id}/close`, { outcome: "no_action" });
    await ok(x.adult.id, "DELETE", at(id));
    await older(id, 3);
    await cleanUp();
    // Judged as harmless before: still open to another reason only as another version.
    await admin("DELETE FROM friend_programme_reports WHERE origin_id = $1", [id]);
    await ok(x.mate.id, "POST", at(id, "/report"), REASON);
    expect(await status(x.mate.id, "GET", `/me/training-programmes/${copy.id}`)).toBe(404);
    expect((await latest()).content.title).toBe(TITLE);
    await ok(judge.id, "POST", `${OPS}/${(await latest()).id}/close`, { outcome: "referred" });
    expect(await own(x.mate.id)).toEqual([]);
  });

  it("are not shown to the officer they are about, and are gone 12 months after they closed", async () => {
    const x = await twoYoung();
    const { id } = await give(x.teen.id, x.programme.id, x.pal.id);
    await ok(x.pal.id, "POST", at(id, "/report"), REASON);
    const officer = await officerOf(x);
    const url = clubList(x.club.id);
    const [report] = (await ok<FriendProgrammeReportPage>(officer.id, "GET", url)).items;
    await admin("UPDATE friend_programme_reports SET reported_person_id = $2 WHERE id = $1", [
      report!.id,
      officer.id,
    ]);
    expect((await ok<FriendProgrammeReportPage>(officer.id, "GET", url)).items).toEqual([]);
    expect(await status(officer.id, "GET", `${url}/${report!.id}`)).toBe(404);
    const left = async () =>
      (await admin("SELECT 1 FROM friend_programme_reports WHERE id = $1", [report!.id])).rows
        .length;
    await admin(
      `UPDATE friend_programme_reports SET status = 'closed', outcome = 'no_action',
         closed_at = now() - interval '11 months' WHERE id = $1`,
      [report!.id],
    );
    await cleanUp();
    expect(await left()).toBe(1);
    await admin(
      "UPDATE friend_programme_reports SET closed_at = now() - interval '12 months 1 day' WHERE id = $1",
      [report!.id],
    );
    await cleanUp();
    expect(await left()).toBe(0);
  });
});

describe("the time", () => {
  it("takes the text after 30 days, added or not, and what was taken back after a day", async () => {
    const x = await twoAdults();
    const [added, waits, back] = [
      await give(x.adult.id, x.programme.id, x.mate.id),
      await give(x.adult.id, x.programme.id, x.mate.id),
      await give(x.adult.id, x.programme.id, x.mate.id),
    ];
    const copy = await add(x.mate.id, added.id);
    await ok(x.adult.id, "DELETE", at(back.id));
    const stored = async (id: string) =>
      (
        await admin<{ text: boolean }>(
          "SELECT sealed IS NOT NULL AS text FROM friend_programmes WHERE id = $1",
          [id],
        )
      ).rows[0]?.text ?? null;
    await cleanUp();
    expect([await stored(added.id), await stored(waits.id), await stored(back.id)]).toEqual([
      true,
      true,
      false,
    ]);
    for (const { id } of [added, waits, back]) await older(id, 30);
    // Before the job has been, already.
    expect((await offers(x.mate.id)).items).toEqual([]);
    expect(await status(x.mate.id, "GET", at(waits.id))).toBe(404);
    await cleanUp();
    expect([await stored(added.id), await stored(waits.id), await stored(back.id)]).toEqual([
      false,
      false,
      null,
    ]);
    // For the giver the two are alike: their title, and no text.
    const [one, other] = [await read(x.adult.id, added.id), await read(x.adult.id, waits.id)];
    expect(one).toMatchObject({ title: TITLE, content: null, media: [] });
    expect({ ...other, id: one.id, givenAt: one.givenAt }).toEqual(one);
    expect((await given(x.adult.id)).items).toHaveLength(2);
    // The copy is whole, with the picture: it is the friend's until it is taken back.
    expect(await open(x.mate.id, copy.id)).toMatchObject({
      content: { title: TITLE },
      media: [{ id: x.picture }],
    });
    // The newest version can be given again.
    await rewrite(x.adult.id, x.programme, content([], "Igen"));
    await ok(x.adult.id, "POST", at(waits.id, "/newest"));
    expect((await offers(x.mate.id)).items).toMatchObject([{ id: waits.id, title: "Igen" }]);
  });
});

describe("the file with one's data", () => {
  it("has what was given and got as the one who asks may read it, and no answer", async () => {
    const x = await twoYoung();
    const { id } = await give(x.teen.id, x.programme.id, x.pal.id);
    const waits = await give(x.teen.id, x.programme.id, x.pal.id);
    await add(x.pal.id, id);
    await ok(x.pal.id, "POST", at(waits.id, "/put-aside"));
    const file = (requester: string, subject: string) =>
      t.db.withSystem("test", {}, (tx) => s.friendProgrammes.exportInTx(tx, subject, requester));
    const gave = await file(x.teen.id, x.teen.id);
    expect(gave).toHaveLength(2);
    for (const row of gave!) {
      expect(row).toMatchObject({
        given: true,
        personId: x.pal.id,
        putAside: null,
        title: TITLE,
        content: { title: TITLE },
      });
    }
    expect(await file(x.parent.id, x.teen.id)).toEqual(gave);
    expect(await file(x.pal.id, x.pal.id)).toMatchObject([
      { id: waits.id, given: false, personId: x.teen.id, putAside: true },
    ]);
    for (const by of [x.coach.id, x.otherParent.id, x.pal.id]) {
      expect(await file(by, x.teen.id)).toBeNull();
    }
    const copies = await t.db.withSystem("test", {}, (tx) =>
      s.trainingProgrammes.exportInTx(tx, x.pal.id, x.otherParent.id),
    );
    expect(copies!.programmes).toMatchObject([
      { content: { title: TITLE }, fromFriend: { personId: x.teen.id } },
    ]);
  });
});
