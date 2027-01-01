// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes that a leader gives (P3.38 part B, ADR 0100;
// docs/dpia-my-training.md, section 12) through the HTTP API. One for one
// person is walked through every address as another leader who may write such,
// a club manager, a member, a relative and an operator. What ends reading ends
// it at the next request. The policy and the database are asked alike.

import { sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { loadEnvFiles } from "@laganda/server-kit";
import { createKeyring, generateKeyBase64, parseMasterKeys } from "@laganda/server-kit/crypto";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import {
  type GivenMediaPage,
  type GivenProgramme,
  type GivenProgrammePage,
  type GivenProgrammeReportDetail,
  type GivenProgrammeReportPage,
  type MyGivenProgrammes,
  ON_BEHALF_OF_HEADER,
  opensGiven,
  PERSON_PROGRAMME_TEXT_VERSION,
  TRAINING_CONSENT_TEXT_VERSION,
  type TrainingProgramme,
  type TrainingProgrammes,
  uuidv7,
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

type Method = "GET" | "PUT" | "DELETE" | "PATCH" | "POST";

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
const admin = <R extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
) => t.query<R>("admin", text, values);

const DAY = 86_400_000;
const SECRET = "Rehab för axeln";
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

const content = (media: string[] = [], more: Record<string, unknown> = {}) => ({
  title: SECRET,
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
          ...more,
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
const mediaLeft = async (id: string) =>
  (await admin("SELECT 1 FROM training_media WHERE id = $1", [id])).rows.length > 0;

async function consent(by: string, personId?: string) {
  await ok(by, "PUT", "/me/training/consent", {
    textVersion: TRAINING_CONSENT_TEXT_VERSION,
    ...(personId ? { personId } : {}),
  });
}
const query = (personId?: string) => (personId ? `?personId=${personId}` : "");
const GIVEN = "/given-programmes";
const give = (by: string, groupId: string, body: unknown = content()) =>
  ok<GivenProgramme>(by, "POST", `/groups/${groupId}/given-programmes`, {
    clientId: uuidv7(),
    content: body,
  });
const giveOne = (by: string, groupId: string, personId: string, body: unknown = content()) =>
  ok<GivenProgramme>(by, "POST", `/groups/${groupId}/person-programmes`, {
    clientId: uuidv7(),
    personId,
    content: body,
  });
const read = (by: string, id: string) => ok<GivenProgramme>(by, "GET", `${GIVEN}/${id}`);
const status = async (by: string, id: string) =>
  (await api(by, "GET", `${GIVEN}/${id}`)).statusCode;
const waiting = async (by: string, personId?: string) =>
  (await ok<MyGivenProgrammes>(by, "GET", `/me/training/given-programmes${query(personId)}`)).items;
const accept = (by: string, g: GivenProgramme, more: Record<string, unknown> = {}) =>
  ok<TrainingProgramme>(by, "POST", `${GIVEN}/${g.id}/add`, {
    revision: g.revision,
    ...(g.toOne ? { textVersion: PERSON_PROGRAMME_TEXT_VERSION } : {}),
    ...more,
  });
const own = (by: string, personId?: string) =>
  ok<TrainingProgrammes>(by, "GET", `/me/training-programmes${query(personId)}`);
const switchOn = (club: BuiltClub, personProgrammesOn = true) =>
  ok(club.manager.id, "PUT", `/clubs/${club.id}/training-settings`, {
    personProgrammesOn,
    ...(personProgrammesOn ? { withoutAssessment: { reason: "Styrelsen har pratat om det" } } : {}),
  });

interface World {
  club: BuiltClub;
  groupId: string;
  otherGroupId: string;
  /** Leads the team and may write for one person, as the colleague. */
  coach: BuiltPerson;
  colleague: BuiltPerson;
  /** Leads it without that. */
  assistant: BuiltPerson;
  otherCoach: BuiltPerson;
  adult: BuiltPerson;
  mate: BuiltPerson;
  parent: BuiltPerson;
  relative: BuiltPerson;
  officer: BuiltPerson;
  operator: BuiltPerson;
  child: { id: string };
  teen: { id: string };
}

async function world(on = true): Promise<World> {
  const club = await buildClub(s);
  const group = await s.groups.createGroup(club.ctx, { name: "F2015", kind: "team" });
  const other = await s.groups.createGroup(club.ctx, { name: "F2016", kind: "team" });
  const person = async (
    groupId?: string,
    fn: "member" | "head_coach" | "assistant_coach" = "member",
  ) => {
    const p = await buildPerson(s);
    await s.memberships.addMember(club.ctx, p.id);
    if (groupId) await s.memberships.addToGroup(club.ctx, groupId, p.id, fn);
    return p;
  };
  const coach = await person(group.id, "head_coach");
  const colleague = await person(group.id, "head_coach");
  const assistant = await person(group.id, "assistant_coach");
  const otherCoach = await person(other.id, "head_coach");
  const [adult, mate, officer] = [await person(group.id), await person(group.id), await person()];
  await s.roles.assignRole(club.ctx, officer.id, "safeguarding_officer");
  const [parent, relative, operator] = [
    await buildPerson(s),
    await buildPerson(s),
    await buildPerson(s),
  ];
  await addOperator(t, operator.id);
  const addChild = async (givenName: string, years: number) => {
    const { child } = await s.guardianships.addChild(actor(parent.id), {
      givenName,
      familyName: parent.familyName,
      birthDate: bornYearsAgo(years, -40),
    });
    await s.memberships.addMember(club.ctx, child.id);
    await s.memberships.addToGroup(club.ctx, group.id, child.id, "member");
    return child;
  };
  const [child, teen] = [await addChild("Alva", 11), await addChild("Oskar", 15)];
  await s.guardianships.addGuardian(actor(parent.id), {
    guardianPersonId: relative.id,
    wardPersonId: teen.id,
    kind: "relative",
    rights: ["view_schedule", "see_medical"],
  });
  for (const p of [coach, colleague]) await buildBackgroundCheck(s, club, p.id);
  // The club chooses: head coaches may write for one person.
  await admin(
    `INSERT INTO role_permissions (club_id, role_id, permission)
     SELECT DISTINCT club_id, role_id, 'group.person_programmes.write' FROM group_memberships
     WHERE person_id = $1 AND valid_to IS NULL`,
    [coach.id],
  );
  if (on) await switchOn(club);
  return {
    ...{ club, coach, colleague, assistant, otherCoach, adult, mate, parent, relative, officer },
    ...{ operator, child, teen, groupId: group.id, otherGroupId: other.id },
  };
}

describe("the club's switch for one person", () => {
  it("is off from the start, asks for an assessment, and ends the reading when it goes off", async () => {
    const x = await world(false);
    const url = `/clubs/${x.club.id}/training-settings`;
    expect(await ok(x.club.manager.id, "GET", url)).toEqual({
      sharingOn: false,
      personProgrammesOn: false,
    });
    expect(await refused(x.club.manager.id, "PUT", url, { personProgrammesOn: true })).toBe(
      "privacy_assessment_needed",
    );
    expect((await api(x.coach.id, "PUT", url, { personProgrammesOn: true })).statusCode).toBe(403);
    const list = `/groups/${x.groupId}/person-programmes`;
    expect(await ok(x.coach.id, "GET", list)).toEqual({
      canGive: false,
      items: [],
      nextCursor: null,
    });
    const body = { clientId: uuidv7(), personId: x.adult.id, content: content() };
    expect(await refused(x.coach.id, "POST", list, body)).toBe("person_programmes_off");

    await switchOn(x.club);
    const given = await ok<GivenProgramme>(x.coach.id, "POST", list, body);
    // Sent again: the same one.
    expect((await ok<GivenProgramme>(x.coach.id, "POST", list, body)).id).toBe(given.id);
    // An assistant leads the team, but the club has not chosen them.
    expect((await api(x.assistant.id, "POST", list, body)).statusCode).toBe(403);
    await consent(x.adult.id);
    const copy = await accept(x.adult.id, given);
    await switchOn(x.club, false);
    for (const by of [x.coach.id, x.adult.id]) expect(await status(by, given.id)).toBe(404);
    // The copy is the person's.
    expect((await own(x.adult.id)).items.map((i) => i.id)).toEqual([copy.id]);
  });
});

describe("a programme for a team", () => {
  it("is given, added as one's own copy, put aside, and never changes by itself", async () => {
    const x = await world(false);
    const given = await give(x.coach.id, x.groupId);
    expect(given).toMatchObject({
      toOne: false,
      author: { id: x.coach.id },
      revision: 1,
      added: null,
      isAdded: null,
      person: null,
      canChange: true,
      canTakeBack: true,
      textVersion: null,
      people: [],
    });
    expect((await waiting(x.adult.id)).map((i) => [i.id, i.state])).toEqual([[given.id, "new"]]);
    const body = { revision: 1 };
    expect(await refused(x.adult.id, "POST", `${GIVEN}/${given.id}/add`, body)).toBe(
      "training_consent_required",
    );
    await consent(x.adult.id);
    const copy = await accept(x.adult.id, given);
    expect(copy).toMatchObject({
      personId: x.adult.id,
      audience: "self",
      content: { title: SECRET },
      given: {
        clubName: expect.any(String) as string,
        author: { id: x.coach.id },
        toOne: false,
        givenProgrammeId: given.id,
        newer: false,
      },
    });
    // Twice is once.
    expect((await accept(x.adult.id, given)).id).toBe(copy.id);
    expect(await waiting(x.adult.id)).toEqual([]);
    // Nobody else's words are changed under their name.
    const url = `/me/training-programmes/${copy.id}`;
    expect(await refused(x.adult.id, "PUT", url, { revision: 1, content: content() })).toBe(
      "training_programme_given",
    );

    await ok(x.mate.id, "POST", `${GIVEN}/${given.id}/put-aside`);
    await ok(x.mate.id, "POST", `${GIVEN}/${given.id}/put-aside`);
    expect((await waiting(x.mate.id))[0]).toMatchObject({ state: "put_aside", canAnswer: true });

    const change = { ...content(), title: "Nytt namn" };
    const put = { revision: 1, content: change };
    expect((await api(x.assistant.id, "PUT", `${GIVEN}/${given.id}`, put)).statusCode).toBe(403);
    const changed = await ok<GivenProgramme>(x.coach.id, "PUT", `${GIVEN}/${given.id}`, put);
    expect(changed).toMatchObject({ revision: 2, title: "Nytt namn" });
    // The same again, by a phone that never got the answer; and another over an old one.
    await ok(x.coach.id, "PUT", `${GIVEN}/${given.id}`, put);
    expect(
      await refused(x.coach.id, "PUT", `${GIVEN}/${given.id}`, { revision: 1, content: content() }),
    ).toBe("given_programme_changed");
    expect(await ok<TrainingProgramme>(x.adult.id, "GET", url)).toMatchObject({
      content: { title: SECRET },
      given: { newer: true },
    });
    expect((await read(x.adult.id, given.id)).people).toEqual([
      {
        personId: x.adult.id,
        state: "added",
        canAnswer: true,
        programmeId: copy.id,
        newer: true,
      },
    ]);
    expect(await refused(x.adult.id, "POST", `${GIVEN}/${given.id}/add`, body)).toBe(
      "given_programme_changed",
    );
    expect(await accept(x.adult.id, changed)).toMatchObject({
      id: copy.id,
      revision: 2,
      content: { title: "Nytt namn" },
      given: { newer: false },
    });

    // Taken back by any leader of the team: the copy stays, and is still named.
    await ok(x.assistant.id, "DELETE", `${GIVEN}/${given.id}`);
    expect(await waiting(x.mate.id)).toEqual([]);
    expect((await own(x.adult.id)).items[0]).toMatchObject({
      id: copy.id,
      given: { givenProgrammeId: null, author: { id: x.coach.id } },
    });
  });

  it("deleting the copy puts it aside, so that it can be added again", async () => {
    const x = await world(false);
    const given = await give(x.coach.id, x.groupId);
    await consent(x.adult.id);
    const copy = await accept(x.adult.id, given);
    await ok(x.adult.id, "DELETE", `/me/training-programmes/${copy.id}`);
    expect((await waiting(x.adult.id))[0]).toMatchObject({ state: "put_aside" });
    expect((await accept(x.adult.id, given)).id).not.toBe(copy.id);
  });

  it("says how many added it from five people, never who, and never who has not", async () => {
    const x = await world(false);
    const given = await give(x.coach.id, x.groupId);
    const people = [x.adult.id, x.mate.id, x.teen.id];
    while (people.length < 5) {
      const { id } = await buildPerson(s);
      await s.memberships.addMember(x.club.ctx, id);
      await s.memberships.addToGroup(x.club.ctx, x.groupId, id, "member");
      people.push(id);
    }
    const list = `/groups/${x.groupId}/given-programmes`;
    for (const id of people) {
      expect((await read(x.coach.id, given.id)).added).toBeNull();
      await consent(id);
      await accept(id, given);
    }
    const page = await ok<GivenProgrammePage>(x.coach.id, "GET", list);
    expect(page.items[0]).toMatchObject({ added: 5 });
    // The club's manager reads it as the training library, without the number.
    const managers = await ok<GivenProgrammePage>(x.club.manager.id, "GET", list);
    expect(managers).toMatchObject({ canGive: false, items: [{ id: given.id, added: null }] });
    // Nor does anybody the programme is for get the number.
    expect((await read(x.adult.id, given.id)).added).toBeNull();
    for (const by of [x.coach.id, x.club.manager.id]) {
      for (const url of [list, `${GIVEN}/${given.id}`]) {
        const { body } = await api(by, "GET", url);
        for (const id of people) expect(body).not.toContain(id);
        expect(body).not.toContain("put_aside");
      }
    }
  });

  it("is the guardian's to answer before 13; from 13 they read what the child got and added", async () => {
    const x = await world(false);
    const given = await give(x.coach.id, x.groupId);
    await consent(x.parent.id, x.child.id);
    await consent(x.teen.id);
    const g = await read(x.parent.id, given.id);
    expect(g.people.map((p) => [p.personId, p.canAnswer]).sort()).toEqual(
      [
        [x.child.id, true],
        [x.teen.id, false],
      ].sort(),
    );
    const childs = await accept(x.parent.id, given, { personId: x.child.id });
    expect(childs.personId).toBe(x.child.id);
    expect(
      (
        await api(x.parent.id, "POST", `${GIVEN}/${given.id}/add`, {
          revision: 1,
          personId: x.teen.id,
        })
      ).statusCode,
    ).toBeGreaterThanOrEqual(400);
    const teens = await accept(x.teen.id, given);
    const url = `/me/training-programmes/${teens.id}`;
    expect(await ok<TrainingProgramme>(x.parent.id, "GET", url)).toMatchObject({
      canManage: false,
      audience: "guardians",
      content: { title: SECRET },
      done: [],
    });
    expect((await own(x.parent.id, x.teen.id)).items[0]).toMatchObject({
      title: SECRET,
      canOpen: true,
    });
    expect((await api(x.parent.id, "DELETE", url)).statusCode).toBeGreaterThanOrEqual(403);
    await setAge(x.teen.id, 18, -1);
    expect((await api(x.parent.id, "GET", url)).statusCode).toBe(404);
    // Nobody else in the club, and no operator, opens the copy.
    for (const by of [x.coach, x.colleague, x.club.manager, x.mate, x.relative, x.operator]) {
      expect((await api(by.id, "GET", url)).statusCode).toBe(404);
    }
  });

  it("follows the chat's rules: a check to write to children, and no muted leader", async () => {
    const x = await world(false);
    const url = `/groups/${x.groupId}/given-programmes`;
    const body = { clientId: uuidv7(), content: content() };
    expect(await refused(x.assistant.id, "POST", url, body)).toBe("chat_background_check");
    await admin(
      `INSERT INTO chat_mutes (club_id, person_id, muted_by_person_id, until)
       VALUES ($1, $2, $3, now() + interval '1 hour')`,
      [x.club.id, x.coach.id, x.club.manager.id],
    );
    expect(await refused(x.coach.id, "POST", url, body)).toBe("chat_muted");
    const given = await give(x.colleague.id, x.groupId);
    await admin("UPDATE chat_mutes SET person_id = $2 WHERE person_id = $1", [
      x.coach.id,
      x.colleague.id,
    ]);
    expect(
      await refused(x.colleague.id, "PUT", `${GIVEN}/${given.id}`, {
        revision: 1,
        content: content(),
      }),
    ).toBe("chat_muted");
  });

  it("has exercises from this club's library only", async () => {
    const x = await world(false);
    const y = await world(false);
    const itemOf = async (w: World) => {
      const items = `/clubs/${w.club.id}/training-items`;
      const body = { kind: "exercise", title: "Trappan", language: "sv" };
      const item = await ok<{ id: string }>(w.coach.id, "POST", items, body);
      await ok(w.coach.id, "PATCH", `${items}/${item.id}`, { status: "club" });
      return { clubId: w.club.id, itemId: item.id };
    };
    const [mine, others] = [await itemOf(x), await itemOf(y)];
    const given = await give(x.coach.id, x.groupId, content([], { library: mine }));
    expect(given.content.sessions[0]!.exercises[0]!.library).toEqual(mine);
    const url = `/groups/${x.groupId}/given-programmes`;
    for (const library of [others, { ...others, clubId: x.club.id }]) {
      const body = { clientId: uuidv7(), content: content([], { library }) };
      expect(await refused(x.coach.id, "POST", url, body)).toBe("training_exercise_unknown");
    }
  });
});

describe("a programme for one person", () => {
  it("needs the text agreed to; deleting the copy takes it back, for the leader too", async () => {
    const x = await world();
    const given = await giveOne(x.coach.id, x.groupId, x.adult.id);
    expect(given).toMatchObject({
      toOne: true,
      person: { id: x.adult.id },
      added: null,
      isAdded: false,
      textVersion: PERSON_PROGRAMME_TEXT_VERSION,
    });
    await consent(x.adult.id);
    const url = `${GIVEN}/${given.id}/add`;
    for (const textVersion of [undefined, 99]) {
      expect(await refused(x.adult.id, "POST", url, { revision: 1, textVersion })).toBe(
        "given_programme_text",
      );
    }
    const copy = await accept(x.adult.id, given);
    expect(copy.given).toMatchObject({ toOne: true });
    expect((await read(x.coach.id, given.id)).isAdded).toBe(true);
    const { rows } = await admin<Record<string, unknown>>(
      `SELECT answer, text_version, answered_by_person_id, by_guardian
       FROM given_programme_answers WHERE person_id = $1`,
      [x.adult.id],
    );
    expect(rows).toEqual([
      {
        answer: "added",
        text_version: PERSON_PROGRAMME_TEXT_VERSION,
        answered_by_person_id: x.adult.id,
        by_guardian: false,
      },
    ]);
    await ok(x.adult.id, "DELETE", `/me/training-programmes/${copy.id}`);
    for (const by of [x.coach.id, x.adult.id]) expect(await status(by, given.id)).toBe(404);
    expect((await admin("SELECT 1 FROM given_programmes WHERE id = $1", [given.id])).rows).toEqual(
      [],
    );
  });

  it("is the guardian's to agree to before 13, and the child's own from 13", async () => {
    const x = await world();
    await consent(x.parent.id, x.child.id);
    const given = await giveOne(x.coach.id, x.groupId, x.child.id);
    expect((await waiting(x.child.id))[0]).toMatchObject({ id: given.id, canAnswer: false });
    expect(
      await refused(x.child.id, "POST", `${GIVEN}/${given.id}/add`, {
        revision: 1,
        textVersion: PERSON_PROGRAMME_TEXT_VERSION,
      }),
    ).toBe("training_consent_age");
    await setAge(x.child.id, 13, -1);
    expect((await waiting(x.parent.id, x.child.id))[0]).toMatchObject({ canAnswer: false });
    expect((await waiting(x.child.id))[0]).toMatchObject({ canAnswer: true });
    await setAge(x.child.id, 12);
    expect(await accept(x.parent.id, given, { personId: x.child.id })).toMatchObject({
      personId: x.child.id,
    });
    const { rows } = await admin<{ by_guardian: boolean }>(
      "SELECT by_guardian FROM given_programme_answers WHERE person_id = $1",
      [x.child.id],
    );
    expect(rows).toEqual([{ by_guardian: true }]);
    // At 13 it is still there, for both; at 18 only for the person.
    await setAge(x.child.id, 13, -1);
    expect([await status(x.parent.id, given.id), await status(x.child.id, given.id)]).toEqual([
      200, 200,
    ]);
    await setAge(x.child.id, 18, -1);
    expect([await status(x.parent.id, given.id), await status(x.child.id, given.id)]).toEqual([
      404, 200,
    ]);
  });

  it("is found by nobody else, through any address", async () => {
    const x = await world();
    await consent(x.teen.id);
    const picture = await media(x.coach.id);
    const given = await giveOne(x.coach.id, x.groupId, x.teen.id, content([picture]));
    const copy = await accept(x.teen.id, given);
    const report = { reason: "other" };
    const gone = `${GIVEN}/${given.id}`;
    const text = { revision: 1, textVersion: PERSON_PROGRAMME_TEXT_VERSION };
    const everything: [Method, string, unknown?][] = [
      ["GET", gone],
      ["PUT", gone, { revision: 1, content: content() }],
      ["DELETE", gone],
      ["POST", `${gone}/add`, text],
      ["POST", `${gone}/add`, { ...text, personId: x.teen.id }],
      ["POST", `${gone}/put-aside?personId=${x.teen.id}`],
      ["POST", `${gone}/report`, report],
      ["GET", `/me/training/given-programmes?personId=${x.teen.id}`],
      ["GET", `/me/training-programmes?personId=${x.teen.id}`],
      ["GET", `/me/training-programmes/${copy.id}`],
      ["PUT", `/me/training-programmes/${copy.id}`, { revision: 1, content: content() }],
      ["DELETE", `/me/training-programmes/${copy.id}`],
      ["POST", `/me/training-programmes/${copy.id}/report`, report],
      ["GET", `/me/training-media/${picture}`],
      ["DELETE", `/me/training-media/${picture}`],
    ];
    const strangers = {
      "another leader who may write such": x.colleague.id,
      "a leader": x.assistant.id,
      "leader of another team": x.otherCoach.id,
      "club manager": x.club.manager.id,
      "safeguarding officer": x.officer.id,
      relative: x.relative.id,
      "another member": x.mate.id,
      operator: x.operator.id,
    };
    for (const [role, by] of Object.entries(strangers)) {
      for (const [method, url, body] of everything) {
        const res = await api(by, method, url, body);
        expect(res.statusCode, `${role}: ${method} ${url} ${res.body}`).toBe(404);
      }
      // Nor does any list tell that there is one.
      for (const url of [
        `/groups/${x.groupId}/given-programmes`,
        `/groups/${x.groupId}/person-programmes`,
        "/me/training/given-programmes",
        `/clubs/${x.club.id}/safeguarding/given-programmes`,
        `/clubs/${x.club.id}/audit-log`,
      ]) {
        const { body } = await api(by, "GET", url);
        for (const word of [SECRET, given.id, copy.id, picture]) {
          expect(body, `${role}: ${url}`).not.toContain(word);
        }
      }
    }
    // The writer has none of the person's addresses; the guardian reads and changes nothing.
    for (const [method, url, body] of everything.slice(3, 13)) {
      if (url.endsWith("/report")) continue;
      expect((await api(x.coach.id, method, url, body)).statusCode, url).toBe(404);
    }
    for (const [method, url, body] of everything.slice(1, 6)) {
      const { statusCode } = await api(x.parent.id, method, url, body);
      expect(statusCode, `${method} ${url}`).toBeGreaterThanOrEqual(400);
    }
    expect(await read(x.parent.id, given.id)).toMatchObject({
      title: SECRET,
      person: null,
      isAdded: null,
      media: [{ id: picture }],
    });
    // The rows, with the application's own tools: only the writer's club transaction has it.
    const rowsSeen = (by: string) =>
      t.db.withTenant(actor(by, x.club.id), async (tx) => {
        const { rows } = await tx.execute<{ n: number }>(sql`
          SELECT (SELECT count(*)::int FROM public.given_programmes)
            + (SELECT count(*)::int FROM public.given_programme_answers)
            + (SELECT count(*)::int FROM public.training_media_uses) AS n`);
        return rows[0]!.n;
      });
    expect(await rowsSeen(x.coach.id)).toBe(1);
    for (const by of Object.values(strangers)) expect(await rowsSeen(by)).toBe(0);
    // Nothing was changed by any of them.
    expect((await own(x.teen.id)).items.map((i) => i.id)).toEqual([copy.id]);
    expect(await read(x.coach.id, given.id)).toMatchObject({ revision: 1, isAdded: true });
    // Nothing of it in plain text, in the events or in the club's log.
    const { rows } = await admin<{ found: boolean; logged: number }>(
      `SELECT (SELECT bool_or(g::text LIKE $1) FROM given_programmes g)
        OR (SELECT bool_or(p::text LIKE $1) FROM training_programmes p)
        OR (SELECT coalesce(bool_or(o.payload::text LIKE $1), false) FROM outbox.events o)
        OR (SELECT coalesce(bool_or(h::text LIKE $1), false) FROM history.record_changes h) AS found,
        (SELECT count(*)::int FROM audit.events WHERE club_id = $2
          AND action LIKE 'given_programme.%') AS logged`,
      [`%${SECRET}%`, x.club.id],
    );
    expect(rows[0]).toEqual({ found: false, logged: 0 });
  });

  it("goes only to somebody who takes part, that the leader sees, and not to oneself", async () => {
    const x = await world();
    const outside = await buildPerson(s);
    await s.memberships.addMember(x.club.ctx, outside.id);
    const url = `/groups/${x.groupId}/person-programmes`;
    for (const personId of [outside.id, x.coach.id, x.otherCoach.id, uuidv7()]) {
      const body = { clientId: uuidv7(), personId, content: content() };
      expect(await refused(x.coach.id, "POST", url, body)).toBe("given_programme_people");
    }
    // A protected member is seen by the leaders of their team, with the mark (ADR 0022).
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [x.mate.id]);
    const given = await giveOne(x.coach.id, x.groupId, x.mate.id);
    expect(given.person).toMatchObject({ id: x.mate.id, protected: true });
    // A leader with a protected identity is not named to those who may not see it.
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [x.coach.id]);
    const seen = await waiting(x.mate.id);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.author === null || seen[0]!.author.protected).toBe(true);
  });

  describe("reading ends at the next request", () => {
    const endings: [string, (x: World, id: string) => Promise<unknown>, person: number][] = [
      [
        "the writer loses the role",
        async (x) =>
          admin("UPDATE group_memberships SET valid_to = now() WHERE person_id = $1", [x.coach.id]),
        404,
      ],
      [
        "the club takes the permission from the role",
        (x) =>
          admin(
            `DELETE FROM role_permissions WHERE club_id = $1
             AND permission = 'group.person_programmes.write'`,
            [x.club.id],
          ),
        404,
      ],
      [
        "the person leaves",
        (x) => s.memberships.leaveClub(actor(x.adult.id, x.club.id), x.adult.id),
        404,
      ],
      ["the group is archived", (x) => s.memberships.archiveGroup(x.club.ctx, x.groupId), 404],
      [
        "the writer's last day has been",
        (_x, id) =>
          admin("UPDATE given_programmes SET readable_until = current_date - 2 WHERE id = $1", [
            id,
          ]),
        200,
      ],
    ];
    it.each(endings)("when %s", async (_name, end, person) => {
      const x = await world();
      await consent(x.adult.id);
      const given = await giveOne(x.coach.id, x.groupId, x.adult.id);
      const copy = await accept(x.adult.id, given);
      expect(await status(x.coach.id, given.id)).toBe(200);
      await end(x, given.id);
      expect(await status(x.coach.id, given.id)).toBe(404);
      expect(await status(x.adult.id, given.id)).toBe(person);
      // The person has their copy whatever happens.
      expect((await own(x.adult.id)).items.map((i) => i.id)).toEqual([copy.id]);
    });
  });
});

