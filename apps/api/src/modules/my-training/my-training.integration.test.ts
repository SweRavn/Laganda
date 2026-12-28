// SPDX-License-Identifier: AGPL-3.0-only
// "Min träning" (P3.25 part A, ADR 0082) through the HTTP API. Nobody but the
// person, and a child's parents and legal guardians, reaches a workout: every
// address is walked as a leader, a club manager, a relative and an operator.
// Who consents follows the age; a guardian of somebody from 13 reads without
// the note. The clubs' sessions are beside the workouts and unchanged by
// them. Merging, taking the consent back and erasure take everything along.

import { COUNTRY_PACKS } from "@laganda/country-packs";
import { sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { createKeyring, generateKeyBase64, parseMasterKeys } from "@laganda/server-kit/crypto";
import {
  type MyTraining,
  ON_BEHALF_OF_HEADER,
  uuidv7,
  type Workout,
  type WorkoutPage,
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
import { TRAINING_AGES, trainingAge, trainingRights } from "../authorization/index.ts";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;
let env: Record<string, string>;

beforeAll(async () => {
  t = await createTestDatabase();
  // One set of keys for the app and the services (both read what is sealed).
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
const detail = (res: { json: <T>() => T }) => res.json<{ detail?: string }>().detail;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
const RANGE = () => `from=${at(-20 * DAY)}&to=${at(10 * DAY)}`;
const NOTE = "Ont i knät på slutet";

/** A birth date that makes the person this old today. */
const bornYearsAgo = (years: number, days = 0) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const run = (more: Record<string, unknown> = {}) => ({
  clientId: uuidv7(),
  form: "run",
  startedAt: at(-DAY),
  timeZone: "Europe/Stockholm",
  distanceM: 5200,
  durationS: 1690,
  climbM: 40,
  title: "Morgonrunda",
  note: NOTE,
  feeling: "hard",
  pulse: 151,
  ...more,
});

async function consent(by: string, personId?: string) {
  const res = await api(by, "PUT", "/me/training/consent", {
    textVersion: 1,
    ...(personId ? { personId } : {}),
  });
  expect(res.statusCode, res.body).toBe(204);
}
async function add(by: string, more: Record<string, unknown> = {}): Promise<Workout> {
  const res = await api(by, "POST", "/me/workouts", run(more));
  expect(res.statusCode, res.body).toBe(200);
  return res.json<Workout>();
}
const overview = async (by: string, personId?: string) =>
  api(by, "GET", `/me/training?${RANGE()}${personId ? `&personId=${personId}` : ""}`);
const count = async (table: "workouts" | "training_consents", personId: string) =>
  (
    await t.query<{ n: number }>(
      "admin",
      `SELECT count(*)::int AS n FROM ${table} WHERE person_id = $1`,
      [personId],
    )
  ).rows[0]!.n;

interface Family {
  club: BuiltClub;
  groupId: string;
  coach: BuiltPerson;
  adult: BuiltPerson;
  parent: BuiltPerson;
  relative: BuiltPerson;
  child: { id: string };
  teen: { id: string };
}

async function family(): Promise<Family> {
  const club = await buildClub(s);
  const group = await s.groups.createGroup(club.ctx, { name: "F2015", kind: "team" });
  const join = async (personId: string, fn?: "head_coach") => {
    await s.memberships.addMember(club.ctx, personId);
    await s.memberships.addToGroup(club.ctx, group.id, personId, fn ?? "member");
  };
  const coach = await buildPerson(s);
  await join(coach.id, "head_coach");
  const adult = await buildPerson(s);
  await join(adult.id);
  const parent = await buildPerson(s);
  const addChild = async (givenName: string, birthDate: string) => {
    const { child } = await s.guardianships.addChild(actor(parent.id), {
      givenName,
      familyName: parent.familyName,
      birthDate,
    });
    await join(child.id);
    return child;
  };
  const child = await addChild("Alva", bornYearsAgo(11, -40));
  const teen = await addChild("Oskar", bornYearsAgo(15, -40));
  const relative = await buildPerson(s);
  for (const ward of [child, teen]) {
    await s.guardianships.addGuardian(actor(parent.id), {
      guardianPersonId: relative.id,
      wardPersonId: ward.id,
      kind: "relative",
      rights: ["view_schedule", "see_medical"],
    });
  }
  await t.query(
    "admin",
    "UPDATE group_memberships SET valid_from = now() - interval '60 days' WHERE group_id = $1",
    [group.id],
  );
  return { club, groupId: group.id, coach, adult, parent, relative, child, teen };
}

async function session(
  x: Family,
  startsAt: number,
  more: Record<string, unknown> = {},
): Promise<string> {
  const res = await api(x.coach.id, "POST", `/groups/${x.groupId}/activities`, {
    kind: "training",
    title: "Träning",
    startsAt: at(startsAt),
    endsAt: at(startsAt + HOUR),
    ...more,
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<{ id: string }>().id;
}
async function mark(x: Family, activityId: string, personId: string, status: string) {
  const res = await api(x.coach.id, "PUT", `/activities/${activityId}/attendance`, {
    marks: [{ personId, status, recordedAt: at(0) }],
  });
  expect(res.statusCode, res.body).toBe(200);
}

describe("one's own workouts", () => {
  it("need the consent first, and the text that is in use", async () => {
    const me = await buildPerson(s);
    const before = (await overview(me.id)).json<MyTraining>();
    expect(before.people).toHaveLength(1);
    expect(before.people[0]).toMatchObject({
      self: true,
      consentedAt: null,
      canConsent: true,
      audience: "self",
    });
    const refused = await api(me.id, "POST", "/me/workouts", run());
    expect(refused.statusCode).toBe(409);
    expect(detail(refused)).toBe("training_consent_required");
    const old = await api(me.id, "PUT", "/me/training/consent", { textVersion: 2 });
    expect(detail(old)).toBe("training_consent_text");
    expect(await count("training_consents", me.id)).toBe(0);
    await consent(me.id);
    await consent(me.id);
    expect(await count("training_consents", me.id)).toBe(1);
  });

  it("are added once per client ID, read, changed and deleted", async () => {
    const me = await buildPerson(s);
    await consent(me.id);
    const sent = run();
    const first = await api(me.id, "POST", "/me/workouts", sent);
    const again = await api(me.id, "POST", "/me/workouts", { ...sent, title: "Another" });
    expect(again.json<Workout>()).toEqual(first.json<Workout>());
    expect(await count("workouts", me.id)).toBe(1);
    const workout = first.json<Workout>();
    expect(workout).toMatchObject({
      personId: me.id,
      form: "run",
      distanceM: 5200,
      title: "Morgonrunda",
      note: NOTE,
      feeling: "hard",
      pulse: 151,
      audience: "self",
      canManage: true,
      source: "manual",
    });

    const { clientId: _, ...fields } = run({ title: "Kvällsrunda", note: null, distanceM: 6000 });
    const changed = await api(me.id, "PATCH", `/me/workouts/${workout.id}`, fields);
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json<Workout>()).toMatchObject({
      title: "Kvällsrunda",
      note: null,
      distanceM: 6000,
    });

    const swim = await add(me.id, {
      form: "swim",
      distanceM: 7,
      climbM: null,
      measures: { poolLengthM: 25, lengths: 40, stroke: "mixed" },
    });
    expect(swim.distanceM).toBe(1000);
    const wrong = await api(me.id, "POST", "/me/workouts", run({ measures: { lengths: 4 } }));
    expect(wrong.statusCode).toBe(400);

    const view = (await overview(me.id)).json<MyTraining>();
    expect(view.workouts.map((w) => w.id)).toEqual(expect.arrayContaining([workout.id, swim.id]));
    expect(view.sums.forms).toEqual(
      expect.arrayContaining([
        { form: "run", count: 1, durationS: 1690, distanceM: 6000, climbM: 40 },
        { form: "swim", count: 1, durationS: 1690, distanceM: 1000, climbM: 0 },
      ]),
    );
    expect(view.sums.sessions.count).toBe(0);

    expect((await api(me.id, "DELETE", `/me/workouts/${workout.id}`)).statusCode).toBe(204);
    expect((await api(me.id, "GET", `/me/workouts/${workout.id}`)).statusCode).toBe(404);
  });

  it("are listed newest first, a page at a time, also at the same moment", async () => {
    const me = await buildPerson(s);
    await consent(me.id);
    const same = at(-3 * DAY);
    const ids = [];
    for (const startedAt of [at(-DAY), same, same, same, at(-5 * DAY)]) {
      ids.push((await add(me.id, { startedAt })).id);
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: WorkoutPage = (
        await api(me.id, "GET", `/me/workouts?limit=2${cursor ? `&cursor=${cursor}` : ""}`)
      ).json<WorkoutPage>();
      seen.push(...page.items.map((w) => w.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(5);
    expect([...seen].sort()).toEqual([...ids].sort());
    expect([seen[0], seen[4]]).toEqual([ids[0], ids[4]]);
  });

  it("are sealed where they are kept, and neither the history nor the log says anything", async () => {
    const me = await buildPerson(s);
    await consent(me.id);
    const workout = await add(me.id);
    await api(me.id, "PATCH", `/me/workouts/${workout.id}`, {
      form: "run",
      startedAt: workout.startedAt,
      timeZone: workout.timeZone,
      distanceM: 9999,
    });
    const { rows } = await t.query<{ everything: string }>(
      "admin",
      `SELECT (SELECT coalesce(string_agg(w::text, ' '), '') FROM workouts w WHERE person_id = $1)
         || (SELECT coalesce(string_agg(a::text, ' '), '') FROM audit.events a
             WHERE resource_id = $2::uuid) AS everything`,
      [me.id, workout.id],
    );
    for (const secret of ["Morgonrunda", "knät", "hard"]) {
      expect(rows[0]!.everything).not.toContain(secret);
    }
    const { rows: history } = await t.query<{ row: string }>(
      "admin",
      `SELECT h::text AS row FROM history.record_changes h
       WHERE table_name = 'public.workouts' AND record_id = $1`,
      [workout.id],
    );
    expect(history.length).toBeGreaterThanOrEqual(2);
    for (const { row } of history) {
      for (const secret of ["5200", "9999", "Stockholm", "Morgonrunda"]) {
        expect(row).not.toContain(secret);
      }
    }
  });

  it("are all deleted when the consent is taken back", async () => {
    const me = await buildPerson(s);
    await consent(me.id);
    await add(me.id);
    await add(me.id);
    expect((await api(me.id, "DELETE", "/me/training/consent")).statusCode).toBe(204);
    expect(await count("workouts", me.id)).toBe(0);
    expect(await count("training_consents", me.id)).toBe(0);
    expect((await overview(me.id)).json<MyTraining>().people[0]!.consentedAt).toBeNull();
  });
});

describe("children", () => {
  it("below 13: a guardian says yes and writes; a relative does not know", async () => {
    const x = await family();
    // The child, with a login of their own, cannot say yes.
    const own = await api(x.child.id, "PUT", "/me/training/consent", { textVersion: 1 });
    expect(own.statusCode).toBe(403);
    expect(detail(own)).toBe("training_consent_age");
    const relative = await api(x.relative.id, "PUT", "/me/training/consent", {
      textVersion: 1,
      personId: x.child.id,
    });
    expect(relative.statusCode).toBe(404);

    await consent(x.parent.id, x.child.id);
    const workout = await add(x.parent.id, { personId: x.child.id });
    expect(workout).toMatchObject({ note: NOTE, audience: "guardians", canManage: true });
    const mine = (await overview(x.child.id)).json<MyTraining>();
    expect(mine.workouts.map((w) => w.id)).toEqual([workout.id]);
    expect(mine.people[0]).toMatchObject({ canConsent: false, canManage: true });

    // The same acting for the child as through the parameter.
    const acting = await api(x.parent.id, "GET", `/me/training?${RANGE()}`, undefined, {
      onBehalfOf: x.child.id,
    });
    expect(acting.json<MyTraining>().personId).toBe(x.child.id);

    const people = (await overview(x.relative.id)).json<MyTraining>().people;
    expect(people.map((p) => p.person.id)).toEqual([x.relative.id]);
  });

  it("from 13: they decide, and a guardian reads what was done, not how it felt", async () => {
    const x = await family();
    const parent = await api(x.parent.id, "PUT", "/me/training/consent", {
      textVersion: 1,
      personId: x.teen.id,
    });
    expect(parent.statusCode).toBe(403);
    expect(detail(parent)).toBe("training_consent_age");

    await consent(x.teen.id);
    const workout = await add(x.teen.id);
    expect(workout).toMatchObject({ note: NOTE, audience: "guardians_limited" });

    const read = await api(x.parent.id, "GET", `/me/workouts/${workout.id}`);
    expect(read.statusCode).toBe(200);
    expect(read.json<Workout>()).toMatchObject({
      note: null,
      feeling: null,
      pulse: null,
      title: "Morgonrunda",
      canManage: false,
    });
    for (const body of [
      (await overview(x.parent.id, x.teen.id)).body,
      (await api(x.parent.id, "GET", `/me/workouts?personId=${x.teen.id}`)).body,
    ]) {
      expect(body).toContain(workout.id);
      expect(body).not.toContain(NOTE);
    }
    const { clientId: _, ...fields } = run();
    for (const [method, url, body] of [
      ["PATCH", `/me/workouts/${workout.id}`, fields],
      ["DELETE", `/me/workouts/${workout.id}`, undefined],
      ["POST", "/me/workouts", run({ personId: x.teen.id })],
      ["DELETE", `/me/training/consent?personId=${x.teen.id}`, undefined],
    ] as const) {
      expect((await api(x.parent.id, method, url, body)).statusCode, `${method} ${url}`).toBe(403);
    }
    expect(await count("workouts", x.teen.id)).toBe(1);
  });

  it("from 18: the guardians see nothing", async () => {
    const x = await family();
    await consent(x.teen.id);
    const workout = await add(x.teen.id);
    await t.query("admin", "UPDATE people SET birth_date = $2 WHERE id = $1", [
      x.teen.id,
      bornYearsAgo(18),
    ]);
    // Another process has the parent's rights cached for a moment; the rows are gone at once.
    const people = (await overview(x.parent.id)).json<MyTraining>().people;
    expect(people.map((p) => p.person.id)).not.toContain(x.teen.id);
    expect((await api(x.parent.id, "GET", `/me/workouts/${workout.id}`)).statusCode).toBe(404);
    expect((await overview(x.teen.id)).json<MyTraining>().workouts).toHaveLength(1);
  });

  it("the ages are the same in the API, the database and every country pack", async () => {
    for (const pack of Object.values(COUNTRY_PACKS)) {
      expect({ consent: pack.ageRules.consentAge, adult: pack.ageRules.adultAge }).toEqual(
        TRAINING_AGES,
      );
    }
    const { rows } = await t.query<{ consent: number }>(
      "admin",
      "SELECT app.training_consent_age() AS consent",
    );
    expect(rows[0]!.consent).toBe(TRAINING_AGES.consent);

    // Around both birthdays, and a birthday on 29 February.
    const x = await family();
    for (const birthDate of [
      bornYearsAgo(13),
      bornYearsAgo(13, 1),
      bornYearsAgo(18),
      bornYearsAgo(18, 1),
      "2012-02-29",
      "2008-02-29",
      null,
    ]) {
      await t.query("admin", "UPDATE people SET birth_date = $2 WHERE id = $1", [
        x.child.id,
        birthDate,
      ]);
      const inDatabase = await t.db.withActor(actor(x.parent.id), async (tx) => {
        const { rows: found } = await tx.execute<{ read: boolean; manage: boolean }>(sql`
          SELECT app.may_read_training(${x.child.id}::uuid) AS read,
            ${x.child.id}::uuid = ANY (app.training_people(app.training_consent_age())) AS manage`);
        return found[0]!;
      });
      const { read, manage } = trainingRights({
        self: false,
        guardian: true,
        age: trainingAge(birthDate),
      });
      expect(inDatabase, String(birthDate)).toEqual({ read, manage });
    }
  });
});

describe("nobody else", () => {
  it("reaches a workout through any address, whatever they are at the club", async () => {
    const x = await family();
    const operator = await buildPerson(s);
    await addOperator(t, operator.id);
    await consent(x.adult.id);
    const workout = await add(x.adult.id);
    await consent(x.teen.id);
    const teens = await add(x.teen.id);
    const { clientId: _, ...fields } = run();
    const others = {
      leader: x.coach.id,
      "club manager": x.club.manager.id,
      relative: x.relative.id,
      "another member": x.parent.id,
      operator: operator.id,
    };
    for (const [role, id] of Object.entries(others)) {
      for (const [target, workoutId] of [
        [x.adult.id, workout.id],
        ...(role === "another member" ? [] : [[x.teen.id, teens.id] as const]),
      ] as const) {
        const walk: [Method, string, unknown?][] = [
          ["GET", `/me/training?${RANGE()}&personId=${target}`],
          ["PUT", "/me/training/consent", { textVersion: 1, personId: target }],
          ["DELETE", `/me/training/consent?personId=${target}`],
          ["GET", `/me/workouts?personId=${target}`],
          ["POST", "/me/workouts", run({ personId: target })],
          ["GET", `/me/workouts/${workoutId}`],
          ["PATCH", `/me/workouts/${workoutId}`, fields],
          ["DELETE", `/me/workouts/${workoutId}`],
        ];
        for (const [method, url, body] of walk) {
          const res = await api(id, method, url, body);
          expect(res.statusCode, `${role}: ${method} ${url}`).toBe(404);
          expect(res.body).not.toContain("Morgonrunda");
        }
      }
      // Nor under their own name: the overview is their own, empty.
      const own = (await overview(id)).json<MyTraining>();
      expect(own.workouts, role).toEqual([]);
      expect(own.people.map((p) => p.person.id)).not.toContain(x.adult.id);
    }
    expect(await count("workouts", x.adult.id)).toBe(1);
  });

  it("reads a row, also with the database's own tools of the application", async () => {
    const x = await family();
    await consent(x.adult.id);
    await add(x.adult.id);
    for (const by of [x.club.ctx, actor(x.coach.id, x.club.id)]) {
      const seen = await t.db.withTenant(by, async (tx) => {
        const { rows } = await tx.execute<{ w: number; c: number }>(sql`
          SELECT (SELECT count(*)::int FROM public.workouts) AS w,
            (SELECT count(*)::int FROM public.training_consents) AS c`);
        return rows[0]!;
      });
      expect(seen).toEqual({ w: 0, c: 0 });
    }
  });

  it("finds the addresses while the tool is switched off", async () => {
    const off = await createTestApp({ ...env, FEATURE_MY_TRAINING: "false" });
    try {
      const me = await buildPerson(s);
      const options = { on: off };
      const id = uuidv7();
      const { clientId: _, ...fields } = run();
      for (const [method, url, body] of [
        ["GET", `/me/training?${RANGE()}`],
        ["PUT", "/me/training/consent", { textVersion: 1 }],
        ["DELETE", "/me/training/consent"],
        ["GET", "/me/workouts"],
        ["POST", "/me/workouts", run()],
        ["GET", `/me/workouts/${id}`],
        ["PATCH", `/me/workouts/${id}`, fields],
        ["DELETE", `/me/workouts/${id}`],
      ] as [Method, string, unknown?][]) {
        expect((await api(me.id, method, url, body, options)).statusCode, url).toBe(404);
      }
      const flags = async (on: TestApp) =>
        (await api(me.id, "GET", "/me", undefined, { on })).json<{ myTraining?: boolean }>();
      expect((await flags(off)).myTraining ?? false).toBe(false);
      expect((await flags(app)).myTraining).toBe(true);
    } finally {
      await off.close();
    }
  });
});

describe("the clubs' sessions", () => {
  it("are beside the workouts: taken part in, said yes to, coming; never others", async () => {
    const x = await family();
    const attended = await session(x, -6 * DAY, { title: "Var med" });
    const absent = await session(x, -5 * DAY, { title: "Borta" });
    const saidYes = await session(x, -4 * DAY, { title: "Sa ja" });
    await session(x, -3 * DAY, { title: "Inget svar" });
    const coming = await session(x, 2 * DAY, { title: "Kommer" });
    const saidNo = await session(x, 3 * DAY, { title: "Sa nej" });
    const cancelled = await session(x, 4 * DAY, { title: "Inställd" });
    const meeting = await session(x, -2 * DAY, { title: "Möte", kind: "meeting" });
    await mark(x, attended, x.adult.id, "present");
    await mark(x, absent, x.adult.id, "absent");
    await mark(x, meeting, x.adult.id, "present");
    await t.query(
      "admin",
      `INSERT INTO activity_responses (club_id, activity_id, person_id, status, responded_by_person_id)
       SELECT $1, a, $4, s, $4 FROM (VALUES ($2::uuid, 'attending'), ($3::uuid, 'not_attending')) v (a, s)`,
      [x.club.id, saidYes, saidNo, x.adult.id],
    );
    const off = await api(x.coach.id, "POST", `/activities/${cancelled}/cancel`, {});
    expect(off.statusCode, off.body).toBeLessThan(300);

    // Nothing before the consent: the page is about saying yes first.
    expect((await overview(x.adult.id)).json<MyTraining>().sessions).toEqual([]);
    await consent(x.adult.id);
    const view = (await overview(x.adult.id)).json<MyTraining>();
    expect(view.sessions.map((e) => [e.title, e.state])).toEqual([
      ["Var med", "attended"],
      ["Sa ja", "said_yes"],
      ["Kommer", "coming"],
    ]);
    expect(view.sessions[0]).toMatchObject({ activityId: attended, clubName: x.club.name });
    expect(view.sessions[2]!.activityId).toBe(coming);
    expect(view.sums.sessions).toEqual({ count: 2, durationS: 7200 });
    expect(view.sums.forms).toEqual([]);

    // The leader led it: that is not their own training.
    await consent(x.coach.id);
    expect(
      (await overview(x.coach.id)).json<MyTraining>().sessions.map((e) => e.title),
    ).not.toContain("Var med");
  });

  it("get one's own result, which changes nothing at the club", async () => {
    const x = await family();
    const attended = await session(x, -6 * DAY);
    const other = await session(x, -5 * DAY);
    await mark(x, attended, x.adult.id, "present");
    await consent(x.adult.id);
    const [from, to] = [at(-20 * DAY), at(0)];
    const club = async () => [
      (await api(x.coach.id, "GET", `/activities/${attended}/attendance`)).body,
      (await api(x.coach.id, "GET", `/groups/${x.groupId}/attendance?from=${from}&to=${to}`)).body,
    ];
    const before = await club();
    expect(before[1]).toContain(x.adult.id);

    const workout = await add(x.adult.id, { activityId: attended });
    expect(workout.activityId).toBe(attended);
    await add(x.adult.id);
    expect(await club()).toEqual(before);
    const view = (await overview(x.adult.id)).json<MyTraining>();
    expect(view.sums).toMatchObject({ sessions: { count: 1 }, forms: [{ count: 2 }] });

    // Not a session one was not at, and not one's own to point at.
    for (const activityId of [other, uuidv7()]) {
      const res = await api(x.adult.id, "POST", "/me/workouts", run({ activityId }));
      expect(detail(res)).toBe("training_session_unknown");
    }
  });

  it("are the child's for a guardian, not the guardian's", async () => {
    const x = await family();
    const attended = await session(x, -6 * DAY);
    await mark(x, attended, x.child.id, "present");
    await consent(x.parent.id, x.child.id);
    await consent(x.parent.id);
    expect((await overview(x.parent.id)).json<MyTraining>().sessions).toEqual([]);
    expect(
      (await overview(x.parent.id, x.child.id))
        .json<MyTraining>()
        .sessions.map((e) => e.activityId),
    ).toEqual([attended]);
  });
});

describe("merging, export and erasure", () => {
  it("a merge takes the training along, and undoing it gives it back", async () => {
    const club = await buildClub(s);
    const kept = await buildPerson(s, { birthDate: "1990-01-01" });
    const person = { givenName: kept.givenName, familyName: kept.familyName };
    const duplicate = await buildPerson(s, { ...person, birthDate: "1990-01-01" });
    for (const p of [kept, duplicate]) await s.memberships.addMember(club.ctx, p.id);
    await consent(duplicate.id);
    const workout = await add(duplicate.id);
    // By a club manager, who does not see that there is anything.
    const { rows: accounts } = await t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM accounts WHERE person_id = ANY ($1)",
      [[kept.id, duplicate.id]],
    );
    expect(accounts[0]!.n).toBe(2);
    await t.query("admin", "DELETE FROM accounts WHERE person_id = $1", [duplicate.id]);
    const merge = await s.merge.merge(club.ctx, kept.id, duplicate.id);
    expect(await count("workouts", kept.id)).toBe(1);
    expect(await count("training_consents", kept.id)).toBe(1);
    expect((await api(kept.id, "GET", `/me/workouts/${workout.id}`)).json<Workout>().note).toBe(
      NOTE,
    );
    await s.merge.undo(club.ctx, merge.id);
    expect(await count("workouts", kept.id)).toBe(0);
    expect(await count("workouts", duplicate.id)).toBe(1);
    expect(await count("training_consents", duplicate.id)).toBe(1);
  });

  it("the file with one's data has the workouts, for a guardian without the note", async () => {
    const x = await family();
    await consent(x.teen.id);
    await add(x.teen.id);
    const file = (requesterId: string, personId: string) =>
      t.db.withActor(actor(requesterId), (tx) =>
        s.myTraining.exportInTx(tx, personId, requesterId),
      );
    expect((await file(x.teen.id, x.teen.id))!.workouts[0]).toMatchObject({
      form: "run",
      note: NOTE,
    });
    const parents = await file(x.parent.id, x.teen.id);
    expect(parents!.workouts[0]).toMatchObject({ form: "run", note: null });
    expect(await file(x.coach.id, x.teen.id)).toBeNull();
  });

  it("erasing the person deletes everything, also in the history", async () => {
    const me = await buildPerson(s);
    await consent(me.id);
    const workout = await add(me.id);
    const id = workout.id;
    await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [me.id]);
    expect(await count("workouts", me.id)).toBe(0);
    expect(await count("training_consents", me.id)).toBe(0);
    const { rows } = await t.query<{ n: number }>(
      "admin",
      `SELECT count(*)::int AS n FROM history.record_changes
       WHERE table_name = 'public.workouts' AND record_id = $1`,
      [id],
    );
    expect(rows[0]!.n).toBe(0);
  });
});
