// SPDX-License-Identifier: AGPL-3.0-only
// Sharing workouts with a team's leaders (P3.25 part D, ADR 0082;
// docs/dpia-my-training.md, section 13) through the HTTP API. Every address is
// walked as a leader of the team, of another team, a former leader, a club
// manager, a guardian, a relative, another member and an operator. What ends
// reading ends it at the next request. A leader cannot tell somebody who does
// not share from somebody who has not trained. The policy and the database's
// function are asked the same questions and answer alike.

import { sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { createKeyring, generateKeyBase64, parseMasterKeys } from "@laganda/server-kit/crypto";
import {
  type MyTrainingTipDetail,
  type MyTrainingTips,
  ON_BEHALF_OF_HEADER,
  SHARE_KINDS,
  sharedKinds,
  type SharedWorkoutDetail,
  type SharedWorkoutPage,
  type SharedWorkoutView,
  type ShareFacts,
  TRAINING_CONSENT_TEXT_VERSION,
  TRAINING_SHARE_TEXT_VERSION,
  type TrainingShares,
  type TrainingTipPage,
  uuidv7,
  type Workout,
  type WorkoutCommentReportPage,
  type WorkoutComments,
  type WorkoutSharing,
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
const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
const NOTE = "Ont i knät på slutet";
const OWN = "Rehab efter operationen";
const FEELING = "hard";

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

const gym = (more: Record<string, unknown> = {}) => ({
  clientId: uuidv7(),
  form: "gym",
  startedAt: at(0),
  timeZone: "Europe/Stockholm",
  durationS: 3600,
  title: "Mitt pass",
  note: NOTE,
  feeling: FEELING,
  pulse: 151,
  exercises: [
    { name: "Knäböj", sets: [{ reps: 5, weightG: 55_000, seconds: null }] },
    { name: OWN, sets: [{ reps: 12, weightG: null, seconds: null }] },
  ],
  ...more,
});
const SPLITS = [
  { distanceM: 1000, durationS: 241, rest: false },
  { distanceM: null, durationS: 77, rest: true },
];
const run = (more: Record<string, unknown> = {}) => ({
  ...gym(),
  form: "run",
  distanceM: 5200,
  climbM: 40,
  exercises: undefined,
  splits: SPLITS,
  ...more,
});

async function consent(by: string, personId?: string) {
  await ok(by, "PUT", "/me/training/consent", {
    textVersion: TRAINING_CONSENT_TEXT_VERSION,
    ...(personId ? { personId } : {}),
  });
}
const add = (by: string, workout: Record<string, unknown> = run()) =>
  ok<Workout>(by, "POST", "/me/workouts", workout);
const put = (more: Record<string, unknown> = {}) => ({
  scope: "all",
  textVersion: TRAINING_SHARE_TEXT_VERSION,
  ...more,
});
const share = (by: string, groupId: string, more: Record<string, unknown> = {}) =>
  ok(by, "PUT", `/me/training/shares/${groupId}`, put(more));
const page = (by: string, groupId: string, personId?: string) =>
  ok<SharedWorkoutPage>(
    by,
    "GET",
    `/groups/${groupId}/shared-workouts${personId ? `?personId=${personId}` : ""}`,
  );
const idsOf = async (by: string, groupId: string) =>
  (await page(by, groupId)).items.map((w) => w.id);
const switchClub = (club: BuiltClub, sharingOn: boolean) =>
  ok(club.manager.id, "PUT", `/clubs/${club.id}/training-settings`, {
    sharingOn,
    ...(sharingOn ? { withoutAssessment: { reason: "Styrelsen har pratat om det" } } : {}),
  });

interface World {
  club: BuiltClub;
  groupId: string;
  otherGroupId: string;
  coach: BuiltPerson;
  assistant: BuiltPerson;
  otherCoach: BuiltPerson;
  former: BuiltPerson;
  adult: BuiltPerson;
  mate: BuiltPerson;
  parent: BuiltPerson;
  relative: BuiltPerson;
  child: { id: string };
  teen: { id: string };
}

/** A club with the function on, two teams, and those who are something to one of them. */
async function world(on = true): Promise<World> {
  const club = await buildClub(s);
  const [group, other] = [
    await s.groups.createGroup(club.ctx, { name: "F2015", kind: "team" }),
    await s.groups.createGroup(club.ctx, { name: "F2016", kind: "team" }),
  ];
  const join = async (
    personId: string,
    groupId: string,
    fn: "member" | "head_coach" | "assistant_coach" = "member",
  ) => {
    await s.memberships.addToGroup(club.ctx, groupId, personId, fn);
  };
  const people: Record<string, BuiltPerson> = {};
  for (const name of [
    ...["coach", "assistant", "otherCoach", "former", "adult", "mate", "parent", "relative"],
  ]) {
    people[name] = await buildPerson(s);
    if (name !== "parent" && name !== "relative")
      await s.memberships.addMember(club.ctx, people[name].id);
  }
  const p = people as Record<string, BuiltPerson> & Omit<World, "club" | "child" | "teen">;
  await join(p.coach.id, group.id, "head_coach");
  await join(p.assistant.id, group.id, "assistant_coach");
  await join(p.otherCoach.id, other.id, "head_coach");
  await join(p.former.id, group.id, "head_coach");
  await admin(
    "UPDATE group_memberships SET valid_to = now() WHERE person_id = $1 AND group_id = $2",
    [p.former.id, group.id],
  );
  await join(p.adult.id, group.id);
  await join(p.mate.id, group.id);
  const addChild = async (givenName: string, birthDate: string) => {
    const { child } = await s.guardianships.addChild(actor(p.parent.id), {
      givenName,
      familyName: p.parent.familyName,
      birthDate,
    });
    await s.memberships.addMember(club.ctx, child.id);
    await join(child.id, group.id);
    return child;
  };
  const child = await addChild("Alva", bornYearsAgo(11, -40));
  const teen = await addChild("Oskar", bornYearsAgo(15, -40));
  await s.guardianships.addGuardian(actor(p.parent.id), {
    guardianPersonId: p.relative.id,
    wardPersonId: teen.id,
    kind: "relative",
    rights: ["view_schedule", "see_medical"],
  });
  await buildBackgroundCheck(s, club, p.coach.id);
  if (on) await switchClub(club, true);
  return { ...p, club, groupId: group.id, otherGroupId: other.id, child, teen };
}

/** A session of the world's team that the person took part in. */
async function session(w: World, personId: string): Promise<string> {
  const { id } = await ok<{ id: string }>(w.coach.id, "POST", `/groups/${w.groupId}/activities`, {
    kind: "training",
    title: "Hemlig träning",
    startsAt: at(-3_600_000),
    endsAt: at(-1000),
  });
  await ok(w.coach.id, "PUT", `/activities/${id}/attendance`, {
    marks: [{ personId, status: "present", recordedAt: at(0) }],
  });
  return id;
}

async function deleteSession(id: string): Promise<void> {
  await admin("DELETE FROM attendance_records WHERE activity_id = $1", [id]);
  await admin("DELETE FROM activities WHERE id = $1", [id]);
}

describe("the club's switch", () => {
  it("is off from the start, asks for an assessment and belongs to the club managers", async () => {
    const x = await world(false);
    const url = `/clubs/${x.club.id}/training-settings`;
    expect(await ok(x.club.manager.id, "GET", url)).toEqual({
      sharingOn: false,
      personProgrammesOn: false,
    });
    expect(await refused(x.club.manager.id, "PUT", url, { sharingOn: true })).toBe(
      "privacy_assessment_needed",
    );
    for (const id of [x.coach.id, x.adult.id]) {
      for (const [method, body] of [["GET"], ["PUT", { sharingOn: true }]] as const) {
        expect((await api(id, method, url, body)).statusCode).toBeGreaterThanOrEqual(403);
      }
    }
    // Off: the team is not there to choose, and a leader sees that it is off, for everybody.
    await consent(x.adult.id);
    expect(await refused(x.adult.id, "PUT", `/me/training/shares/${x.groupId}`, put())).toBe(
      "not_found",
    );
    expect((await ok<TrainingShares>(x.adult.id, "GET", "/me/training/shares")).items).toEqual([]);
    expect(await page(x.coach.id, x.groupId)).toEqual({ open: false, items: [], nextCursor: null });
    await switchClub(x.club, true);
    expect(await ok(x.club.manager.id, "GET", url)).toEqual({
      sharingOn: true,
      personProgrammesOn: false,
    });
    const { rows } = await admin<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit.events
       WHERE club_id = $1 AND action = 'club.workout_sharing.changed'`,
      [x.club.id],
    );
    expect(rows[0]!.n).toBe(1);
  });
});

describe("choosing", () => {
  it("starts with nothing, and says who would read", async () => {
    const x = await world();
    // Without the consent nothing is kept, so there is nothing to share.
    expect((await ok<TrainingShares>(x.adult.id, "GET", "/me/training/shares")).items).toEqual([]);
    expect(await refused(x.adult.id, "PUT", `/me/training/shares/${x.groupId}`, put())).toBe(
      "training_consent_required",
    );
    await consent(x.adult.id);
    const { items, canChoose } = await ok<TrainingShares>(x.adult.id, "GET", "/me/training/shares");
    expect(canChoose).toBe(true);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      groupId: x.groupId,
      clubId: x.club.id,
      open: true,
      scope: "none",
      kinds: [],
      since: null,
      chosenAt: null,
      endedAtThirteen: false,
      leadersHidden: 0,
    });
    expect(items[0]!.leaders.map((p) => p.id).sort()).toEqual([x.coach.id, x.assistant.id].sort());
  });

  it("asks for the text in use, and once more about pulse and how it felt", async () => {
    const x = await world();
    await consent(x.adult.id);
    const url = `/me/training/shares/${x.groupId}`;
    expect(await refused(x.adult.id, "PUT", url, put({ textVersion: 99 }))).toBe(
      "training_share_text",
    );
    expect(await refused(x.adult.id, "PUT", url, put({ kinds: ["pulse"] }))).toBe(
      "training_share_health",
    );
    await share(x.adult.id, x.groupId, { kinds: ["pulse"], confirmHealth: true });
    // Already shared: not asked again.
    await share(x.adult.id, x.groupId, { kinds: ["pulse", "sets"] });
    const { items } = await ok<TrainingShares>(x.adult.id, "GET", "/me/training/shares");
    expect(items[0]).toMatchObject({ scope: "all", kinds: ["basic", "sets", "pulse"] });
    const { rows } = await admin<Record<string, unknown>>(
      "SELECT text_version, chosen_by_person_id, by_guardian FROM workout_shares WHERE person_id = $1",
      [x.adult.id],
    );
    expect(rows).toEqual([
      {
        text_version: TRAINING_SHARE_TEXT_VERSION,
        chosen_by_person_id: x.adult.id,
        by_guardian: false,
      },
    ]);
    // Not with a team one is not in.
    expect(
      (await api(x.adult.id, "PUT", `/me/training/shares/${x.otherGroupId}`, put())).statusCode,
    ).toBe(404);
  });

  it("all counts from today, unless the older ones are asked for", async () => {
    const x = await world();
    await consent(x.adult.id);
    const old = await add(x.adult.id, run({ startedAt: at(-10 * DAY) }));
    await share(x.adult.id, x.groupId);
    const now = await add(x.adult.id);
    expect(await idsOf(x.coach.id, x.groupId)).toEqual([now.id]);
    expect(
      (await api(x.coach.id, "GET", `/groups/${x.groupId}/shared-workouts/${old.id}`)).statusCode,
    ).toBe(404);
    await share(x.adult.id, x.groupId, { includeOlder: true });
    expect(await idsOf(x.coach.id, x.groupId)).toEqual([now.id, old.id]);
  });

  it("goes workout by workout: shared alone, left out, or as the team's", async () => {
    const x = await world();
    await consent(x.adult.id);
    const [a, b] = [await add(x.adult.id), await add(x.adult.id, gym({ startedAt: at(-1000) }))];
    const choose = (id: string, body: unknown) =>
      ok(x.adult.id, "PUT", `/me/workouts/${id}/sharing/${x.groupId}`, body);
    expect(
      await refused(x.adult.id, "PUT", `/me/workouts/${a.id}/sharing/${x.groupId}`, {
        choice: "shared",
      }),
    ).toBe("training_share_none");
    await share(x.adult.id, x.groupId, { scope: "chosen" });
    expect(await idsOf(x.coach.id, x.groupId)).toEqual([]);
    await choose(b.id, { choice: "shared" });
    expect(await idsOf(x.coach.id, x.groupId)).toEqual([b.id]);
    const sharing = await ok<WorkoutSharing>(x.adult.id, "GET", `/me/workouts/${b.id}/sharing`);
    expect(sharing).toMatchObject({
      canChoose: true,
      items: [{ groupId: x.groupId, scope: "chosen", choice: "shared", kinds: ["basic", "sets"] }],
    });
    await choose(b.id, { choice: "team" });
    expect(await idsOf(x.coach.id, x.groupId)).toEqual([]);

    await share(x.adult.id, x.groupId, { includeOlder: true });
    await choose(a.id, { choice: "left_out" });
    expect(await idsOf(x.coach.id, x.groupId)).toEqual([b.id]);
    expect(
      await ok<WorkoutSharing>(x.adult.id, "GET", `/me/workouts/${a.id}/sharing`),
    ).toMatchObject({ items: [{ choice: "left_out", kinds: null }] });
  });
});

describe("what a leader gets", () => {
  /** What each kind adds to the plain answer. */
  const SHOWS: Record<(typeof SHARE_KINDS)[number], (w: SharedWorkoutDetail) => void> = {
    basic: () => undefined,
    splits: () => undefined,
    sets: (w) =>
      expect(w.exercises).toEqual([
        { name: null, sets: [{ reps: 5, weightG: 55_000, seconds: null }] },
        { name: null, sets: [{ reps: 12, weightG: null, seconds: null }] },
      ]),
    // Names alone, without the sets, show nothing: the sets carry the exercises.
    exercise_names: () => undefined,
    pulse: (w) => expect(w.pulse).toBe(151),
    feeling: (w) => expect(w.feeling).toBe(FEELING),
  };

  it("is each kind alone, for all and for one workout, and never the rest", async () => {
    const x = await world();
    await consent(x.adult.id);
    const [lifted, ran] = [await add(x.adult.id, gym()), await add(x.adult.id)];
    const look = (id: string) =>
      ok<SharedWorkoutView>(x.coach.id, "GET", `/groups/${x.groupId}/shared-workouts/${id}`);
    const checkOne = async (kind: (typeof SHARE_KINDS)[number]) => {
      const w = await look(lifted.id);
      SHOWS[kind](w);
      if (kind !== "sets") expect(w.exercises, kind).toEqual([]);
      if (kind !== "pulse") expect(w.pulse, kind).toBeNull();
      if (kind !== "feeling") expect(w.feeling, kind).toBeNull();
      expect(w).toMatchObject({ form: "gym", durationS: 3600 });
      const r = await look(ran.id);
      expect(r).toMatchObject({
        distanceM: 5200,
        climbM: kind === "splits" ? 40 : null,
        // None, or held back: the same answer, as for a workout without any.
        splits: kind === "splits" ? SPLITS : [],
      });
      expect(w.splits, kind).toEqual([]);
      expect(JSON.stringify(await page(x.coach.id, x.groupId))).not.toContain("split");
      for (const body of [
        JSON.stringify(w),
        JSON.stringify(r),
        JSON.stringify(await page(x.coach.id, x.groupId)),
      ]) {
        for (const held of [NOTE, "Mitt pass", OWN, "Knäböj", "kinds", "startedAt", "source"]) {
          expect(body, `${kind}: ${held}`).not.toContain(held);
        }
      }
    };
    for (const kind of SHARE_KINDS) {
      await share(x.adult.id, x.groupId, { kinds: [kind], confirmHealth: true });
      await checkOne(kind);
    }
    // The same for one workout at a time.
    await share(x.adult.id, x.groupId, { scope: "chosen", kinds: ["basic"] });
    for (const kind of SHARE_KINDS) {
      for (const { id } of [lifted, ran]) {
        await ok(x.adult.id, "PUT", `/me/workouts/${id}/sharing/${x.groupId}`, {
          choice: "shared",
          kinds: [kind],
          confirmHealth: true,
        });
      }
      await checkOne(kind);
    }
  });

  it("names the exercises one wrote only when that is chosen", async () => {
    const x = await world();
    await consent(x.adult.id);
    const { id } = await add(x.adult.id, gym());
    await share(x.adult.id, x.groupId, { kinds: ["sets", "exercise_names"] });
    const w = await ok<SharedWorkoutView>(
      x.coach.id,
      "GET",
      `/groups/${x.groupId}/shared-workouts/${id}`,
    );
    expect(w.exercises.map((e) => e.name)).toEqual(["Knäböj", OWN]);
  });

  it("is what the preview shows, before it is saved", async () => {
    const x = await world();
    await consent(x.adult.id);
    const ids = [(await add(x.adult.id, gym())).id, (await add(x.adult.id)).id];
    for (const [id, kinds] of ids.flatMap((i) =>
      [["basic"], ["sets", "exercise_names"], ["splits"], [...SHARE_KINDS]].map(
        (k) => [i, k] as const,
      ),
    )) {
      const preview = await ok<SharedWorkoutDetail>(
        x.adult.id,
        "GET",
        `/me/workouts/${id}/as-shared?kinds=${kinds.join(",")}`,
      );
      await share(x.adult.id, x.groupId, { kinds, confirmHealth: true });
      const { comments, ...seen } = await ok<SharedWorkoutView>(
        x.coach.id,
        "GET",
        `/groups/${x.groupId}/shared-workouts/${id}`,
      );
      expect(comments).toEqual([]);
      expect({ ...preview, person: preview.person.id }).toEqual({
        ...seen,
        person: seen.person.id,
      });
    }
  });

  it("does not say who does not share, nor what is held back", async () => {
    const x = await world();
    // One shares nothing, one has shared and has no workouts, one uses nothing.
    await consent(x.adult.id);
    const hidden = await add(x.adult.id);
    await consent(x.mate.id);
    await share(x.mate.id, x.groupId);
    const answers = [];
    for (const { id } of [x.adult, x.mate, x.teen, x.child, x.otherCoach, { id: uuidv7() }]) {
      const res = await api(
        x.coach.id,
        "GET",
        `/groups/${x.groupId}/shared-workouts?personId=${id}`,
      );
      answers.push([res.statusCode, res.body]);
    }
    expect(new Set(answers.map(String)).size).toBe(1);
    // A workout that is held back is as one that never was.
    const look = async (id: string) => {
      const res = await api(x.coach.id, "GET", `/groups/${x.groupId}/shared-workouts/${id}`);
      const { status, title, detail, code } = res.json<Record<string, unknown>>();
      return { status, title, detail, code };
    };
    expect(await look(hidden.id)).toEqual(await look(uuidv7()));
    // Pulse not entered and pulse not shared are the same.
    await share(x.adult.id, x.groupId, { kinds: ["basic"] });
    const bare = await add(x.adult.id, run({ pulse: null, feeling: null, note: null }));
    const { items } = await page(x.coach.id, x.groupId);
    const plain = (id: string) => {
      const { id: _, day: __, ...rest } = items.find((w) => w.id === id)!;
      return { ...rest, climbM: null };
    };
    expect(plain(hidden.id)).toEqual(plain(bare.id));
  });

  it("marks whoever has a protected identity, whom only their leaders see, page by page", async () => {
    const x = await world();
    for (const p of [x.adult, x.mate]) {
      await consent(p.id);
      await share(p.id, x.groupId);
    }
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [x.mate.id]);
    const older = await add(x.adult.id, run({ startedAt: at(-2000) }));
    const theirs = await add(x.mate.id, run({ startedAt: at(-1000) }));
    const newest = await add(x.adult.id);
    const first = await ok<SharedWorkoutPage>(
      x.coach.id,
      "GET",
      `/groups/${x.groupId}/shared-workouts?limit=2`,
    );
    const next = await ok<SharedWorkoutPage>(
      x.coach.id,
      "GET",
      `/groups/${x.groupId}/shared-workouts?limit=2&cursor=${first.nextCursor}`,
    );
    const seen = [...first.items, ...next.items];
    // ADR 0022: a group's leaders see its protected members, with the mark.
    expect(seen.map((w) => [w.id, w.person.protected])).toEqual([
      [newest.id, false],
      [theirs.id, true],
      [older.id, false],
    ]);
  });

  it("does not tell that it belongs to a session of the team's own club", async () => {
    const x = await world();
    const activityId = await session(x, x.adult.id);
    await consent(x.adult.id);
    const { id } = await add(x.adult.id, run({ activityId }));
    await share(x.adult.id, x.groupId, { kinds: [...SHARE_KINDS], confirmHealth: true });
    const seen = await api(x.coach.id, "GET", `/groups/${x.groupId}/shared-workouts/${id}`);
    expect(seen.statusCode).toBe(200);
    expect(seen.body).not.toContain(activityId);
    expect(seen.body).not.toContain("activity");
    expect(seen.body).not.toContain("Hemlig");
    // Taken away, it is still known to have been the club's own.
    await deleteSession(activityId);
    expect(await idsOf(x.coach.id, x.groupId)).toEqual([id]);
  });
});

describe("a session with another club", () => {
  /** An adult in a team of each of two clubs, who shares everything with both. */
  const twoClubs = async () => {
    const [x, y] = [await world(), await world()];
    await s.memberships.addMember(y.club.ctx, x.adult.id);
    await s.memberships.addToGroup(y.club.ctx, y.groupId, x.adult.id, "member");
    await consent(x.adult.id);
    await share(x.adult.id, x.groupId);
    await share(x.adult.id, y.groupId);
    return { x, y, activityId: await session(y, x.adult.id) };
  };
  const sharingOf = async (by: string, id: string, groupId: string) =>
    (await ok<WorkoutSharing>(by, "GET", `/me/workouts/${id}/sharing`)).items.find(
      (i) => i.groupId === groupId,
    );

  it("is never shared, whatever was chosen; the club's own team gets it", async () => {
    const { x, y, activityId } = await twoClubs();
    const theirs = await add(x.adult.id, run({ activityId }));
    const own = await add(x.adult.id, run({ startedAt: at(-60_000) }));
    const one = `/groups/${x.groupId}/shared-workouts/${theirs.id}`;
    const gets = async () => {
      // A page is full although a newer one is left out, and nothing hints at it.
      const res = await api(x.coach.id, "GET", `/groups/${x.groupId}/shared-workouts?limit=1`);
      expect(res.json<SharedWorkoutPage>()).toMatchObject({
        items: [{ id: own.id }],
        nextCursor: null,
      });
      expect(res.body).not.toContain("other");
      const none = await api(x.coach.id, "GET", one);
      const missing = await api(
        x.coach.id,
        "GET",
        `/groups/${x.groupId}/shared-workouts/${uuidv7()}`,
      );
      expect(none.statusCode).toBe(404);
      const plain = (body: string) => body.replaceAll(/[0-9a-f]{8}[0-9a-f-]{24,28}/g, "");
      expect(plain(none.body)).toBe(plain(missing.body));
      const answer = await api(x.coach.id, "POST", `${one}/comments`, { text: "Hej" });
      expect(answer.statusCode).toBe(404);
    };
    await gets();
    expect((await idsOf(y.coach.id, y.groupId)).sort()).toEqual([theirs.id, own.id].sort());
    expect(await sharingOf(x.adult.id, theirs.id, x.groupId)).toMatchObject({
      kinds: null,
      otherClub: true,
    });
    expect(await sharingOf(x.adult.id, theirs.id, y.groupId)).toMatchObject({
      kinds: ["basic", "sets"],
      otherClub: false,
    });
    expect((await sharingOf(x.adult.id, own.id, x.groupId))!.otherClub).toBe(false);

    // Not by a choice for the one workout either, nor by a row put there some other way.
    const choice = `/me/workouts/${theirs.id}/sharing/${x.groupId}`;
    expect(await refused(x.adult.id, "PUT", choice, { choice: "shared" })).toBe(
      "training_share_other_club",
    );
    await ok(x.adult.id, "PUT", choice, { choice: "left_out" });
    await ok(x.adult.id, "PUT", choice, { choice: "team" });
    await ok(x.adult.id, "PUT", choice, { choice: "left_out" });
    await admin("UPDATE workout_share_choices SET shared = true WHERE workout_id = $1", [
      theirs.id,
    ]);
    await gets();
    expect((await sharingOf(x.adult.id, theirs.id, x.groupId))!.kinds).toBeNull();
    expect(
      await refused(x.adult.id, "POST", `/me/workouts/${theirs.id}/comments`, {
        groupId: x.groupId,
        text: "Hej",
      }),
    ).toBe("training_share_none");
    await ok(x.coach.id, "GET", `/groups/${x.groupId}/shared-workouts/${own.id}`);

    // The session is deleted: the workout does not turn into one of the person's own.
    await deleteSession(activityId);
    const { rows } = await admin<{ activity_id: string | null }>(
      "SELECT activity_id FROM workouts WHERE id = $1",
      [theirs.id],
    );
    expect(rows[0]!.activity_id).toBeNull();
    await gets();
    expect(await sharingOf(x.adult.id, theirs.id, x.groupId)).toMatchObject({
      kinds: null,
      otherClub: true,
    });
  });

  it("ends the reading of the comments too, when it turns out later", async () => {
    const { x, activityId } = await twoClubs();
    const { id } = await add(x.adult.id);
    await ok(x.adult.id, "PUT", `/me/workouts/${id}/sharing/${x.groupId}`, { choice: "shared" });
    const one = `/groups/${x.groupId}/shared-workouts/${id}`;
    await ok(x.coach.id, "POST", `${one}/comments`, { text: "Bra jobbat" });
    expect((await ok<SharedWorkoutView>(x.coach.id, "GET", one)).comments).toHaveLength(1);
    await admin("UPDATE workouts SET activity_id = $2 WHERE id = $1", [id, activityId]);
    expect((await api(x.coach.id, "GET", one)).statusCode).toBe(404);
    expect((await api(x.coach.id, "POST", `${one}/comments`, { text: "Igen" })).statusCode).toBe(
      404,
    );
    expect(await idsOf(x.coach.id, x.groupId)).toEqual([]);
    const rows = await t.db.withTenant(actor(x.coach.id, x.club.id), (tx) =>
      tx.execute(sql`SELECT * FROM app.shared_workout_comments(${x.groupId}::uuid, ${id}::uuid)`),
    );
    expect(rows.rows).toEqual([]);
    // The person keeps them.
    const { teams } = await ok<WorkoutComments>(x.adult.id, "GET", `/me/workouts/${id}/comments`);
    expect(teams.find((team) => team.groupId === x.groupId)).toMatchObject({
      shown: false,
      comments: [{ text: "Bra jobbat" }],
    });
  });
});

describe("reading ends at the next request", () => {
  const cases: [string, (x: World) => Promise<unknown>][] = [
    [
      "the person stops",
      (x) => ok(x.adult.id, "PUT", `/me/training/shares/${x.groupId}`, { scope: "none" }),
    ],
    [
      "the person leaves the team",
      async (x) => {
        const { rows } = await admin<{ id: string }>(
          "SELECT id FROM group_memberships WHERE person_id = $1 AND group_id = $2 AND valid_to IS NULL",
          [x.adult.id, x.groupId],
        );
        await s.memberships.endMembershipInGroup(x.club.ctx, x.groupId, rows[0]!.id);
      },
    ],
    [
      "the leader loses the role",
      async (x) => {
        const { rows } = await admin<{ id: string }>(
          "SELECT id FROM group_memberships WHERE person_id = $1 AND group_id = $2 AND valid_to IS NULL",
          [x.coach.id, x.groupId],
        );
        await s.memberships.endMembershipInGroup(x.club.ctx, x.groupId, rows[0]!.id);
      },
    ],
    ["the club turns it off", (x) => switchClub(x.club, false)],
    ["the consent is taken back", (x) => ok(x.adult.id, "DELETE", "/me/training/consent")],
    [
      "the group is archived",
      (x) => admin("UPDATE groups SET archived_at = now() WHERE id = $1", [x.groupId]),
    ],
  ];
  for (const [name, end] of cases) {
    it(`when ${name}`, async () => {
      const x = await world();
      await consent(x.adult.id);
      const { id } = await add(x.adult.id);
      await share(x.adult.id, x.groupId);
      const url = `/groups/${x.groupId}/shared-workouts`;
      expect(await idsOf(x.coach.id, x.groupId)).toEqual([id]);
      await ok(x.coach.id, "POST", `${url}/${id}/comments`, { text: "Bra jobbat" });
      await end(x);
      const list = await api(x.coach.id, "GET", url);
      if (list.statusCode === 200) expect(list.json<SharedWorkoutPage>().items).toEqual([]);
      else expect([403, 404]).toContain(list.statusCode);
      expect((await api(x.coach.id, "GET", `${url}/${id}`)).statusCode).toBe(404);
      const comment = await api(x.coach.id, "POST", `${url}/${id}/comments`, { text: "Igen" });
      expect(comment.statusCode).toBe(404);
    });
  }

  it("and joining the team again does not start it", async () => {
    const x = await world();
    await consent(x.adult.id);
    await add(x.adult.id);
    await share(x.adult.id, x.groupId);
    await admin(
      "UPDATE group_memberships SET valid_to = now() WHERE person_id = $1 AND group_id = $2",
      [x.adult.id, x.groupId],
    );
    await s.memberships.addToGroup(x.club.ctx, x.groupId, x.adult.id, "member");
    expect(await idsOf(x.coach.id, x.groupId)).toEqual([]);
    const { items } = await ok<TrainingShares>(x.adult.id, "GET", "/me/training/shares");
    expect(items[0]!.scope).toBe("none");
  });
});

describe("who decides", () => {
  it("is the guardian until 13, and then the child anew", async () => {
    const x = await world();
    await consent(x.parent.id, x.child.id);
    const { id } = await add(x.parent.id, run({ personId: x.child.id }));
    // The child does not choose; the guardian does.
    expect(await refused(x.child.id, "PUT", `/me/training/shares/${x.groupId}`, put())).toBe(
      "training_consent_age",
    );
    await share(x.parent.id, x.groupId, { personId: x.child.id });
    expect(await idsOf(x.coach.id, x.groupId)).toEqual([id]);

    // The day before the birthday it counts; on the day it does not.
    await setAge(x.child.id, 13, 2);
    expect(await idsOf(x.coach.id, x.groupId)).toEqual([id]);
    await setAge(x.child.id, 13, -1);
    expect(await idsOf(x.coach.id, x.groupId)).toEqual([]);
    const mine = await ok<TrainingShares>(x.child.id, "GET", "/me/training/shares");
    expect(mine).toMatchObject({
      canChoose: true,
      items: [{ scope: "none", endedAtThirteen: true }],
    });
    expect(
      await refused(x.parent.id, "PUT", `/me/training/shares/${x.groupId}`, {
        ...put(),
        personId: x.child.id,
      }),
    ).toBe("training_consent_age");
    // The guardian still sees what is chosen.
    const seen = await ok<TrainingShares>(
      x.parent.id,
      "GET",
      `/me/training/shares?personId=${x.child.id}`,
    );
    expect(seen.canChoose).toBe(false);
    await share(x.child.id, x.groupId);
    expect(await idsOf(x.coach.id, x.groupId)).toEqual([id]);
  });

  it("is the person alone from 18: the guardian reads nothing", async () => {
    const x = await world();
    await consent(x.teen.id);
    const { id } = await add(x.teen.id);
    await share(x.teen.id, x.groupId);
    await ok(x.coach.id, "POST", `/groups/${x.groupId}/shared-workouts/${id}/comments`, {
      text: "Snyggt",
    });
    const read = async () =>
      Promise.all(
        [
          `/me/training/shares?personId=${x.teen.id}`,
          `/me/workouts/${id}/sharing`,
          `/me/workouts/${id}/comments`,
          `/me/training/tips?personId=${x.teen.id}`,
        ].map(async (url) => (await api(x.parent.id, "GET", url)).statusCode),
      );
    expect(await read()).toEqual([200, 200, 200, 200]);
    await setAge(x.teen.id, 18, -1);
    expect(await read()).toEqual([404, 404, 404, 404]);
    expect(await idsOf(x.coach.id, x.groupId)).toEqual([id]);
  });
});

describe("nobody else", () => {
  it("reaches anything through any address", async () => {
    const x = await world();
    const operator = await buildPerson(s);
    await addOperator(t, operator.id);
    await consent(x.teen.id);
    const { id } = await add(x.teen.id, gym());
    await share(x.teen.id, x.groupId, { kinds: [...SHARE_KINDS], confirmHealth: true });
    const comments = `/groups/${x.groupId}/shared-workouts/${id}/comments`;
    const comment = await ok<{ id: string }>(x.coach.id, "POST", comments, { text: "Kommentaren" });
    const tip = await ok<{ id: string }>(x.coach.id, "POST", `/groups/${x.groupId}/training-tips`, {
      form: "run",
      title: "Tipset",
      personIds: [x.teen.id],
    });
    const report = { reason: "other" };

    /** The team's addresses, then the person's own. */
    const team: [Method, string, unknown?][] = [
      ["GET", `/groups/${x.groupId}/shared-workouts`],
      ["GET", `/groups/${x.groupId}/shared-workouts?personId=${x.teen.id}`],
      ["GET", `/groups/${x.groupId}/shared-workouts/${id}`],
      ["POST", comments, { text: "Hej" }],
      ["POST", `${comments}/${comment.id}/report`, report],
      ["GET", `/groups/${x.groupId}/training-tips`],
      ["POST", `/groups/${x.groupId}/training-tips`, { form: "run", title: "Ett" }],
      ["DELETE", `/groups/${x.groupId}/training-tips/${tip.id}`],
      // The same workout as another team's.
      ["GET", `/groups/${x.otherGroupId}/shared-workouts/${id}`],
      ["POST", `/groups/${x.otherGroupId}/shared-workouts/${id}/comments`, { text: "Hej" }],
    ];
    const person: [Method, string, unknown?][] = [
      ["GET", `/me/training/shares?personId=${x.teen.id}`],
      ["PUT", `/me/training/shares/${x.groupId}`, { ...put(), personId: x.teen.id }],
      ["GET", `/me/workouts/${id}/sharing`],
      ["PUT", `/me/workouts/${id}/sharing/${x.groupId}`, { choice: "left_out" }],
      ["GET", `/me/workouts/${id}/as-shared`],
      ["GET", `/me/workouts/${id}/comments`],
      ["POST", `/me/workouts/${id}/comments`, { groupId: x.groupId, text: "Hej" }],
      ["DELETE", `/me/workouts/${id}/comments/${comment.id}`],
      ["POST", `/me/workouts/${id}/comments/${comment.id}/report`, report],
      ["GET", `/me/training/tips?personId=${x.teen.id}`],
      ["GET", `/me/training/tips/${tip.id}?personId=${x.teen.id}`],
      ["POST", `/me/training/tips/${tip.id}/dismiss?personId=${x.teen.id}`],
    ];
    const everything = [...team, ...person];
    const strangers = {
      "leader of another team": x.otherCoach.id,
      "former leader": x.former.id,
      "club manager": x.club.manager.id,
      relative: x.relative.id,
      "another member": x.mate.id,
      operator: operator.id,
    };
    for (const [role, by] of Object.entries(strangers)) {
      for (const [method, url, body] of everything) {
        const res = await api(by, method, url, body);
        expect([403, 404], `${role}: ${method} ${url} ${res.body}`).toContain(res.statusCode);
        for (const word of ["Kommentaren", "Tipset", OWN]) expect(res.body).not.toContain(word);
      }
    }
    // The leader has the team's addresses and none of the person's.
    for (const [method, url, body] of person) {
      expect((await api(x.coach.id, method, url, body)).statusCode, url).toBe(404);
    }
    // A guardian of a teenager has none of the team's, and only reads the person's.
    for (const [method, url, body] of team) {
      const { statusCode } = await api(x.parent.id, method, url, body);
      expect([403, 404], url).toContain(statusCode);
      // Nor in the child's name; and the teenager is no leader.
      const behalf = await api(x.parent.id, method, url, body, { onBehalfOf: x.teen.id });
      expect([403, 404], url).toContain(behalf.statusCode);
      expect([403, 404], url).toContain((await api(x.teen.id, method, url, body)).statusCode);
    }
    for (const [method, url, body] of [
      person[1]!,
      person[3]!,
      person[4]!,
      person[6]!,
      person[7]!,
    ]) {
      const res = await api(x.parent.id, method, url, body);
      expect(res.statusCode, `${method} ${url}`).toBeGreaterThanOrEqual(400);
    }
    // Nothing was changed by any of them.
    expect(await idsOf(x.coach.id, x.groupId)).toEqual([id]);
    const left = await ok<WorkoutComments>(x.teen.id, "GET", `/me/workouts/${id}/comments`);
    expect(left.teams[0]!.comments.map((c) => c.id)).toEqual([comment.id]);
  });

  it("another club's leader finds nothing, with the IDs in hand", async () => {
    const [x, y] = [await world(), await world()];
    await consent(x.adult.id);
    const { id } = await add(x.adult.id);
    await share(x.adult.id, x.groupId);
    for (const url of [
      `/groups/${x.groupId}/shared-workouts`,
      `/groups/${x.groupId}/shared-workouts/${id}`,
      `/groups/${y.groupId}/shared-workouts/${id}`,
      `/groups/${x.groupId}/training-tips`,
      `/clubs/${x.club.id}/training-settings`,
      `/clubs/${x.club.id}/safeguarding/workout-comments`,
    ]) {
      for (const by of [y.coach.id, y.club.manager.id]) {
        expect((await api(by, "GET", url)).statusCode, url).toBe(404);
      }
    }
  });

  it("reads a row with the database's own tools of the application", async () => {
    const x = await world();
    await consent(x.adult.id);
    const { id } = await add(x.adult.id);
    await share(x.adult.id, x.groupId);
    await ok(x.coach.id, "POST", `/groups/${x.groupId}/shared-workouts/${id}/comments`, {
      text: "Hej",
    });
    const seen = async (by: string) =>
      t.db.withTenant(actor(by, x.club.id), async (tx) => {
        const { rows } = await tx.execute<{ n: number; shared: number }>(sql`
          SELECT (SELECT count(*)::int FROM public.workout_shares)
              + (SELECT count(*)::int FROM public.workout_share_choices)
              + (SELECT count(*)::int FROM public.workout_comments)
              + (SELECT count(*)::int FROM public.workouts) AS n,
            (SELECT count(*)::int FROM app.shared_workouts(${x.groupId}::uuid, NULL, NULL, NULL, 10))
              AS shared`);
        return rows[0]!;
      });
    expect(await seen(x.coach.id)).toEqual({ n: 0, shared: 1 });
    for (const by of [x.club.manager.id, x.otherCoach.id, x.former.id, x.mate.id]) {
      expect(await seen(by)).toEqual({ n: 0, shared: 0 });
    }
  });

  it("finds the addresses while the tool is switched off", async () => {
    const x = await world();
    const off = await createTestApp({ ...env, FEATURE_MY_TRAINING: "false" });
    try {
      const id = uuidv7();
      for (const [by, method, url, body] of [
        [x.club.manager.id, "GET", `/clubs/${x.club.id}/training-settings`],
        [x.club.manager.id, "PUT", `/clubs/${x.club.id}/training-settings`, { sharingOn: false }],
        [x.adult.id, "GET", "/me/training/shares"],
        [x.adult.id, "PUT", `/me/training/shares/${x.groupId}`, put()],
        [x.adult.id, "GET", `/me/workouts/${id}/sharing`],
        [x.adult.id, "GET", `/me/workouts/${id}/comments`],
        [x.coach.id, "GET", `/groups/${x.groupId}/shared-workouts`],
        [x.coach.id, "GET", `/groups/${x.groupId}/shared-workouts/${id}`],
        [x.coach.id, "GET", `/groups/${x.groupId}/training-tips`],
        [x.coach.id, "POST", `/groups/${x.groupId}/training-tips`, { form: "run", title: "Ett" }],
        [x.adult.id, "GET", "/me/training/tips"],
        [x.adult.id, "GET", `/me/training/tips/${id}`],
        [x.adult.id, "POST", `/me/training/tips/${id}/dismiss`],
      ] as [string, Method, string, unknown?][]) {
        expect((await api(by, method, url, body, { on: off })).statusCode, url).toBe(404);
      }
    } finally {
      await off.close();
    }
  });
});

describe("comments", () => {
  it("follow the chat's rules: a check to write to a child, and no muted writer", async () => {
    const x = await world();
    await consent(x.teen.id);
    const { id } = await add(x.teen.id);
    await share(x.teen.id, x.groupId);
    await consent(x.adult.id);
    const grown = await add(x.adult.id);
    await share(x.adult.id, x.groupId);
    const url = (workout: string) => `/groups/${x.groupId}/shared-workouts/${workout}/comments`;
    expect(await refused(x.assistant.id, "POST", url(id), { text: "Hej" })).toBe(
      "chat_background_check",
    );
    await ok(x.assistant.id, "POST", url(grown.id), { text: "Hej" });
    await ok(x.coach.id, "POST", url(id), { text: "Hej" });
    await admin(
      `INSERT INTO chat_mutes (club_id, person_id, muted_by_person_id, until)
       VALUES ($1, $2, $3, now() + interval '1 hour')`,
      [x.club.id, x.coach.id, x.club.manager.id],
    );
    expect(await refused(x.coach.id, "POST", url(id), { text: "Igen" })).toBe("chat_muted");
  });

  it("are read by the person, by a child's guardians when an adult wrote, and removed by the person", async () => {
    const x = await world();
    await consent(x.teen.id);
    const { id } = await add(x.teen.id);
    await share(x.teen.id, x.groupId);
    const shared = `/groups/${x.groupId}/shared-workouts/${id}`;
    const own = `/me/workouts/${id}/comments`;
    const first = await ok<{ id: string }>(x.coach.id, "POST", `${shared}/comments`, {
      text: "Hur kändes det?",
    });
    const answer = await ok<{ id: string }>(x.teen.id, "POST", own, {
      groupId: x.groupId,
      text: "Tungt",
    });
    const both = [
      { id: first.id, writtenAs: "leader", text: "Hur kändes det?" },
      { id: answer.id, writtenAs: "person", text: "Tungt" },
    ];
    const mine = await ok<WorkoutComments>(x.teen.id, "GET", own);
    expect(mine).toMatchObject({ canWrite: true, teams: [{ shown: true, comments: both }] });
    expect(mine.teams[0]!.comments.map((c) => c.mine)).toEqual([false, true]);
    // Every leader of the team sees them; the guardian what the adult wrote.
    expect((await ok<SharedWorkoutView>(x.assistant.id, "GET", shared)).comments).toMatchObject(
      both,
    );
    const guardians = await ok<WorkoutComments>(x.parent.id, "GET", own);
    expect(guardians).toMatchObject({ canWrite: false, teams: [{ comments: [both[0]] }] });
    expect(guardians.teams[0]!.comments).toHaveLength(1);
    expect(
      (await api(x.parent.id, "POST", `${own}/${answer.id}/report`, { reason: "other" }))
        .statusCode,
    ).toBe(404);

    // Sealed in the database, and nothing of it in the events or the history.
    const { rows } = await admin<{ found: boolean }>(
      `SELECT (SELECT bool_or(c::text LIKE '%Tungt%') FROM workout_comments c) OR
        (SELECT coalesce(bool_or(o.payload::text LIKE '%Tungt%'), false) FROM outbox.events o) OR
        (SELECT coalesce(bool_or(h::text LIKE '%Tungt%'), false) FROM history.record_changes h) AS found`,
    );
    expect(rows[0]!.found).toBe(false);

    // The person takes away what the leader wrote.
    await ok(x.teen.id, "DELETE", `${own}/${first.id}`);
    expect((await ok<SharedWorkoutView>(x.coach.id, "GET", shared)).comments).toHaveLength(1);
    // Stopping the share leaves the comments with the person, who cannot answer then.
    await ok(x.teen.id, "PUT", `/me/training/shares/${x.groupId}`, { scope: "none" });
    expect(await ok<WorkoutComments>(x.teen.id, "GET", own)).toMatchObject({
      teams: [{ shown: false, comments: [{ id: answer.id }] }],
    });
    expect(await refused(x.teen.id, "POST", own, { groupId: x.groupId, text: "Hej" })).toBe(
      "training_share_none",
    );
  });

  it("are the guardian's to answer and remove while the child is under 13", async () => {
    const x = await world();
    await consent(x.parent.id, x.child.id);
    const { id } = await add(x.parent.id, run({ personId: x.child.id }));
    await share(x.parent.id, x.groupId, { personId: x.child.id });
    const own = `/me/workouts/${id}/comments`;
    const answer = await ok<{ id: string }>(x.parent.id, "POST", own, {
      groupId: x.groupId,
      text: "Hon tyckte det var kul",
    });
    expect(await ok<WorkoutComments>(x.parent.id, "GET", own)).toMatchObject({
      canWrite: true,
      teams: [{ comments: [{ id: answer.id, writtenAs: "guardian" }] }],
    });
    await ok(x.parent.id, "DELETE", `${own}/${answer.id}`);
  });

  it("are reported to the safeguarding officers, never to the one it is about", async () => {
    const x = await world();
    // The coach is an officer too.
    const officer = await buildPerson(s);
    await s.memberships.addMember(x.club.ctx, officer.id);
    for (const p of [officer, x.coach]) {
      await s.roles.assignRole(x.club.ctx, p.id, "safeguarding_officer");
    }
    await consent(x.teen.id);
    const { id } = await add(x.teen.id);
    await share(x.teen.id, x.groupId);
    const shared = `/groups/${x.groupId}/shared-workouts/${id}/comments`;
    const comment = await ok<{ id: string }>(x.coach.id, "POST", shared, { text: "Olämpligt" });
    expect(
      await refused(x.coach.id, "POST", `${shared}/${comment.id}/report`, { reason: "other" }),
    ).toBe("chat_report_own");
    const report = `/me/workouts/${id}/comments/${comment.id}/report`;
    await ok(x.teen.id, "POST", report, { reason: "unsafe_contact", note: "Känns fel" });
    await ok(x.teen.id, "POST", report, { reason: "unsafe_contact" });
    await ok(x.parent.id, "POST", report, { reason: "inappropriate" });

    const cases = `/clubs/${x.club.id}/safeguarding/workout-comments`;
    const seen = await ok<WorkoutCommentReportPage>(officer.id, "GET", cases);
    expect(seen.items).toHaveLength(2);
    const [byParent, byTeen] = seen.items;
    expect(byTeen).toMatchObject({
      reason: "unsafe_contact",
      note: "Känns fel",
      text: "Olämpligt",
      status: "open",
      commentRemains: true,
      reported: { id: x.coach.id },
      reporter: { id: x.teen.id },
    });
    // The coach, officer or not, never learns that there is a case.
    expect((await ok<WorkoutCommentReportPage>(x.coach.id, "GET", cases)).items).toEqual([]);
    const close = `${cases}/${byTeen!.id}/close`;
    expect((await api(x.coach.id, "POST", close, { outcome: "no_action" })).statusCode).toBe(404);
    expect((await api(x.assistant.id, "GET", cases)).statusCode).toBe(403);

    await ok(officer.id, "POST", close, { outcome: "comment_removed", note: "Pratat med ledaren" });
    expect(await refused(officer.id, "POST", close, { outcome: "no_action" })).toBe(
      "chat_report_closed",
    );
    expect(
      (await ok<WorkoutComments>(x.teen.id, "GET", `/me/workouts/${id}/comments`)).teams[0]!
        .comments,
    ).toEqual([]);
    // The other report of it is still a case, with what was written.
    const open = await ok<WorkoutCommentReportPage>(officer.id, "GET", `${cases}?status=open`);
    expect(open.items).toMatchObject([
      { id: byParent!.id, text: "Olämpligt", commentRemains: false },
    ]);
  });
});

describe("tips", () => {
  const send = (x: World, more: Record<string, unknown> = {}) =>
    ok<{ id: string }>(x.coach.id, "POST", `/groups/${x.groupId}/training-tips`, {
      form: "run",
      title: "Lugn runda",
      text: "I pratfart",
      durationS: 1800,
      ...more,
    });
  const mine = async (by: string, personId?: string) =>
    (
      await ok<MyTrainingTips>(
        by,
        "GET",
        `/me/training/tips${personId ? `?personId=${personId}` : ""}`,
      )
    ).items;

  it("go to the team or to some of it, are shown until their last day and put aside unseen", async () => {
    const x = await world();
    for (const p of [x.adult, x.mate, x.teen]) await consent(p.id);
    const all = await send(x);
    const one = await send(x, { title: "Till dig", personIds: [x.adult.id] });
    const later = await send(x, {
      title: "Sen",
      fromDay: at(3 * DAY).slice(0, 10),
      untilDay: at(5 * DAY).slice(0, 10),
    });
    expect((await mine(x.adult.id)).map((e) => e.id).sort()).toEqual(
      [all.id, one.id, later.id].sort(),
    );
    // One for later is shown at once, with its days: the notice leads to it.
    expect((await mine(x.mate.id)).map((e) => e.id).sort()).toEqual([all.id, later.id].sort());
    expect((await mine(x.parent.id, x.teen.id)).map((e) => e.id).sort()).toEqual(
      [all.id, later.id].sort(),
    );
    await admin(
      "UPDATE workout_tips SET from_day = current_date - 9, until_day = current_date - 2 WHERE id = $1",
      [later.id],
    );
    expect((await mine(x.adult.id)).map((e) => e.id).sort()).toEqual([all.id, one.id].sort());
    expect((await mine(x.adult.id))[0]).toMatchObject({ groupId: x.groupId, done: false });
    // Not the others', nor one that is no longer shown.
    expect((await api(x.mate.id, "GET", `/me/training/tips/${one.id}`)).statusCode).toBe(404);
    expect((await api(x.adult.id, "GET", `/me/training/tips/${later.id}`)).statusCode).toBe(404);
    const detail = await ok<MyTrainingTipDetail>(x.adult.id, "GET", `/me/training/tips/${one.id}`);
    expect(detail).toMatchObject({
      title: "Till dig",
      text: "I pratfart",
      version: null,
      author: { id: x.coach.id },
    });

    await ok(x.adult.id, "POST", `/me/training/tips/${all.id}/dismiss`);
    await ok(x.adult.id, "POST", `/me/training/tips/${all.id}/dismiss`);
    await ok(x.adult.id, "POST", `/me/training/tips/${one.id}/dismiss`);
    expect(await mine(x.adult.id)).toEqual([]);
    const page = await ok<TrainingTipPage>(x.coach.id, "GET", `/groups/${x.groupId}/training-tips`);
    expect(page.items.map((e) => e.id)).toEqual([later.id, one.id, all.id]);
    expect(page.items[1]).toMatchObject({
      everyone: false,
      people: [{ id: x.adult.id }],
      done: null,
    });
    expect(JSON.stringify(page)).not.toContain("dismiss");

    await ok(x.assistant.id, "DELETE", `/groups/${x.groupId}/training-tips/${all.id}`);
    expect(await mine(x.mate.id)).toEqual([]);
  });

  it("say how many did it from five people, never who", async () => {
    const x = await world();
    const tip = await send(x);
    const done = async () =>
      (await ok<TrainingTipPage>(x.coach.id, "GET", `/groups/${x.groupId}/training-tips`)).items[0]!
        .done;
    const people = [x.adult.id, x.mate.id, x.teen.id];
    while (people.length < 5) {
      const { id } = await buildPerson(s);
      await s.memberships.addMember(x.club.ctx, id);
      await s.memberships.addToGroup(x.club.ctx, x.groupId, id, "member");
      people.push(id);
    }
    for (const id of people) {
      expect(await done()).toBeNull();
      await consent(id);
      await add(id, run({ tipId: tip.id }));
    }
    expect(await done()).toBe(5);
    expect((await mine(x.adult.id))[0]).toMatchObject({ done: true });
    const res = await api(x.coach.id, "GET", `/groups/${x.groupId}/training-tips`);
    for (const id of people) expect(res.body).not.toContain(id);
  });

  it("only to people in the team, with sound days, and by the chat's rules", async () => {
    const x = await world();
    const url = `/groups/${x.groupId}/training-tips`;
    const tip = { form: "run", title: "Ett" };
    expect(await refused(x.coach.id, "POST", url, { ...tip, personIds: [x.otherCoach.id] })).toBe(
      "training_tip_people",
    );
    for (const days of [
      { fromDay: "2020-01-01", untilDay: "2020-02-01" },
      { fromDay: at(5 * DAY).slice(0, 10), untilDay: at(3 * DAY).slice(0, 10) },
      { untilDay: at(500 * DAY).slice(0, 10) },
    ]) {
      expect(await refused(x.coach.id, "POST", url, { ...tip, ...days })).toBe("training_tip_days");
    }
    expect((await api(x.coach.id, "POST", url, { form: "run" })).statusCode).toBe(400);
    // There are children in the team, and the assistant has no check.
    expect(await refused(x.assistant.id, "POST", url, tip)).toBe("chat_background_check");
    await ok(x.assistant.id, "POST", url, { ...tip, personIds: [x.adult.id] });
    await switchClub(x.club, false);
    expect(await refused(x.coach.id, "POST", url, tip)).toBe("training_sharing_off");
  });

  it("can be taken from the training library, and read by whoever got it", async () => {
    const x = await world();
    await consent(x.adult.id);
    const items = `/clubs/${x.club.id}/training-items`;
    const item = await ok<{ id: string }>(x.coach.id, "POST", items, {
      kind: "exercise",
      title: "Trappan",
      language: "sv",
    });
    await ok(x.coach.id, "PATCH", `${items}/${item.id}`, { status: "club" });
    const { rows } = await admin<{ id: string }>(
      "SELECT current_version_id AS id FROM training_items WHERE id = $1",
      [item.id],
    );
    const tip = await send(x, { title: undefined, trainingVersionId: rows[0]!.id });
    const got = await ok<MyTrainingTipDetail>(x.adult.id, "GET", `/me/training/tips/${tip.id}`);
    expect(got).toMatchObject({ title: "Trappan", version: { id: rows[0]!.id } });
  });
});

describe("the policy and the database", () => {
  it("give the same kinds for the same choices", async () => {
    const day = (n: number) => new Date(Date.UTC(2026, 0, n));
    const kinds = ["basic", "sets"] as const;
    const facts: ShareFacts[] = [];
    for (const guardianDecides of [true, false])
      for (const shareBy of [null, true, false])
        for (const scope of ["chosen", "all"] as const)
          for (const since of [null, day(10)])
            for (const startedAt of [day(9), day(10), day(11)])
              for (const choice of [
                null,
                ...[true, false].flatMap((byGuardian) => [
                  { shared: true, kinds: null, byGuardian },
                  { shared: true, kinds: ["basic", "pulse"] as const, byGuardian },
                  { shared: false, kinds: null, byGuardian },
                ]),
              ])
                for (const otherClub of [false, true])
                  facts.push({
                    otherClub,
                    guardianDecides,
                    share: shareBy === null ? null : { scope, kinds, since, byGuardian: shareBy },
                    choice,
                    startedAt,
                  });
    const list = (k: readonly string[] | null | undefined) => (k ? `{${k.join(",")}}` : null);
    await t.db.withSystem("test", {}, async (tx) => {
      for (const f of facts) {
        const { rows } = await tx.execute<{ kinds: string[] | null }>(sql`
          SELECT app.workout_share_kinds(${f.share?.scope ?? null}::text,
            ${list(f.share?.kinds)}::text[], ${f.share?.since?.toISOString() ?? null}::timestamptz,
            ${f.share?.byGuardian ?? null}::boolean, ${f.guardianDecides}::boolean,
            ${f.startedAt.toISOString()}::timestamptz, ${f.choice?.shared ?? null}::boolean,
            ${list(f.choice?.kinds)}::text[], ${f.choice?.byGuardian ?? null}::boolean,
            ${f.otherClub}::boolean) AS kinds`);
        expect(rows[0]!.kinds, JSON.stringify(f)).toEqual(sharedKinds(f));
      }
    });
  });

  it("let the same people in: the list has what the page of one opens, person by person", async () => {
    const x = await world();
    const ids: string[] = [];
    await consent(x.adult.id);
    await consent(x.teen.id);
    await consent(x.parent.id, x.child.id);
    ids.push(
      (await add(x.adult.id)).id,
      (await add(x.adult.id, run({ startedAt: at(-9 * DAY) }))).id,
    );
    ids.push((await add(x.teen.id)).id, (await add(x.parent.id, run({ personId: x.child.id }))).id);
    await share(x.adult.id, x.groupId);
    await share(x.parent.id, x.groupId, { personId: x.child.id });
    await share(x.teen.id, x.groupId, { scope: "chosen" });
    // A section above leads nothing here, nor does an owner of the group.
    const compare = async () => {
      for (const by of [x.coach, x.assistant, x.otherCoach, x.former, x.club.manager, x.mate]) {
        const listed = await t.db.withTenant(actor(by.id, x.club.id), async (tx) => {
          const { rows } = await tx.execute<{ id: string }>(
            sql`SELECT id FROM app.shared_workouts(${x.groupId}::uuid, NULL, NULL, NULL, 50)`,
          );
          return rows.map((r) => r.id);
        });
        const { rows: lead } = await t.db.withSystem("test", { clubId: x.club.id }, (tx) =>
          tx.execute<{ leads: boolean }>(
            sql`SELECT ${by.id}::uuid = ANY (app.team_leaders(${x.groupId}::uuid)) AS leads`,
          ),
        );
        const list = await api(by.id, "GET", `/groups/${x.groupId}/shared-workouts`);
        expect(list.statusCode === 200, by.id).toBe(lead[0]!.leads);
        for (const id of ids) {
          const { statusCode } = await api(
            by.id,
            "GET",
            `/groups/${x.groupId}/shared-workouts/${id}`,
          );
          expect(statusCode === 200, `${by.id} ${id}`).toBe(listed.includes(id));
        }
      }
    };
    await compare();
    await ok(x.teen.id, "PUT", `/me/workouts/${ids[2]}/sharing/${x.groupId}`, { choice: "shared" });
    await setAge(x.child.id, 13, -1);
    await compare();
    expect((await idsOf(x.coach.id, x.groupId)).sort()).toEqual([ids[0], ids[2]].sort());
    await switchClub(x.club, false);
    await compare();
  });
});

describe("export, merging and erasure", () => {
  it("the file has the choices and what was written, as whoever asks may read it", async () => {
    const x = await world();
    await consent(x.teen.id);
    const { id } = await add(x.teen.id);
    await share(x.teen.id, x.groupId);
    await ok(x.teen.id, "PUT", `/me/workouts/${id}/sharing/${x.groupId}`, { choice: "shared" });
    await ok(x.coach.id, "POST", `/groups/${x.groupId}/shared-workouts/${id}/comments`, {
      text: "Bra",
    });
    await ok(x.teen.id, "POST", `/me/workouts/${id}/comments`, {
      groupId: x.groupId,
      text: "Tack",
    });
    const file = (requester: string, subject: string) =>
      t.db.withSystem("test", {}, (tx) => s.workoutSharing.exportInTx(tx, subject, requester));
    const own = await file(x.teen.id, x.teen.id);
    expect(own).toMatchObject({
      shares: [{ groupId: x.groupId, scope: "all", textVersion: TRAINING_SHARE_TEXT_VERSION }],
      choices: [{ workoutId: id, shared: true }],
      comments: [{ text: "Bra" }, { text: "Tack" }],
      written: [],
    });
    expect((await file(x.parent.id, x.teen.id))!.comments.map((c) => c.text)).toEqual(["Bra"]);
    expect(await file(x.coach.id, x.teen.id)).toBeNull();
    // What the leader wrote is in the leader's, without whose workout it was.
    const leaders = await file(x.coach.id, x.coach.id);
    expect(leaders!.written.map((c) => c.text)).toEqual(["Bra"]);
    expect(JSON.stringify(leaders)).not.toContain(id);
  });

  it("a merge takes the shares along, and undoing it gives them back", async () => {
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
    const { id } = await add(duplicate.id);
    await share(duplicate.id, x.groupId);
    await ok(x.coach.id, "POST", `/groups/${x.groupId}/shared-workouts/${id}/comments`, {
      text: "Hej",
    });
    await admin("DELETE FROM accounts WHERE person_id = $1", [duplicate.id]);
    const merge = await s.merge.merge(x.club.ctx, kept.id, duplicate.id);
    const { items } = await page(x.coach.id, x.groupId);
    expect(items.map((w) => [w.id, w.person.id])).toEqual([[id, kept.id]]);
    const read = await ok<WorkoutComments>(kept.id, "GET", `/me/workouts/${id}/comments`);
    expect(read.teams[0]!.comments).toHaveLength(1);
    await s.merge.undo(x.club.ctx, merge.id);
    expect((await page(x.coach.id, x.groupId)).items.map((w) => w.person.id)).toEqual([
      duplicate.id,
    ]);
  });

  it("erasing or taking the consent back leaves nothing, also in the history", async () => {
    const x = await world();
    for (const p of [x.adult, x.mate]) {
      await consent(p.id);
      const { id } = await add(p.id);
      await share(p.id, x.groupId);
      await ok(p.id, "PUT", `/me/workouts/${id}/sharing/${x.groupId}`, { choice: "shared" });
      await ok(x.coach.id, "POST", `/groups/${x.groupId}/shared-workouts/${id}/comments`, {
        text: "Hej",
      });
    }
    const left = async (personId: string) =>
      (
        await admin<{ n: number }>(
          `SELECT (SELECT count(*) FROM workout_shares WHERE person_id = $1)::int
            + (SELECT count(*) FROM workout_share_choices WHERE person_id = $1)::int
            + (SELECT count(*) FROM workout_comments WHERE person_id = $1)::int AS n`,
          [personId],
        )
      ).rows[0]!.n;
    expect(await left(x.adult.id)).toBe(3);
    await t.query("retention", "SELECT privacy.erase_person($1, 'test')", [x.adult.id]);
    await ok(x.mate.id, "DELETE", "/me/training/consent");
    expect([await left(x.adult.id), await left(x.mate.id)]).toEqual([0, 0]);
    // What a leader wrote is theirs too: erasing the leader takes it away.
    const { rows } = await admin<{ n: number }>(
      `SELECT count(*)::int AS n FROM history.record_changes
       WHERE table_name IN ('public.workout_shares', 'public.workout_share_choices',
         'public.workout_comments') AND (old_values::text LIKE $1 OR new_values::text LIKE $1)`,
      [`%${x.adult.id}%`],
    );
    expect(rows[0]!.n).toBe(0);
  });
});