describe("pictures and films", () => {
  it("say that they are being made ready, and nothing else of them, until they are", async () => {
    const x = await world();
    await Promise.all([consent(x.teen.id), consent(x.adult.id)]);
    const film = await media(x.coach.id);
    const state = (value: string) =>
      admin(
        `UPDATE training_media SET state = $2, kind = 'film', content_type = 'video/quicktime',
           size = 777, has_sound = true, width = NULL, height = NULL WHERE id = $1`,
        [film, value],
      );
    await state("uploading");
    const given = await giveOne(x.coach.id, x.groupId, x.teen.id, content([film]));
    const copy = await accept(x.teen.id, given);
    const copied = async () =>
      (await ok<TrainingProgramme>(x.teen.id, "GET", `/me/training-programmes/${copy.id}`)).media;
    const told = {
      id: film,
      kind: "film",
      state: "processing",
      shows: "adult",
      width: null,
      height: null,
      seconds: null,
      hasSound: false,
      size: null,
      urls: null,
    };
    for (const now of ["uploading", "processing"]) {
      await state(now);
      for (const by of [x.teen.id, x.parent.id]) {
        expect((await read(by, given.id)).media).toEqual([told]);
      }
      expect(await copied()).toEqual([told]);
      // The leader sees how it goes with their own.
      expect((await read(x.coach.id, given.id)).media).toMatchObject([
        { state: now, size: 777, urls: null },
      ]);
    }
    // Why it did not work is between the leader and the server.
    await state("refused");
    expect((await read(x.teen.id, given.id)).media).toEqual([]);
    expect(await copied()).toEqual([]);
    expect((await read(x.coach.id, given.id)).media).toMatchObject([{ state: "refused" }]);

    // Whoever judges a report knows that there is one that cannot be looked at yet.
    await state("processing");
    await ok(x.teen.id, "POST", `${GIVEN}/${given.id}/report`, { reason: "other" });
    const cases = `/clubs/${x.club.id}/safeguarding/given-programmes`;
    const { items } = await ok<GivenProgrammeReportPage>(x.officer.id, "GET", cases);
    const report = () => ok<{ media: unknown[] }>(x.officer.id, "GET", `${cases}/${items[0]!.id}`);
    expect((await report()).media).toEqual([told]);
  });

  it("are the giver's own, shown in every copy, and gone for everybody when taken back", async () => {
    const x = await world(false);
    const [mine, theirs] = [await media(x.coach.id), await media(x.colleague.id)];
    const url = `/groups/${x.groupId}/given-programmes`;
    expect(
      await refused(x.coach.id, "POST", url, { clientId: uuidv7(), content: content([theirs]) }),
    ).toBe("training_media_unknown");
    const given = await give(x.coach.id, x.groupId, content([mine]));
    expect(given.media).toMatchObject([{ id: mine, urls: { film: null } }]);
    await consent(x.adult.id);
    await consent(x.coach.id);
    const copy = await accept(x.adult.id, given);
    expect(copy.media).toMatchObject([{ id: mine, urls: { film: null } }]);
    const page = `/me/training-media/given`;
    expect((await ok<GivenMediaPage>(x.coach.id, "GET", page)).items.map((m) => m.id)).toEqual([
      mine,
    ]);
    expect((await ok<GivenMediaPage>(x.adult.id, "GET", page)).items).toEqual([]);
    // Whoever has the copy deletes only the copy.
    expect((await api(x.adult.id, "DELETE", `/me/training-media/${mine}`)).statusCode).toBe(404);
    await ok(x.coach.id, "DELETE", `/me/training-media/${mine}`);
    expect((await read(x.adult.id, given.id)).media).toEqual([]);
    const left = await ok<TrainingProgramme>(
      x.adult.id,
      "GET",
      `/me/training-programmes/${copy.id}`,
    );
    expect(left).toMatchObject({ media: [], content: { title: SECRET } });
  });

  it("go with the giver's consent, and with a programme that is taken back", async () => {
    const x = await world(false);
    const [first, second] = [await media(x.coach.id), await media(x.colleague.id)];
    const given = await give(x.coach.id, x.groupId, content([first]));
    const other = await give(x.colleague.id, x.groupId, content([second]));
    await consent(x.adult.id);
    const copies = [await accept(x.adult.id, given), await accept(x.adult.id, other)];
    await consent(x.coach.id);
    await ok(x.coach.id, "DELETE", "/me/training/consent");
    await ok(x.colleague.id, "DELETE", `${GIVEN}/${other.id}`);
    expect([await mediaLeft(first), await mediaLeft(second)]).toEqual([false, false]);
    for (const { id } of copies) {
      const read = await ok<TrainingProgramme>(x.adult.id, "GET", `/me/training-programmes/${id}`);
      expect(read).toMatchObject({ media: [], content: { title: SECRET } });
    }
  });

  it("that show a person are not given by somebody under 18", async () => {
    const x = await world(false);
    await setAge(x.coach.id, 17);
    const url = `/groups/${x.groupId}/given-programmes`;
    // Grown-ups only: a child in the team would need the leader's background check.
    const send = async (shows: string) =>
      api(x.coach.id, "POST", url, {
        clientId: uuidv7(),
        content: content([await media(x.coach.id, shows)]),
      });
    expect((await send("self")).json<{ detail: string }>().detail).toBe(
      "training_media_shows_person",
    );
    expect((await send("nobody")).statusCode).toBe(200);
  });
});

