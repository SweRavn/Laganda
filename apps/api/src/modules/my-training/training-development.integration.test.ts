// SPDX-License-Identifier: AGPL-3.0-only
// "Min utveckling över tid" and splits in "Min träning" (P3.38 part D, ADR 0100
// decision 8; docs/dpia-my-training.md, section 15) through the HTTP API and
// with the database's own rules. It is the person's own, from 16: every
// address is walked as a guardian, a leader, a friend's equal, an operator and
// somebody too young, and a guardian's page does not change by a letter. The
// splits go to a leader only with the kind "splits", and never to a friend.

import { type SQL, sql, type Tx } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { createKeyring, generateKeyBase64, parseMasterKeys } from "@laganda/server-kit/crypto";
import {
  type ExerciseDevelopment,
  type FormDevelopment,
  lastMonths,
  mayHaveDevelopment,
  type MyTraining,
  ON_BEHALF_OF_HEADER,
  TRAINING_CONSENT_TEXT_VERSION,
  TRAINING_DETAIL_TEXT_VERSION,
  TRAINING_DEVELOPMENT_AGE,
  type TrainingDevelopment,
  uuidv7,
  type Workout,
  type WorkoutPage,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { actor, buildClub, buildPerson, type BuiltPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";
import * as repo from "./training-development.repository.ts";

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
): Promise<T> {
  const res = await api(personId, method, url, body);
  expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeLessThan(300);
  return res.body ? res.json<T>() : (null as T);
}
const admin = <R extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
) => t.query<R>("admin", text, values);

const DAY = 86_400_000;
const STOCKHOLM = "Europe/Stockholm";
const DEVELOPMENT = "/me/training/development";
const dayIn = (timeZone: string, atMs = Date.now()) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone }).format(new Date(atMs));
const plusDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
/** Born so that the person turns `years` today, `days` from now where the zone is. */
const born = (years: number, days = 0, timeZone = STOCKHOLM) => {
  const day = plusDays(dayIn(timeZone), days);
  const year = Number(day.slice(0, 4)) - years;
  // Nobody was born on 29 February in a year without one: the day before is as old.
  return `${year}${day.slice(4)}`.replace(/^(\d+)-02-29$/, (all, y: string) =>
    Number(y) % 4 === 0 ? all : `${y}-02-28`,
  );
};
const setBirthDate = (personId: string, birthDate: string | null) =>
  admin("UPDATE people SET birth_date = $2 WHERE id = $1", [personId, birthDate]);

const workout = (more: Record<string, unknown> = {}): Record<string, unknown> => ({
  clientId: uuidv7(),
  form: "run",
  startedAt: new Date(Date.now() - DAY).toISOString(),
  timeZone: STOCKHOLM,
  distanceM: 7500,
  durationS: 2700,
  ...more,
});
const fast = (distanceM: number | null, durationS: number | null, rest = false) => ({
  distanceM,
  durationS,
  rest,
});
const SPLITS = [fast(1000, 240), fast(null, 90, true), fast(1000, 236)];
const add = (by: string, more: Record<string, unknown> = {}) =>
  ok<Workout>(by, "POST", "/me/workouts", workout(more));
const consent = (by: string) =>
  ok(by, "PUT", "/me/training/consent", { textVersion: TRAINING_CONSENT_TEXT_VERSION });
const turnOn = (by: string) =>
  ok(by, "PUT", DEVELOPMENT, { textVersion: TRAINING_DETAIL_TEXT_VERSION });
const figures = (by: string, form = "run") =>
  ok<FormDevelopment>(by, "GET", `${DEVELOPMENT}/${form}`);
const overview = (by: string, personId?: string) => {
  const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
  return api(
    by,
    "GET",
    `/me/training?from=${at(-20)}&to=${at(10)}${personId ? `&personId=${personId}` : ""}`,
  );
};
const choices = async (personId: string) =>
  (
    await admin<{ n: number }>(
      "SELECT count(*)::int AS n FROM training_development_choices WHERE person_id = $1",
      [personId],
    )
  ).rows[0]!.n;