describe('"Anmäl"', () => {
  const cases = (x: World) => `/clubs/${x.club.id}/safeguarding/given-programmes`;

  it("hides it at once for everybody but whoever judges it, and shows it again", async () => {
    const x = await world();
    await s.roles.assignRole(x.club.ctx, x.coach.id, "safeguarding_officer");
    await consent(x.teen.id);
    const picture = await media(x.coach.id);
    const given = await giveOne(x.coach.id, x.groupId, x.teen.id, content([picture]));
    const copy = await accept(x.teen.id, given);
    const report = `${GIVEN}/${given.id}/report`;
    expect(await refused(x.coach.id, "POST", report, { reason: "other" })).toBe("chat_report_own");
    await ok(x.parent.id, "POST", report, { reason: "shows_person", note: "Det är mitt barn" });

    for (const by of [x.coach.id, x.teen.id, x.parent.id]) {
      expect(await status(by, given.id)).toBe(404);
    }
    const url = `/me/training-programmes/${copy.id}`;
    expect((await api(x.teen.id, "GET", url)).statusCode).toBe(404);
    expect((await api(x.teen.id, "DELETE", url)).statusCode).toBe(404);
    expect(await own(x.teen.id)).toMatchObject({ items: [], underReview: 1 });
    // The one it is about cannot get rid of what is judged, nor learns why.
    expect((await api(x.coach.id, "GET", `/me/training-media/${picture}`)).statusCode).toBe(404);
    expect((await api(x.coach.id, "DELETE", `/me/training-media/${picture}`)).statusCode).toBe(404);
    expect((await api(x.coach.id, "DELETE", `${GIVEN}/${given.id}`)).statusCode).toBe(404);
    await consent(x.coach.id);
    await ok(x.coach.id, "DELETE", "/me/training/consent");
    expect(await mediaLeft(picture)).toBe(true);

    // An officer, but about oneself: it does not exist.
    const page = await ok<GivenProgrammeReportPage>(x.officer.id, "GET", cases(x));
    expect(page.items).toMatchObject([
      {
        reason: "shows_person",
        note: "Det är mitt barn",
        toOne: true,
        status: "open",
        reporter: { id: x.parent.id },
        reported: { id: x.coach.id },
      },
    ]);
    expect(JSON.stringify(page)).not.toContain(SECRET);
    const one = `${cases(x)}/${page.items[0]!.id}`;
    expect((await ok<GivenProgrammeReportPage>(x.coach.id, "GET", cases(x))).items).toEqual([]);
    expect((await api(x.coach.id, "GET", one)).statusCode).toBe(404);
    expect(
      (await api(x.coach.id, "POST", `${one}/close`, { outcome: "no_action" })).statusCode,
    ).toBe(404);
    expect((await api(x.colleague.id, "GET", one)).statusCode).toBe(403);
    expect(await ok<GivenProgrammeReportDetail>(x.officer.id, "GET", one)).toMatchObject({
      content: { title: SECRET },
      media: [{ id: picture }],
    });

    await ok(x.officer.id, "POST", `${one}/close`, { outcome: "media_removed" });
    expect(await refused(x.officer.id, "POST", `${one}/close`, { outcome: "no_action" })).toBe(
      "chat_report_closed",
    );
    expect(await mediaLeft(picture)).toBe(false);
    expect(await ok<TrainingProgramme>(x.teen.id, "GET", url)).toMatchObject({
      media: [],
      content: { title: SECRET },
    });
    expect(await own(x.teen.id)).toMatchObject({ underReview: 0 });
    expect(await status(x.coach.id, given.id)).toBe(200);
  });

  it("does not hide again what an officer let be, when the same person reports the same", async () => {
    const x = await world(false);
    await consent(x.adult.id);
    const given = await give(x.coach.id, x.groupId);
    const copy = await accept(x.adult.id, given);
    const reported = (by: string, url = `${GIVEN}/${given.id}`) =>
      ok(by, "POST", `${url}/report`, { reason: "other" });
    const letBe = async () => {
      const { items } = await ok<GivenProgrammeReportPage>(x.officer.id, "GET", cases(x));
      expect(items[0]!.status).toBe("open");
      await ok(x.officer.id, "POST", `${cases(x)}/${items[0]!.id}/close`, { outcome: "no_action" });
      return items.length;
    };
    await reported(x.adult.id);
    expect(await status(x.mate.id, given.id)).toBe(404);
    expect(await letBe()).toBe(1);
    // The same answer, by the copy too, and nothing happens.
    await reported(x.adult.id);
    await reported(x.adult.id, `/me/training-programmes/${copy.id}`);
    expect(await status(x.mate.id, given.id)).toBe(200);
    // Somebody else, or the same person about what was changed since.
    await reported(x.mate.id);
    expect(await status(x.adult.id, given.id)).toBe(404);
    expect(await letBe()).toBe(2);
    await ok(x.coach.id, "PUT", `${GIVEN}/${given.id}`, { revision: 1, content: content() });
    await reported(x.adult.id);
    expect(await status(x.mate.id, given.id)).toBe(404);
  });

  it("takes everything away, the copies too, and is made of a copy whose original is gone", async () => {
    const x = await world(false);
    for (const p of [x.adult, x.mate]) await consent(p.id);
    const given = await give(x.coach.id, x.groupId);
    const copy = await accept(x.adult.id, given);
    await accept(x.mate.id, given);
    await ok(x.coach.id, "DELETE", `${GIVEN}/${given.id}`);
    const url = `/me/training-programmes/${copy.id}`;
    await ok(x.adult.id, "POST", `${url}/report`, { reason: "inappropriate" });
    for (const p of [x.adult, x.mate]) {
      expect(await own(p.id)).toMatchObject({ items: [], underReview: 1 });
    }
    const { items } = await ok<GivenProgrammeReportPage>(x.officer.id, "GET", cases(x));
    expect(items).toMatchObject([{ groupId: null, toOne: false }]);
    await ok(x.officer.id, "POST", `${cases(x)}/${items[0]!.id}/close`, {
      outcome: "programme_removed",
    });
    for (const p of [x.adult, x.mate]) {
      expect(await own(p.id)).toMatchObject({ items: [], underReview: 0 });
    }
    // One's own is nobody's to report.
    const mine = await ok<TrainingProgramme>(x.adult.id, "POST", "/me/training-programmes", {
      clientId: uuidv7(),
      content: content(),
    });
    expect(
      (
        await api(x.adult.id, "POST", `/me/training-programmes/${mine.id}/report`, {
          reason: "other",
        })
      ).statusCode,
    ).toBe(404);
  });

  it("about the only officer stays hidden: they are never shown that there is one", async () => {
    const x = await world(false);
    await admin("UPDATE club_role_assignments SET valid_to = now() WHERE person_id = $1", [
      x.officer.id,
    ]);
    await s.roles.assignRole(x.club.ctx, x.coach.id, "safeguarding_officer");
    const given = await give(x.coach.id, x.groupId);
    await ok(x.adult.id, "POST", `${GIVEN}/${given.id}/report`, { reason: "unsafe_contact" });
    expect((await ok<GivenProgrammeReportPage>(x.coach.id, "GET", cases(x))).items).toEqual([]);
    expect(await status(x.mate.id, given.id)).toBe(404);
    // The club names another, who finds it; an officer who reported may judge it.
    await s.roles.assignRole(x.club.ctx, x.adult.id, "safeguarding_officer");
    expect((await ok<GivenProgrammeReportPage>(x.adult.id, "GET", cases(x))).items).toHaveLength(1);
  });
});

describe("the policy and the database", () => {
  it("open the same programmes for the same facts", async () => {
    const both = [false, true];
    await t.db.withSystem("test", {}, async (tx) => {
      // 2^11 questions in one statement: the columns are the function's arguments.
      const { rows } = await tx.execute<{ bits: number; opens: boolean }>(sql`
        SELECT b AS bits, app.given_programme_opens(b & 1 > 0, b & 2 > 0, b & 4 > 0, b & 8 > 0,
          b & 16 > 0, b & 32 > 0, b & 64 > 0, b & 128 > 0, b & 256 > 0, b & 512 > 0, b & 1024 > 0)
          AS opens
        FROM generate_series(0, 2047) b`);
      expect(rows).toHaveLength(2048);
      for (const { bits, opens } of rows) {
        const is = (n: number) => both[(bits >> n) & 1]!;
        const facts = {
          toOne: is(0),
          hidden: is(1),
          groupOpen: is(2),
          switchOn: is(3),
          participates: is(4),
          authorWrites: is(5),
          expired: is(6),
        };
        const viewer = { recipient: is(7), author: is(8), leads: is(9), manages: is(10) };
        expect(opens, JSON.stringify({ ...facts, ...viewer })).toBe(opensGiven(facts, viewer));
      }
    });
  });

  it("let the same people in, person by person", async () => {
    const x = await world();
    const ids = [
      (await give(x.coach.id, x.groupId)).id,
      (await giveOne(x.coach.id, x.groupId, x.teen.id)).id,
      (await giveOne(x.colleague.id, x.groupId, x.child.id)).id,
      (await giveOne(x.coach.id, x.groupId, x.adult.id)).id,
    ];
    const everybody = [
      ...[x.coach, x.colleague, x.assistant, x.otherCoach, x.club.manager, x.officer, x.operator],
      ...[x.adult, x.mate, x.parent, x.relative, x.child, x.teen],
    ];
    const compare = async () => {
      for (const { id: by } of everybody) {
        const opened = await t.db.withActor(actor(by), async (tx) => {
          const { rows } = await tx.execute<{ id: string }>(
            sql`SELECT id FROM app.given_programmes_open(${`{${ids.join(",")}}`}::uuid[], false)`,
          );
          return rows.map((r) => r.id);
        });
        for (const id of ids) {
          expect((await status(by, id)) === 200, `${by} ${id}`).toBe(opened.includes(id));
        }
      }
    };
    await compare();
    await setAge(x.teen.id, 18, -1);
    await admin("UPDATE group_memberships SET valid_to = now() WHERE person_id = $1", [x.adult.id]);
    await ok(x.mate.id, "POST", `${GIVEN}/${ids[0]}/report`, { reason: "other" });
    await compare();
    await switchOn(x.club, false);
    await compare();
  });
});