/** Somebody of an age with the consent for "Min träning", and it turned on when they may. */
async function somebody(birthDate = born(30), on = true): Promise<BuiltPerson> {
  const me = await buildPerson(s, { birthDate });
  await consent(me.id);
  if (on) await turnOn(me.id);
  return me;
}

describe("the choice", () => {
  it("is off until one says yes to the text in use, and is deleted when it is turned off", async () => {
    const me = await somebody(born(30), false);
    await add(me.id);
    const off = { on: false, chosenAt: null, textVersion: null, forms: [], exercises: false };
    expect(await ok(me.id, "GET", DEVELOPMENT)).toEqual(off);
    expect((await overview(me.id)).json<MyTraining>().development).toEqual({ on: false });
    expect((await api(me.id, "GET", `${DEVELOPMENT}/run`)).statusCode).toBe(404);

    const other = await api(me.id, "PUT", DEVELOPMENT, { textVersion: 99 });
    expect([other.statusCode, other.json<{ detail: string }>().detail]).toEqual([
      409,
      "training_consent_text",
    ]);
    await turnOn(me.id);
    await turnOn(me.id);
    expect(await choices(me.id)).toBe(1);
    expect(await ok<TrainingDevelopment>(me.id, "GET", DEVELOPMENT)).toMatchObject({
      on: true,
      textVersion: TRAINING_DETAIL_TEXT_VERSION,
      forms: ["run"],
      exercises: false,
    });
    expect((await overview(me.id)).json<MyTraining>().development).toEqual({ on: true });
    const shown = await api(me.id, "GET", `${DEVELOPMENT}/run`);
    expect([shown.statusCode, shown.headers["cache-control"]]).toEqual([200, "no-store"]);

    await ok(me.id, "DELETE", DEVELOPMENT);
    await ok(me.id, "DELETE", DEVELOPMENT);
    expect(await choices(me.id)).toBe(0);
    expect(await ok(me.id, "GET", DEVELOPMENT)).toEqual(off);
    expect((await api(me.id, "GET", `${DEVELOPMENT}/run`)).statusCode).toBe(404);
    // The workouts are not touched.
    expect((await ok<WorkoutPage>(me.id, "GET", "/me/workouts")).items).toHaveLength(1);
  });

  it("needs the consent for Min träning, and is gone with it", async () => {
    const me = await buildPerson(s, { birthDate: born(30) });
    const without = await api(me.id, "PUT", DEVELOPMENT, {
      textVersion: TRAINING_DETAIL_TEXT_VERSION,
    });
    expect(without.json<{ detail: string }>().detail).toBe("training_consent_required");
    expect((await api(me.id, "GET", DEVELOPMENT)).statusCode).toBe(404);
    expect((await overview(me.id)).json<MyTraining>().development).toBeNull();
    await consent(me.id);
    await turnOn(me.id);
    await add(me.id, { splits: SPLITS });
    await ok(me.id, "DELETE", "/me/training/consent");
    expect(await choices(me.id)).toBe(0);
    // A new consent does not bring it back.
    await consent(me.id);
    expect(await ok(me.id, "GET", DEVELOPMENT)).toMatchObject({ on: false });
  });

  it("leaves no trace of itself in a history or a club's log", async () => {
    const me = await somebody();
    await ok(me.id, "DELETE", DEVELOPMENT);
    const { rows: history } = await admin<{ row: string }>(
      `SELECT c::text AS row FROM history.record_changes c
       WHERE table_name = 'public.training_development_choices'`,
    );
    expect(history.length).toBeGreaterThan(0);
    const { rows: log } = await admin<{ action: string; club_id: string | null; row: string }>(
      `SELECT action, club_id, e::text AS row FROM audit.events e
       WHERE resource_type = 'training_development_choice' AND actor_person_id = $1
       ORDER BY id`,
      [me.id],
    );
    expect(log.map((e) => [e.action, e.club_id])).toEqual([
      ["training_development.given", null],
      ["training_development.withdrawn", null],
    ]);
  });
});