describe("another club, and the tool switched off", () => {
  it("finds nothing, with the IDs in hand", async () => {
    const [x, y] = [await world(), await world()];
    const given = await give(x.coach.id, x.groupId);
    const one = await giveOne(x.coach.id, x.groupId, x.adult.id);
    const client = { clientId: uuidv7(), content: content() };
    for (const by of [y.coach.id, y.club.manager.id, y.officer.id]) {
      for (const [method, url, body] of [
        ["GET", `${GIVEN}/${given.id}`],
        ["GET", `${GIVEN}/${one.id}`],
        ["GET", `/groups/${x.groupId}/given-programmes`],
        ["POST", `/groups/${x.groupId}/given-programmes`, client],
        ["GET", `/groups/${x.groupId}/person-programmes`],
        ["POST", `/groups/${x.groupId}/person-programmes`, { ...client, personId: x.adult.id }],
        ["GET", `/clubs/${x.club.id}/safeguarding/given-programmes`],
      ] as [Method, string, unknown?][]) {
        expect((await api(by, method, url, body)).statusCode, url).toBe(404);
      }
    }
  });

  it("answers 404 everywhere while it is off", async () => {
    const x = await world();
    const given = await give(x.coach.id, x.groupId);
    const off = await createTestApp({ ...env, FEATURE_MY_TRAINING: "false" });
    try {
      const id = uuidv7();
      const client = { clientId: id, content: content() };
      for (const [by, method, url, body] of [
        [x.coach.id, "GET", `/groups/${x.groupId}/given-programmes`],
        [x.coach.id, "POST", `/groups/${x.groupId}/given-programmes`, client],
        [x.coach.id, "GET", `/groups/${x.groupId}/person-programmes`],
        [
          x.coach.id,
          "POST",
          `/groups/${x.groupId}/person-programmes`,
          { ...client, personId: x.adult.id },
        ],
        [x.coach.id, "GET", `${GIVEN}/${given.id}`],
        [x.coach.id, "PUT", `${GIVEN}/${given.id}`, { revision: 1, content: content() }],
        [x.coach.id, "DELETE", `${GIVEN}/${given.id}`],
        [x.adult.id, "POST", `${GIVEN}/${given.id}/add`, { revision: 1 }],
        [x.adult.id, "POST", `${GIVEN}/${given.id}/put-aside`],
        [x.adult.id, "POST", `${GIVEN}/${given.id}/report`, { reason: "other" }],
        [x.adult.id, "POST", `/me/training-programmes/${id}/report`, { reason: "other" }],
        [x.adult.id, "GET", "/me/training/given-programmes"],
        [x.adult.id, "GET", "/me/training-media/given"],
        [x.adult.id, "DELETE", `/me/training-media/${id}`],
        [x.officer.id, "GET", `/clubs/${x.club.id}/safeguarding/given-programmes`],
        [x.officer.id, "GET", `/clubs/${x.club.id}/safeguarding/given-programmes/${id}`],
        [
          x.officer.id,
          "POST",
          `/clubs/${x.club.id}/safeguarding/given-programmes/${id}/close`,
          { outcome: "no_action" },
        ],
      ] as [string, Method, string, unknown?][]) {
        expect((await api(by, method, url, body, { on: off })).statusCode, url).toBe(404);
      }
    } finally {
      await off.close();
    }
  });
});

describe("export, merging and erasure", () => {
  it("the file has what one gave without to whom, and one's own answers", async () => {
    const x = await world();
    await consent(x.teen.id);
    const given = await giveOne(x.coach.id, x.groupId, x.teen.id);
    await accept(x.teen.id, given);
    const written = await t.db.withSystem("test", { clubId: x.club.id }, (tx) =>
      s.givenProgrammes.exportInTx(tx, x.club.id, x.coach.id),
    );
    expect(written).toMatchObject([
      { id: given.id, groupId: x.groupId, toOne: true, content: { title: SECRET } },
    ]);
    expect(JSON.stringify(written)).not.toContain(x.teen.id);
    const answers = (requester: string) =>
      t.db.withSystem("test", {}, (tx) =>
        s.givenProgrammes.exportAnswersInTx(tx, x.teen.id, requester),
      );
    for (const by of [x.teen.id, x.parent.id]) {
      expect(await answers(by)).toMatchObject([
        {
          givenProgrammeId: given.id,
          answer: "added",
          textVersion: PERSON_PROGRAMME_TEXT_VERSION,
        },
      ]);
    }
    expect(await answers(x.coach.id)).toBeNull();
    // A guardian's file has the copy whole, as they may read it.
    const file = await t.db.withSystem("test", {}, (tx) =>
      s.trainingProgrammes.exportInTx(tx, x.teen.id, x.parent.id),
    );
    expect(file!.programmes).toMatchObject([
      { content: { title: SECRET }, given: { toOne: true } },
    ]);
  });

  it("a merge of duplicates takes the programme and the copy along, and back", async () => {
    const x = await world();
    const kept = await buildPerson(s, { birthDate: "1990-01-01" });
    const duplicate = await buildPerson(s, {
      givenName: kept.givenName,
      familyName: kept.familyName,
      birthDate: "1990-01-01",
    });
    for (const p of [kept, duplicate]) await s.memberships.addMember(x.club.ctx, p.id);
    await s.memberships.addToGroup(x.club.ctx, x.groupId, duplicate.id, "member");
    await consent(duplicate.id);
    const given = await giveOne(x.coach.id, x.groupId, duplicate.id);
    const copy = await accept(duplicate.id, given);
    await admin("DELETE FROM accounts WHERE person_id = $1", [duplicate.id]);
    const merge = await s.merge.merge(x.club.ctx, kept.id, duplicate.id);
    expect((await own(kept.id)).items.map((i) => i.id)).toEqual([copy.id]);
    expect((await read(kept.id, given.id)).people).toMatchObject([
      { personId: kept.id, state: "added", programmeId: copy.id },
    ]);
    expect(await read(x.coach.id, given.id)).toMatchObject({
      person: { id: kept.id },
      isAdded: true,
    });
    await s.merge.undo(x.club.ctx, merge.id);
    expect(await status(kept.id, given.id)).toBe(404);
    expect((await read(x.coach.id, given.id)).person).toMatchObject({ id: duplicate.id });
  });

  it("somebody who added it twice, as two people merged since, is counted once", async () => {
    const x = await world(false);
    const given = await give(x.coach.id, x.groupId);
    const people: string[] = [];
    while (people.length < 5) {
      const { id } = await buildPerson(s, { birthDate: "1990-01-01" });
      await s.memberships.addMember(x.club.ctx, id);
      await s.memberships.addToGroup(x.club.ctx, x.groupId, id, "member");
      await consent(id);
      await accept(id, given);
      people.push(id);
    }
    const added = async () => (await read(x.coach.id, given.id)).added;
    expect(await added()).toBe(5);
    await admin("DELETE FROM accounts WHERE person_id = $1", [people[1]]);
    const merge = await s.merge.merge(x.club.ctx, people[0]!, people[1]!);
    expect(await added()).toBeNull();
    await s.merge.undo(x.club.ctx, merge.id);
    expect(await added()).toBe(5);
  });

  it("erasing leaves nothing of what was for one person, nor its history", async () => {
    const x = await world();
    for (const p of [x.adult, x.mate]) await consent(p.id);
    const [a, b] = [
      await giveOne(x.coach.id, x.groupId, x.adult.id),
      await giveOne(x.coach.id, x.groupId, x.mate.id),
    ];
    await accept(x.adult.id, a);
    await accept(x.mate.id, b);
    const left = async (personId: string) =>
      (
        await admin<{ n: number }>(
          `SELECT (SELECT count(*) FROM given_programmes WHERE for_person_id = $1)::int
            + (SELECT count(*) FROM given_programme_answers WHERE person_id = $1)::int
            + (SELECT count(*) FROM training_programmes WHERE person_id = $1)::int AS n`,
          [personId],
        )
      ).rows[0]!.n;
    expect(await left(x.adult.id)).toBe(3);
    await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [x.adult.id]);
    await ok(x.mate.id, "DELETE", "/me/training/consent");
    expect([await left(x.adult.id), await left(x.mate.id)]).toEqual([0, 0]);
    for (const { id } of [a, b]) expect(await status(x.coach.id, id)).toBe(404);
    const { rows } = await admin<{ n: number }>(
      `SELECT count(*)::int AS n FROM history.record_changes
       WHERE table_name IN ('public.given_programmes', 'public.given_programme_answers')
         AND (old_values::text LIKE $1 OR new_values::text LIKE $1)`,
      [`%${x.adult.id}%`],
    );
    expect(rows[0]!.n).toBe(0);
    // Erasing the leader takes the pictures and what was for one person, not the copies.
    const picture = await media(x.colleague.id);
    const team = await give(x.colleague.id, x.groupId, content([picture]));
    await consent(x.teen.id);
    const copy = await accept(x.teen.id, team);
    await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [x.colleague.id]);
    expect(await mediaLeft(picture)).toBe(false);
    expect(
      await ok<TrainingProgramme>(x.teen.id, "GET", `/me/training-programmes/${copy.id}`),
    ).toMatchObject({
      content: { title: SECRET },
      media: [],
      given: { author: { displayName: "" } },
    });
  });
});