describe("the age", () => {
  const states = async (personId: string) => {
    const all = await Promise.all([
      api(personId, "GET", DEVELOPMENT),
      api(personId, "PUT", DEVELOPMENT, { textVersion: TRAINING_DETAIL_TEXT_VERSION }),
      api(personId, "GET", `${DEVELOPMENT}/run`),
    ]);
    return all.map((r) => r.statusCode);
  };

  it("is 16 on the birthday, and asked at every request", async () => {
    const eve = await somebody(born(16, 1), false);
    expect(await states(eve.id)).toEqual([404, 404, 404]);
    expect((await overview(eve.id)).json<MyTraining>().development).toBeNull();
    const today = await somebody(born(16));
    await add(today.id);
    expect((await figures(today.id)).longest?.distanceM).toBe(7500);
    // The birth date was wrong: it ends at once, and the old yes is none later.
    await setBirthDate(today.id, born(16, 1));
    expect((await api(today.id, "GET", DEVELOPMENT)).statusCode).toBe(404);
    expect((await api(today.id, "GET", `${DEVELOPMENT}/run`)).statusCode).toBe(404);
    expect((await overview(today.id)).json<MyTraining>().development).toBeNull();
    // Turning off is for everybody.
    await ok(today.id, "DELETE", DEVELOPMENT);
    expect(await choices(today.id)).toBe(0);
    const adult = await somebody(born(18));
    expect(await states(adult.id)).toEqual([200, 204, 200]);
  });

  it("does not take a yes from before the birthday for a yes", async () => {
    const me = await somebody(born(16, -3));
    await admin(
      "UPDATE training_development_choices SET chosen_at = now() - interval '10 days' WHERE person_id = $1",
      [me.id],
    );
    expect(await ok(me.id, "GET", DEVELOPMENT)).toMatchObject({ on: false });
    expect((await api(me.id, "GET", `${DEVELOPMENT}/run`)).statusCode).toBe(404);
    await turnOn(me.id);
    expect(await ok(me.id, "GET", DEVELOPMENT)).toMatchObject({ on: true });
  });

  it("needs a birth date, and says so only to oneself", async () => {
    const me = await somebody(born(30));
    await setBirthDate(me.id, null);
    const res = await api(me.id, "PUT", DEVELOPMENT, { textVersion: TRAINING_DETAIL_TEXT_VERSION });
    expect(res.json<{ detail: string }>().detail).toBe("training_birth_date");
    expect((await api(me.id, "GET", DEVELOPMENT)).statusCode).toBe(404);
  });

  it("is counted where the team is, not by UTC", async () => {
    // The two are always on different days.
    for (const [zone, may] of [
      ["Pacific/Pago_Pago", false],
      ["Pacific/Kiritimati", true],
    ] as const) {
      const club = await buildClub(s);
      await admin("UPDATE clubs SET time_zone = $2 WHERE id = $1", [club.id, zone]);
      const group = await s.groups.createGroup(club.ctx, { name: "P16", kind: "team" });
      const me = await somebody(born(16, 0, "Pacific/Kiritimati"), false);
      await s.memberships.addMember(club.ctx, me.id);
      await s.memberships.addToGroup(club.ctx, group.id, me.id, "member");
      const res = await api(me.id, "GET", DEVELOPMENT);
      expect(res.statusCode, zone).toBe(may ? 200 : 404);
    }
  });

  it("is the same in the API and the database, around every kind of birthday", async () => {
    const me = await buildPerson(s, { birthDate: born(30) });
    const { rows } = await admin<{ n: number }>("SELECT app.training_development_age() AS n");
    expect(rows[0]!.n).toBe(TRAINING_DEVELOPMENT_AGE);
    const today = dayIn(STOCKHOLM);
    const year = Number(today.slice(0, 4));
    const dates = [
      null,
      ...[-2, -1, 0, 1, 2].map((d) => born(16, d)),
      ...[15, 17, 18].map((y) => born(y)),
      `${year - 16 - ((year - 16) % 4)}-02-29`,
      `${year - 16}-12-31`,
      `${year - 16}-01-01`,
    ];
    for (const date of dates) {
      await setBirthDate(me.id, date);
      const state = await t.db.withActor(actor(me.id), (tx) => repo.developmentState(tx));
      expect(state!.today).toBe(today);
      expect(state!.may, String(date)).toBe(mayHaveDevelopment(date, today));
    }
    // Leap days, asked of the database's arithmetic.
    for (const [birth, day] of [
      ["2012-02-29", "2028-02-28"],
      ["2012-02-29", "2028-02-29"],
      ["2084-02-29", "2100-02-28"],
      ["2084-02-29", "2100-03-01"],
    ] as const) {
      const { rows: db } = await admin<{ may: boolean }>(
        "SELECT extract(year FROM age($2::timestamp, $1::timestamp)) >= 16 AS may",
        [birth, day],
      );
      expect(db[0]!.may, day).toBe(mayHaveDevelopment(birth, day));
    }
  });
});