describe("the daily clean-up", () => {
  it("takes what nobody answered, what is over and old reports, and leaves the copies", async () => {
    const x = await world();
    for (const p of [x.adult, x.mate, x.teen]) await consent(p.id);
    const old = await give(x.coach.id, x.groupId);
    const copy = await accept(x.adult.id, old);
    const young = await give(x.coach.id, x.groupId);
    const unanswered = await giveOne(x.coach.id, x.groupId, x.adult.id);
    const fresh = await giveOne(x.coach.id, x.groupId, x.mate.id);
    const added = await giveOne(x.coach.id, x.groupId, x.teen.id);
    const teens = await accept(x.teen.id, added);
    const age = (id: string, days: number) =>
      admin("UPDATE given_programmes SET created_at = $2 WHERE id = $1", [
        id,
        new Date(Date.now() - days * DAY),
      ]);
    await age(old.id, 370);
    await age(young.id, 300);
    await age(unanswered.id, 31);
    await age(added.id, 31);
    await admin("UPDATE given_programmes SET readable_until = current_date - 2 WHERE id = $1", [
      fresh.id,
    ]);
    const clean = () =>
      t.db.withSystem("test", {}, async (tx) => {
        const { rows } = await tx.execute<{ programmes: number; reports: number }>(
          sql`SELECT * FROM app.clean_up_given_programmes()`,
        );
        return rows[0]!;
      });
    // Other tests have left some of their own.
    expect((await clean()).programmes).toBeGreaterThanOrEqual(3);
    const left = async () =>
      (
        await admin<{ id: string }>(
          "SELECT id FROM given_programmes WHERE club_id = $1 ORDER BY id",
          [x.club.id],
        )
      ).rows.map((r) => r.id);
    expect(await left()).toEqual([young.id, added.id].sort());
    expect((await own(x.adult.id)).items.map((i) => i.id)).toEqual([copy.id]);

    await ok(x.mate.id, "POST", `${GIVEN}/${young.id}/report`, { reason: "other" });
    await admin("UPDATE given_programmes SET created_at = now() - interval '2 years'");
    // The writer has left the group: gone, but the person's copy stays; a reported one waits.
    await admin("UPDATE group_memberships SET valid_to = now() WHERE person_id = $1", [x.coach.id]);
    await clean();
    expect((await own(x.teen.id)).items.map((i) => i.id)).toEqual([teens.id]);
    await admin(
      `UPDATE given_programme_reports SET status = 'closed', outcome = 'no_action',
         closed_by_person_id = $2, closed_at = now() - interval '13 months' WHERE club_id = $1`,
      [x.club.id, x.officer.id],
    );
    expect((await clean()).reports).toBe(1);
  });
});