describe("nobody else", () => {
  async function family() {
    const club = await buildClub(s);
    const group = await s.groups.createGroup(club.ctx, { name: "P2010", kind: "team" });
    const parent = await buildPerson(s, { birthDate: born(45) });
    const coach = await buildPerson(s, { birthDate: born(40) });
    const mate = await buildPerson(s, { birthDate: born(17) });
    const operator = await buildPerson(s, { birthDate: born(50) });
    await addOperator(t, operator.id);
    const { child: teen } = await s.guardianships.addChild(actor(parent.id), {
      givenName: "Oskar",
      familyName: parent.familyName,
      birthDate: born(16, -40),
    });
    for (const [id, fn] of [
      [coach.id, "head_coach"],
      [mate.id, "member"],
      [teen.id, "member"],
    ] as const) {
      await s.memberships.addMember(club.ctx, id);
      await s.memberships.addToGroup(club.ctx, group.id, id, fn);
    }
    return { club, group, parent, coach, mate, operator, teen };
  }

  it("gets a figure, or can tell that it is on, whatever they are to the person", async () => {
    const x = await family();
    await consent(x.teen.id);
    const w = await add(x.teen.id, { splits: SPLITS });
    const lifted = await add(x.teen.id, {
      form: "gym",
      distanceM: null,
      exercises: [{ name: "Knäböj", sets: [{ reps: 5, weightG: 55_000, seconds: null }] }],
    });
    const exerciseId = lifted.exercises![0]!.exerciseId;
    const seen = async (by: string) => {
      const range = "from=2026-01-01T00:00:00Z&to=2026-01-20T00:00:00Z";
      const answers = [];
      for (const url of [
        `/me/training?${range}&personId=${x.teen.id}`,
        `/me/workouts?personId=${x.teen.id}`,
        `/me/workouts/${w.id}`,
        `/me/exercises?personId=${x.teen.id}`,
        `/me/exercises/${exerciseId}/progress?personId=${x.teen.id}`,
        `/me/training/shares?personId=${x.teen.id}`,
        `/me/training/friends?personId=${x.teen.id}`,
        "/me",
      ]) {
        const res = await api(by, "GET", url);
        answers.push([
          url,
          res.statusCode,
          res.body.replace(/"(requestId|authTime)":"[^"]*"/g, ""),
        ]);
      }
      return answers;
    };
    const people = {
      guardian: x.parent.id,
      leader: x.coach.id,
      "team mate": x.mate.id,
      "club manager": x.club.manager.id,
      operator: x.operator.id,
    };
    const before = new Map<string, unknown>();
    for (const [role, id] of Object.entries(people)) before.set(role, await seen(id));
    await turnOn(x.teen.id);
    expect((await figures(x.teen.id)).longest?.distanceM).toBe(7500);
    for (const [role, id] of Object.entries(people)) {
      // Not a letter changes when it is turned on.
      expect(await seen(id), role).toEqual(before.get(role));
      for (const personId of [`?personId=${x.teen.id}`, ""]) {
        for (const url of [`${DEVELOPMENT}/run`, `/me/exercises/${exerciseId}/development`]) {
          expect((await api(id, "GET", `${url}${personId}`)).statusCode, `${role} ${url}`).toBe(
            404,
          );
        }
      }
      // And the database gives them neither the choice nor anything to count with.
      const rows = await t.db.withTenant(actor(id, x.club.id), async (tx) => {
        const { rows: r } = await tx.execute<{ c: number; who: string | null }>(sql`
          SELECT (SELECT count(*)::int FROM public.training_development_choices) AS c,
            app.training_development_person() AS who`);
        return r[0]!;
      });
      expect(rows, role).toEqual({ c: 0, who: null });
    }
    // Acting for the child is not being the child.
    for (const [method, url, body] of [
      ["GET", DEVELOPMENT],
      ["PUT", DEVELOPMENT, { textVersion: TRAINING_DETAIL_TEXT_VERSION }],
      ["DELETE", DEVELOPMENT],
      ["GET", `${DEVELOPMENT}/run`],
      ["GET", `/me/exercises/${exerciseId}/development`],
    ] as [Method, string, unknown?][]) {
      const res = await api(x.parent.id, method, url, body, { onBehalfOf: x.teen.id });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
    expect(await choices(x.teen.id)).toBe(1);
    // A guardian sees the splits, as the rest of what was done, and no figures.
    const theirs = await ok<Workout>(x.parent.id, "GET", `/me/workouts/${w.id}`);
    expect(theirs.splits).toEqual(SPLITS);
    expect((await overview(x.parent.id, x.teen.id)).json<MyTraining>().development).toBeNull();
    // The choice cannot be made for somebody else with the application's own role either.
    await expect(
      t.db.withActor(actor(x.parent.id), (tx) =>
        tx.execute(sql`INSERT INTO public.training_development_choices (person_id, text_version)
          VALUES (${x.teen.id}::uuid, 1)`),
      ),
    ).rejects.toThrow();
  });

  it("is told by the file with one's data but oneself", async () => {
    const x = await family();
    await consent(x.teen.id);
    await add(x.teen.id, { splits: SPLITS });
    await turnOn(x.teen.id);
    const file = (by: string) =>
      t.db.withActor(actor(by), (tx) => s.myTraining.exportInTx(tx, x.teen.id, by));
    const own = (await file(x.teen.id))!;
    expect(own.development).toMatchObject({ textVersion: TRAINING_DETAIL_TEXT_VERSION });
    expect(own.workouts[0]!.splits).toEqual(SPLITS);
    const parents = (await file(x.parent.id))!;
    expect(parents.development).toBeNull();
    expect(parents.workouts[0]!.splits).toEqual(SPLITS);
  });

  it("finds the addresses while the function is switched off", async () => {
    const off = await createTestApp({ ...env, FEATURE_MY_TRAINING: "false" });
    try {
      const me = await somebody();
      for (const [method, url, body] of [
        ["GET", DEVELOPMENT],
        ["PUT", DEVELOPMENT, { textVersion: TRAINING_DETAIL_TEXT_VERSION }],
        ["DELETE", DEVELOPMENT],
        ["GET", `${DEVELOPMENT}/run`],
        ["GET", `/me/exercises/${uuidv7()}/development`],
      ] as [Method, string, unknown?][]) {
        expect((await api(me.id, method, url, body, { on: off })).statusCode, url).toBe(404);
      }
      expect(await choices(me.id)).toBe(1);
    } finally {
      await off.close();
    }
  });
});

describe("splits", () => {
  it("are on the workout itself, kept by an app that does not know of them, and removed by []", async () => {
    const me = await somebody(born(30), false);
    const { clientId, ...fields } = workout({ splits: SPLITS });
    const w = await ok<Workout>(me.id, "POST", "/me/workouts", { clientId, ...fields });
    expect(w.splits).toEqual(SPLITS);
    const url = `/me/workouts/${w.id}`;
    const { splits: _, ...older } = fields;
    expect((await ok<Workout>(me.id, "PATCH", url, { ...older, pulse: 150 })).splits).toEqual(
      SPLITS,
    );
    const list = await ok<WorkoutPage>(me.id, "GET", "/me/workouts");
    expect(list.items[0]).not.toHaveProperty("splits");
    expect((await ok<Workout>(me.id, "PATCH", url, { ...older, splits: [] })).splits).toEqual([]);
    await ok(me.id, "PATCH", url, fields);
    // The gym has none: they go with the form, also when they were not sent.
    const gym = await ok<Workout>(me.id, "PATCH", url, { ...older, form: "gym", distanceM: null });
    expect(gym).not.toHaveProperty("splits");
    expect((await ok<Workout>(me.id, "PATCH", url, older)).splits).toEqual([]);
    for (const splits of [[fast(null, null)], Array(101).fill(fast(100, null)), [fast(0, 10)]]) {
      expect((await api(me.id, "PATCH", url, { ...older, splits })).statusCode).toBe(400);
    }
  });

  it("are out of the history", async () => {
    const me = await somebody(born(30), false);
    const w = await add(me.id, { splits: [fast(1234, 567)] });
    const { rows } = await admin<{ row: string }>(
      "SELECT c::text AS row FROM history.record_changes c WHERE record_id = $1",
      [w.id],
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain("1234");
  });
});

describe("the figures", () => {
  /** In the middle of a month, `back` months before this one. */
  const inMonth = (back: number) => {
    const months = lastMonths(dayIn(STOCKHOLM), back + 1);
    return back === 0 ? new Date(Date.now() - 1000).toISOString() : `${months[0]}-15T10:00:00Z`;
  };

  it("are the longest, and the shortest for exactly a distance", async () => {
    const me = await somebody();
    const far = await add(me.id, { distanceM: 18_200, durationS: 6600, startedAt: inMonth(30) });
    await add(me.id, { distanceM: 5010, durationS: 1200 });
    const whole = await add(me.id, { distanceM: 5000, durationS: 1500 });
    await add(me.id, { distanceM: 5000, durationS: 1600 });
    await add(me.id, { distanceM: 5000, durationS: null });
    const half = await add(me.id, { distanceM: 21_100, durationS: 6600, startedAt: inMonth(1) });
    const split = await add(me.id, {
      splits: [
        fast(1000, 240),
        fast(1000, 100, true),
        fast(999, 90),
        fast(1000, null),
        fast(1000, 231),
      ],
    });
    // Another form's, and somebody else's, are not in it.
    await add(me.id, { form: "walk", distanceM: 30_000, durationS: 20_000 });
    const other = await somebody();
    await add(other.id, { distanceM: 42_195, durationS: 9000 });
    const run = await figures(me.id);
    expect(run).toMatchObject({
      form: "run",
      figure: "pace",
      longest: { distanceM: 21_100, workoutId: half.id },
      shortest: [
        { distanceM: 1000, durationS: 231, workoutId: split.id, split: true },
        { distanceM: 5000, durationS: 1500, workoutId: whole.id, split: false },
        { distanceM: 21_098, durationS: 6600, workoutId: half.id, split: false },
      ],
    });
    // No answer says when anything was.
    expect(JSON.stringify(run.longest)).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    expect(far.distanceM).toBe(18_200);
    const walk = await figures(me.id, "walk");
    expect([walk.longest?.distanceM, walk.shortest]).toEqual([30_000, []]);
    expect(await figures(me.id, "ski")).toMatchObject({ longest: null, shortest: [], months: [] });
    expect((await api(me.id, "GET", `${DEVELOPMENT}/gym`)).statusCode).toBe(400);
    const { forms } = await ok<TrainingDevelopment>(me.id, "GET", DEVELOPMENT);
    expect(forms).toEqual(["run", "walk"]);
  });

  it("are two years month by month; a month without training is a gap, never a zero", async () => {
    const me = await somebody();
    await add(me.id, { startedAt: inMonth(24), distanceM: 9999 });
    await add(me.id, { startedAt: inMonth(4), distanceM: 10_000, durationS: 3000, climbM: 30 });
    await add(me.id, { startedAt: inMonth(4), distanceM: 5000, durationS: 1800 });
    // Without a time it is in the distance, not in the pace.
    await add(me.id, { startedAt: inMonth(4), distanceM: 2000, durationS: null });
    await add(me.id, { startedAt: inMonth(2), distanceM: 4000, durationS: null });
    const { months } = await figures(me.id);
    expect(months.map((m) => m.month)).toEqual(lastMonths(dayIn(STOCKHOLM), 5));
    expect(months.map(({ distanceM, value, climbM }) => [distanceM, value, climbM])).toEqual([
      [17_000, 320, 30],
      [null, null, null],
      [4000, null, null],
      [null, null, null],
      [null, null, null],
    ]);
  });

  it("put a workout in the month it was where it was done", async () => {
    const me = await somebody();
    const [before, month] = lastMonths(dayIn(STOCKHOLM), 3);
    // Half past midnight on the first in Stockholm is the month before in UTC.
    const first = Date.parse(`${month}-01T00:00:00Z`);
    await add(me.id, { startedAt: new Date(first - 30 * 60_000).toISOString(), distanceM: 1111 });
    await add(me.id, {
      startedAt: new Date(first - 30 * 60_000).toISOString(),
      timeZone: "America/New_York",
      distanceM: 2222,
    });
    const { months } = await figures(me.id);
    expect(months.slice(0, 2).map((m) => [m.month, m.distanceM])).toEqual([
      [before, 2222],
      [month, 1111],
    ]);
  });

  it("of an exercise are the heaviest set and the most times with each weight", async () => {
    const me = await somebody();
    const set = (reps: number | null, kg: number | null, seconds: number | null = null) => ({
      reps,
      weightG: kg === null ? null : kg * 1000,
      seconds,
    });
    const gym = (sets: unknown[], more = {}) =>
      add(me.id, {
        form: "gym",
        distanceM: null,
        exercises: [
          { name: "Knäböj", sets },
          { name: "Plankan", sets: [set(null, null, 60)] },
        ],
        ...more,
      });
    const first = await gym([set(5, 60), set(8, 50)]);
    const second = await gym([set(6, 60), set(12, null), set(3, 62.5)], {
      startedAt: new Date(Date.now() - 400 * DAY).toISOString(),
    });
    const [squats, plank] = first.exercises!.map((e) => e.exerciseId);
    const url = (id: string) => `/me/exercises/${id}/development`;
    const res = await api(me.id, "GET", url(squats!));
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.json<ExerciseDevelopment>()).toEqual({
      exerciseId: squats,
      heaviest: { set: set(3, 62.5), workoutId: second.id },
      mostTimes: [
        { weightG: 62_500, reps: 3, workoutId: second.id },
        { weightG: 60_000, reps: 6, workoutId: second.id },
        { weightG: 50_000, reps: 8, workoutId: first.id },
      ],
    });
    expect(await ok(me.id, "GET", url(plank!))).toMatchObject({ heaviest: null, mostTimes: [] });
    expect((await api(me.id, "GET", url(uuidv7()))).statusCode).toBe(404);
    expect(await ok(me.id, "GET", DEVELOPMENT)).toMatchObject({ forms: [], exercises: true });
    await ok(me.id, "DELETE", DEVELOPMENT);
    expect((await api(me.id, "GET", url(squats!))).statusCode).toBe(404);
  });

  it("read one's own rows through their indexes, and a bounded number of them", async () => {
    const me = await somebody();
    const exercise = (
      await add(me.id, {
        form: "gym",
        distanceM: null,
        exercises: [{ name: "Knäböj", sets: [{ reps: 5, weightG: 55_000, seconds: null }] }],
      })
    ).exercises![0]!.exerciseId;
    // Twenty years of daily running, some with splits, among those of everybody else.
    await admin(
      `INSERT INTO people (id, given_name, family_name)
       SELECT ('0199b000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, 'P', 'P'
       FROM generate_series(1, 300) n`,
    );
    await admin(
      `INSERT INTO training_consents (person_id, text_version, consented_by_person_id)
       SELECT id, 1, id FROM people WHERE id::text LIKE '0199b000-%'`,
    );
    await admin(
      `BEGIN; SET LOCAL session_replication_role = replica;
       INSERT INTO workouts (person_id, client_id, form, started_at, time_zone, duration_s,
         distance_m, splits)
       SELECT p.id, uuidv7(), 'run', now() - make_interval(days => n), 'Europe/Stockholm',
         1500 + n % 300, 4000 + n % 7000,
         CASE WHEN n % 5 = 0 THEN '[{"distanceM": 1000, "durationS": 250, "rest": false}]'::jsonb END
       FROM people p CROSS JOIN LATERAL generate_series(1, CASE WHEN p.id = '${me.id}' THEN 7000 ELSE 60 END) n
       WHERE p.id = '${me.id}' OR p.id::text LIKE '0199b000-%';
       INSERT INTO workout_exercises (workout_id, person_id, started_at, sort_order, exercise_key,
         from_library, sealed_name, sets)
       SELECT w.id, w.person_id, w.started_at, 1, CASE WHEN w.person_id = '${me.id}'
           THEN '${exercise}'::uuid ELSE uuidv7() END, false, 'load',
         '[{"reps": 5, "weightG": 60000, "seconds": null}]'
       FROM workouts w
       WHERE NOT EXISTS (SELECT FROM workout_exercises e WHERE e.workout_id = w.id);
       COMMIT; ANALYZE workouts; ANALYZE workout_exercises; ANALYZE people`,
    );
    const plans: string[] = [];
    await t.db.withActor(actor(me.id), async (tx) => {
      const explained = {
        execute: async (query: SQL) => {
          const { rows } = await tx.execute<Record<"QUERY PLAN", string>>(
            sql`EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF) ${query}`,
          );
          plans.push(rows.map((r) => r["QUERY PLAN"]).join("\n"));
          return tx.execute(query);
        },
      } as unknown as Tx;
      await repo.developmentForms(explained);
      await repo.bestOf(explained, "run");
      await repo.monthSums(explained, "run", `${lastMonths(dayIn(STOCKHOLM))[0]}-01`);
      await repo.exerciseBest(explained, exercise!);
    });
    expect(plans).toHaveLength(4);
    for (const plan of plans) {
      expect(plan).not.toMatch(/Seq Scan on (workouts|workout_exercises|people)/);
    }
    expect(plans[1]).toContain("workouts_distance_idx");
    expect(plans[1]).toContain("workouts_splits_idx");
    // At most the newest 5,000 with splits, and two years of months.
    const read = plans.map((p) =>
      Math.max(...[...p.matchAll(/on workouts.*rows=(\d+)/g)].map((m) => Number(m[1])), 0),
    );
    expect(read[0]).toBeLessThanOrEqual(1);
    expect(read[1]).toBeLessThanOrEqual(5000);
    expect(read[2]).toBeLessThanOrEqual(800);
    // Whether by the order of the index or sorted, no more of the times are worked with.
    const times = [...plans[3]!.matchAll(/Limit .*rows=(\d+)/g)].map((m) => Number(m[1]));
    expect(plans[3]).toContain("workout_exercises_last_idx");
    expect(Math.max(...times)).toBe(5000);
    const started = Date.now();
    await figures(me.id);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("merging and erasure", () => {
  it("a merge takes the choice along with the consent, and undoing it gives it back", async () => {
    const club = await buildClub(s);
    const kept = await buildPerson(s, { birthDate: "1990-01-01" });
    const person = { givenName: kept.givenName, familyName: kept.familyName };
    const duplicate = await buildPerson(s, { ...person, birthDate: "1990-01-01" });
    for (const p of [kept, duplicate]) await s.memberships.addMember(club.ctx, p.id);
    await consent(duplicate.id);
    await turnOn(duplicate.id);
    await add(duplicate.id, { splits: SPLITS });
    await admin("DELETE FROM accounts WHERE person_id = $1", [duplicate.id]);
    const merge = await s.merge.merge(club.ctx, kept.id, duplicate.id);
    expect([await choices(kept.id), await choices(duplicate.id)]).toEqual([1, 0]);
    expect((await figures(kept.id)).shortest[0]).toMatchObject({ distanceM: 1000, durationS: 236 });
    await s.merge.undo(club.ctx, merge.id);
    expect([await choices(kept.id), await choices(duplicate.id)]).toEqual([0, 1]);
  });

  it("erasing the person deletes the choice, also in the history", async () => {
    const me = await somebody();
    const { rows: made } = await admin<{ id: string }>(
      "SELECT id FROM training_development_choices WHERE person_id = $1",
      [me.id],
    );
    await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [me.id]);
    expect(await choices(me.id)).toBe(0);
    const { rows } = await admin<{ n: number }>(
      "SELECT count(*)::int AS n FROM history.record_changes WHERE record_id = $1",
      [made[0]!.id],
    );
    expect(rows[0]!.n).toBe(0);
  });
});
