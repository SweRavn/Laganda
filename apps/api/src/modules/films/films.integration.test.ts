// SPDX-License-Identifier: AGPL-3.0-only
// Films for the team's own learning (P4.1 part A) through the API: when an
// activity can be filmed, sending a film in parts to the real storage, who
// sees it, the other club's answer, taking down and keeping, and above all
// that a protected identity and an ordinary no are the same thing to
// everybody, in every answer and in what an answer costs.

import { getCountryPack, SUPPORTED_COUNTRIES } from "@laganda/country-packs";
import { cheapestCost } from "@laganda/db/testing";
import {
  addDays,
  type ClubFilmSettings,
  type CreateFilmResult,
  FILM_LIMITS,
  type FilmAgreement,
  type FilmList,
  type FilmObjectionList,
  type FilmQuestionList,
  type FilmRequestList,
  type FilmWatch,
  type GroupFilmSettings,
  localDate,
  type PublicFilmAgreement,
  uuidv7,
} from "@laganda/shared";
import { beforeAll, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import {
  actor,
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
import {
  type ApiResponse,
  detailOf,
  type Method,
  useConcurrencyTest,
} from "../../testing/concurrency.ts";
import { auditActionsOf } from "../../testing/core.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { createTestApp, NO_RATE_LIMITS } from "../../testing/test-app.ts";

const h = useConcurrencyTest({
  FEATURE_FILM: "true",
  S3_ENDPOINT: process.env.S3_ENDPOINT,
  S3_PUBLIC_ENDPOINT: process.env.S3_ENDPOINT,
  S3_REGION: process.env.S3_REGION ?? "garage",
  S3_BUCKET_FILMS: process.env.S3_BUCKET_FILMS ?? "laganda-films",
  S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
  S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
});

const MIN = 60_000;
const today = localDate(new Date(), "Europe/Stockholm");
const born = (years: number) => addDays(today, -Math.round(years * 365.25) - 5);

const api = (personId: string | null, method: Method, url: string, body?: unknown) =>
  h.api(personId, method, url, { mfa: true, ...(body === undefined ? {} : { body }) });
async function ok<T>(
  personId: string | null,
  method: Method,
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await api(personId, method, path, body);
  expect(res.statusCode, `${method} ${path}: ${res.body}`).toBeLessThan(300);
  return (res.body === "" ? null : res.json()) as T;
}
const admin = <T extends object>(text: string, values: unknown[] = []) =>
  h.t.query<T & Record<string, unknown>>("admin", text, values);

/** A club that films, with a team of adults and one training that is on now. */
async function world() {
  const { s } = h;
  const club = await buildClub(s);
  await subscribeToFeatures(h.t, [club.id], ["streaming"]);
  const newTeam = async (name: string) =>
    (await s.groups.createGroup(club.ctx, { name, kind: "team" })).id;
  const group = await newTeam("Dam senior");
  const join = async (
    fn: "member" | "head_coach",
    overrides: object = {},
    to = group,
  ): Promise<BuiltPerson> => {
    const person = await buildPerson(s, { birthDate: born(25), ...overrides });
    await s.memberships.addMember(club.ctx, person.id);
    await s.memberships.addToGroup(club.ctx, to, person.id, fn);
    return person;
  };
  const coach = await join("head_coach");
  const [anna, bo, cia] = [await join("member"), await join("member"), await join("member")];
  const guest = await buildPerson(s, { birthDate: born(25) });
  await s.memberships.addMember(club.ctx, guest.id);
  const parent = await buildPerson(s, { birthDate: born(45) });
  const { child } = await s.guardianships.addChild(actor(parent.id), {
    givenName: "Oskar",
    familyName: parent.familyName,
    birthDate: born(15),
  });
  await s.memberships.addMember(club.ctx, child.id);
  await s.memberships.addToGroup(club.ctx, group, child.id);
  const otherTeam = await newTeam("Herr senior");
  const otherCoach = await join("head_coach", {}, otherTeam);
  const officer = await buildPerson(s);
  await s.memberships.addMember(club.ctx, officer.id);
  await s.roles.assignRole(club.ctx, officer.id, "safeguarding_officer");
  const joined = (groupId: string) =>
    admin(
      "UPDATE group_memberships SET valid_from = valid_from - interval '2 days' WHERE group_id = $1",
      [groupId],
    );
  await joined(group);
  await joined(otherTeam);

  const start = Date.now() - 30 * MIN;
  const activity = async (kind: "match" | "training" = "training", groupId = group) =>
    (
      await s.activities.createActivity(club.ctx, groupId, {
        kind,
        title: "Passet",
        startsAt: new Date(start).toISOString(),
        endsAt: new Date(start + 90 * MIN).toISOString(),
        ...(kind === "match" ? { opponent: "Gästerna IF" } : {}),
      })
    ).activity.id;
  const present = async (activityId: string, people: { id: string }[]) => {
    for (const p of people) {
      await admin(
        `INSERT INTO attendance_records (club_id, activity_id, person_id, status, role, guest,
           recorded_by_person_id)
         VALUES ($1, $2, $3, 'present', 'participant', $4, $5)`,
        [club.id, activityId, p.id, p.id === guest.id, coach.id],
      );
    }
  };
  await ok(club.manager.id, "PUT", `/clubs/${club.id}/film-settings`, {
    learningOn: true,
    withoutAssessment: { reason: "Ett test" },
  });
  await ok(coach.id, "PUT", `/groups/${group}/film-settings`, {
    learningOn: true,
    whoMayFilm: "everyone",
  });
  const trainingId = await activity();
  return {
    ...{ club, group, coach, anna, bo, cia, guest, parent, child, officer, otherTeam, otherCoach },
    ...{ join, joined, activity, present, trainingId, start },
  };
}
type World = Awaited<ReturnType<typeof world>>;

const films = (person: { id: string }, activityId: string) =>
  ok<FilmList>(person.id, "GET", `/activities/${activityId}/films`);
const objects = (person: { id: string }, clubId: string, objected: boolean, by = person) =>
  ok<FilmObjectionList>(by.id, "PUT", `/me/film-objections/${person.id}`, { clubId, objected });
const FILM = { contentType: "video/mp4", size: 1000, seconds: 12, sound: false };

/** A finished film, as the worker leaves it. */
async function film(activityId: string, clubId: string, by: { id: string }, extra = {}) {
  const id = uuidv7();
  await admin(
    `INSERT INTO films (id, club_id, activity_id, made_by_person_id, content_type, size, seconds,
       state, codec, keep_until)
     VALUES ($1, $2, $3, $4, 'video/mp4', 1000, $5, 'ready', 'h264', current_date + 90)`,
    [id, clubId, activityId, by.id, (extra as { seconds?: number }).seconds ?? 12],
  );
  return id;
}

/** A match the other club has said yes to by its link. */
async function agreedMatch(x: World) {
  const matchId = await x.activity("match");
  const { link } = await ok<FilmAgreement>(
    x.coach.id,
    "PUT",
    `/activities/${matchId}/film-agreement`,
    { team: null },
  );
  const key = link!.split("/").at(-1)!;
  await ok(null, "POST", `/public/film-agreements/${key}`, {
    ...{ answer: "yes", name: "Kim Ek", role: "Tränare" },
  });
  return { matchId, key };
}

let w: World;
let elsewhere: BuiltClub;
beforeAll(async () => {
  await admin("CREATE EXTENSION IF NOT EXISTS pg_stat_statements");
  w = await world();
  elsewhere = await buildClub(h.s);
  await subscribeToFeatures(h.t, [elsewhere.id], ["streaming"]);
});

describe("a protected identity and an ordinary no", () => {
  /** The identical answers, whatever is signed, made or timed left out. */
  const plain = (res: ApiResponse) => ({
    status: res.statusCode,
    body: res.body
      .replace(/https?:[^"]+/g, "<url>")
      .replace(/"(requestId|instance|expiresAt|createdAt)":"[^"]*"/g, '"$1":""'),
  });

  it("cannot be told apart by anybody, in any answer or by its cost", async () => {
    const x = await world();
    // `bo` "ska inte filmas"; two films are there, one from before.
    const filmId = await film(x.trainingId, x.club.id, x.anna);
    await admin(
      `INSERT INTO film_removal_requests (club_id, kind, activity_id, film_id, about_sealed)
       VALUES ($1, 'report', $2, $3, NULL)`,
      [x.club.id, x.trainingId, filmId],
    );
    // A match of ours, and the other club's match against us, which it wants to film.
    const matchId = await x.activity("match");
    await admin(
      `INSERT INTO film_agreements (club_id, activity_id, keep_days, key_hash, answer, answered_at)
       VALUES ($1, $2, 30, repeat('a', 64), 'yes', now())`,
      [x.club.id, matchId],
    );
    const theirs = await h.s.groups.createGroup(elsewhere.ctx, { name: "Damer", kind: "team" });
    const theirCoach = await buildPerson(h.s, { birthDate: born(40) });
    await h.s.memberships.addMember(elsewhere.ctx, theirCoach.id);
    await h.s.memberships.addToGroup(elsewhere.ctx, theirs.id, theirCoach.id, "head_coach");
    const theirMatch = (
      await h.s.activities.createActivity(elsewhere.ctx, theirs.id, {
        kind: "match",
        title: "Match",
        opponent: x.club.name,
        startsAt: new Date(x.start).toISOString(),
        endsAt: new Date(x.start + 90 * MIN).toISOString(),
      })
    ).activity.id;
    await ok(elsewhere.manager.id, "PUT", `/clubs/${elsewhere.id}/film-settings`, {
      learningOn: true,
      withoutAssessment: { reason: "Ett test" },
    });
    await ok(theirCoach.id, "PUT", `/groups/${theirs.id}/film-settings`, { learningOn: true });
    await ok(theirCoach.id, "PUT", `/activities/${theirMatch}/film-agreement`, {
      team: { clubId: x.club.id, groupId: x.group },
    });
    const question = await ok<FilmQuestionList>(
      x.coach.id,
      "GET",
      `/groups/${x.group}/film-agreements`,
    );
    await ok(x.coach.id, "PUT", `/groups/${x.group}/film-agreements/${question.items[0]!.id}`, {
      answer: "yes",
    });
    // Nobody at all of those a protected identity is hidden from.
    const people: Record<string, string | null> = {
      "its leader": x.coach.id,
      "a member who took part": x.anna.id,
      "who made the film": x.anna.id,
      "another member": x.cia.id,
      "a guest": x.guest.id,
      "a guardian": x.parent.id,
      "the club's manager": x.club.manager.id,
      "who handles safeguarding": x.officer.id,
      "another team's leader": x.otherCoach.id,
      "the other club's leader": theirCoach.id,
      "the other club's manager": elsewhere.manager.id,
      nobody: null,
    };
    const requests: [Method, string, unknown?][] = [
      ["GET", `/activities/${x.trainingId}/films`],
      ["GET", `/activities/${matchId}/films`],
      ["GET", `/activities/${theirMatch}/films`],
      ["POST", `/activities/${x.trainingId}/films`, { ...FILM, id: uuidv7() }],
      ["POST", `/activities/${theirMatch}/films`, { ...FILM, id: uuidv7() }],
      ["GET", `/films/${filmId}/watch`],
      ["GET", `/groups/${x.group}/film-settings`],
      ["GET", `/groups/${x.group}/film-agreements`],
      ["GET", `/clubs/${x.club.id}/film-settings`],
      ["GET", `/clubs/${x.club.id}/film-requests`],
    ];
    const snapshot = async () => {
      const out: Record<string, unknown> = {};
      for (const [who, personId] of Object.entries(people)) {
        for (const [method, path, body] of requests) {
          out[`${who}: ${method} ${path}`] = plain(await api(personId, method, path, body));
        }
        // The caches are warm now: what is counted is the answers' own work.
        const cost = await cheapestCost(h.t, who, async () => {
          for (const [method, path, body] of requests) await api(personId, method, path, body);
        });
        out[`${who}: statements`] = cost.statements;
      }
      return out;
    };
    await admin("INSERT INTO film_objections (club_id, person_id) VALUES ($1, $2)", [
      x.club.id,
      x.bo.id,
    ]);
    const objected = await snapshot();
    const seen = await films(x.coach, x.trainingId);
    expect(seen.check).toMatchObject({
      missing: ["people"],
      refusing: [{ displayName: `${x.bo.givenName} ${x.bo.familyName}` }],
    });
    expect(seen.items[0]?.state).toBe("hidden");
    await admin("DELETE FROM film_objections WHERE person_id = $1", [x.bo.id]);
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [x.bo.id]);
    const hidden = await snapshot();
    expect(hidden).toEqual(objected);
    await admin("UPDATE people SET protected_identity = false WHERE id = $1", [x.bo.id]);
    await admin(
      "UPDATE club_profiles SET protected_identity_club = true WHERE person_id = $1 AND club_id = $2",
      [x.bo.id, x.club.id],
    );
    expect(await snapshot()).toEqual(objected);

    // And that both mean something: without either the answers are others.
    await admin("UPDATE club_profiles SET protected_identity_club = false WHERE person_id = $1", [
      x.bo.id,
    ]);
    const list = await films(x.coach, x.trainingId);
    expect(list.check?.missing).toEqual([]);
    expect(list.items[0]?.state).toBe("ready");
  }, 300_000);
});

describe("the switches", () => {
  it("answers nothing at all with FEATURE_FILM off, whoever asks", async () => {
    const off = await createTestApp({
      ...{ NODE_ENV: "development", DATABASE_URL: h.t.url("app"), DEV_AUTH: "true" },
      ...{ DEV_AUTH_KEY: TEST_DEV_AUTH_KEY, ...NO_RATE_LIMITS },
    });
    try {
      const filmId = await film(w.trainingId, w.club.id, w.anna);
      const server = off.app.getHttpAdapter().getInstance();
      for (const [method, url, payload] of [
        ["GET", `/activities/${w.trainingId}/films`],
        ["POST", `/activities/${w.trainingId}/films`, { ...FILM, id: uuidv7() }],
        ["GET", `/films/${filmId}/watch`],
        ["POST", `/films/${filmId}/take-down`],
        ["GET", `/groups/${w.group}/film-settings`],
        ["GET", `/groups/${w.group}/film-agreements`],
        ["GET", `/me/film-objections/${w.coach.id}`],
        ["GET", `/public/clubs/${w.club.slug}/filming`],
        ["GET", `/public/film-agreements/${"x".repeat(43)}`],
      ] as [Method, string, object?][]) {
        const res = await server.inject({
          ...{ method, url: `/api/v1${url}`, ...(payload ? { payload } : {}) },
          headers: { authorization: `Bearer ${await devToken(w.coach.id, { mfa: true })}` },
        });
        expect(res.statusCode, `${method} ${url}`).toBe(404);
      }
    } finally {
      await admin("DELETE FROM films WHERE activity_id = $1", [w.trainingId]);
      await off.close();
    }
  });

  it("does nothing until the service, the club and the group are on", async () => {
    const x = await world();
    await ok(x.coach.id, "PUT", `/groups/${x.group}/film-settings`, { learningOn: false });
    const filmId = await film(x.trainingId, x.club.id, x.anna);
    expect(await films(x.coach, x.trainingId)).toMatchObject({ on: false, check: null, items: [] });
    expect((await api(x.anna.id, "GET", `/films/${filmId}/watch`)).statusCode).toBe(404);
    const refused = await api(x.coach.id, "POST", `/activities/${x.trainingId}/films`, {
      ...FILM,
      id: uuidv7(),
    });
    expect(detailOf(refused)).toBe("film_not_allowed");
    await ok(x.coach.id, "PUT", `/groups/${x.group}/film-settings`, { learningOn: true });
    expect((await films(x.coach, x.trainingId)).on).toBe(true);
    await ok(x.club.manager.id, "PUT", `/clubs/${x.club.id}/film-settings`, { learningOn: false });
    expect((await films(x.anna, x.trainingId)).on).toBe(false);
  });

  it("asks the club for an assessment, or the reason to go on without", async () => {
    const club = await buildClub(h.s);
    await subscribeToFeatures(h.t, [club.id], ["streaming"]);
    const path = `/clubs/${club.id}/film-settings`;
    const res = await api(club.manager.id, "PUT", path, { learningOn: true });
    expect(res.statusCode).toBe(409);
    const settings = await ok<ClubFilmSettings>(club.manager.id, "PUT", path, {
      learningOn: true,
      withoutAssessment: { reason: "Styrelsen har beslutat det" },
    });
    expect(settings).toMatchObject({ learningOn: true, whoMayFilm: null, keepDays: null });
    expect(settings.infoUrl).toContain(`/filming/${club.slug}`);
    expect(await auditActionsOf(h.t, club.id)).toContain("club.film_settings.changed");
  });

  it("keeps a group within the club's limits, and chooses only its own members", async () => {
    const x = await world();
    await ok(x.club.manager.id, "PUT", `/clubs/${x.club.id}/film-settings`, {
      whoMayFilm: "chosen",
      keepDays: 30,
    });
    const path = `/groups/${x.group}/film-settings`;
    const wrong = await api(x.coach.id, "PUT", path, { chosenPersonIds: [x.otherCoach.id] });
    expect(detailOf(wrong)).toBe("film_maker_not_in_group");
    const settings = await ok<GroupFilmSettings>(x.coach.id, "PUT", path, {
      keepDays: 60,
      chosenPersonIds: [x.anna.id],
    });
    expect(settings.applied).toEqual({ on: true, whoMayFilm: "chosen", keepDays: 30 });
    expect(settings.chosen.map((p) => p.id)).toEqual([x.anna.id]);
    expect((await films(x.anna, x.trainingId)).canFilm).toBe(true);
    expect((await films(x.cia, x.trainingId)).canFilm).toBeNull();
  });
});

describe("filming", () => {
  it("tells the leaders what is missing, and everybody else only that it cannot be filmed", async () => {
    const x = await world();
    await objects(x.bo, x.club.id, true);
    const young = await x.join("member", { birthDate: born(10) });
    await x.joined(x.group);
    const coach = await films(x.coach, x.trainingId);
    expect(coach).toMatchObject({ canFilm: false, windowOpen: true });
    expect(coach.check).toMatchObject({ missing: ["age", "people"], learningAge: 13 });
    expect(coach.check?.refusing).toHaveLength(1);
    const anna = await films(x.anna, x.trainingId);
    expect(anna).toMatchObject({ canFilm: false, check: null, agreement: null });
    expect(JSON.stringify(anna)).not.toContain(x.bo.familyName);
    // The written reason answers for the age; marking who is there for the rest.
    await ok(x.coach.id, "PUT", `/groups/${x.group}/film-settings`, {
      underAgeReason: "Spelarna och föräldrarna vill se spelövningarna.",
    });
    await x.present(x.trainingId, [x.anna, x.cia, young]);
    expect((await films(x.anna, x.trainingId)).canFilm).toBe(true);
    // Not there, and may film: nothing to see but one's own.
    expect((await films(x.bo, x.trainingId)).items).toEqual([]);
  });

  it("sends a film in parts, goes on after a break, and hands it to the worker", async () => {
    const path = `/activities/${w.trainingId}/films`;
    const size = FILM_LIMITS.partBytes + 500;
    const input = { ...FILM, id: uuidv7(), size };
    const first = await ok<CreateFilmResult>(w.anna.id, "POST", path, input);
    expect(first.upload?.parts.map((p) => p.size)).toEqual([FILM_LIMITS.partBytes, 500]);
    const put = async (part: { url: string; size: number }) => {
      const res = await fetch(part.url, { method: "PUT", body: new Uint8Array(part.size) });
      expect(res.status).toBe(200);
    };
    await put(first.upload!.parts[0]!);
    const early = await api(w.anna.id, "POST", `/films/${input.id}/complete`);
    expect(detailOf(early)).toBe("film_upload_incomplete");
    // The phone asks again: only what is missing is left.
    const again = await ok<CreateFilmResult>(w.anna.id, "POST", path, input);
    expect(again.upload?.parts.map((p) => p.number)).toEqual([2]);
    // Nobody goes on with another's film.
    expect((await api(w.cia.id, "POST", path, input)).statusCode).toBe(404);
    expect((await api(w.cia.id, "POST", `/films/${input.id}/complete`)).statusCode).toBeGreaterThan(
      399,
    );
    await put(again.upload!.parts[0]!);
    await ok(w.anna.id, "POST", `/films/${input.id}/complete`);
    await ok(w.anna.id, "POST", `/films/${input.id}/complete`);
    const { rows } = await admin<{ n: number }>(
      "SELECT count(*)::int AS n FROM outbox.events WHERE type = 'film.uploaded' AND payload->>'filmId' = $1",
      [input.id],
    );
    expect(rows[0]!.n).toBe(1);
    // Only whoever sent it, and the leaders, know of it until it is ready.
    expect((await films(w.anna, w.trainingId)).items[0]).toMatchObject({
      ...{ id: input.id, state: "processing", canWatch: false, stillUrl: null },
    });
    expect((await films(w.cia, w.trainingId)).items).toEqual([]);
    expect(await auditActionsOf(h.t, input.id)).toEqual(["film.sent"]);
    // The addresses of a part take that part alone.
    const wrong = await fetch(first.upload!.parts[1]!.url, {
      method: "PUT",
      body: new Uint8Array(400),
    });
    expect(wrong.status).toBeGreaterThan(399);
  });

  it("does not film one or two alone", async () => {
    const x = await world();
    await x.present(x.trainingId, [x.anna, x.bo]);
    expect((await films(x.coach, x.trainingId)).check?.missing).toEqual(["few"]);
    expect((await films(x.anna, x.trainingId)).canFilm).toBe(false);
    const send = () =>
      api(x.coach.id, "POST", `/activities/${x.trainingId}/films`, { ...FILM, id: uuidv7() });
    expect(detailOf(await send())).toBe("film_not_allowed");
    await x.present(x.trainingId, [x.cia]);
    expect((await send()).statusCode).toBe(201);
  });

  it("holds at most twenty films, and no more hours than the plan", async () => {
    const x = await world();
    for (let i = 0; i < FILM_LIMITS.perActivity; i++) {
      await film(x.trainingId, x.club.id, x.anna, { seconds: 600 });
    }
    const path = `/activities/${x.trainingId}/films`;
    const res = await api(x.anna.id, "POST", path, { ...FILM, id: uuidv7() });
    expect(detailOf(res)).toBe("film_limit");
    const settings = await ok<ClubFilmSettings>(
      x.club.manager.id,
      "GET",
      `/clubs/${x.club.id}/film-settings`,
    );
    expect(settings.hours.used).toBe(3.3);
    expect(
      (await api(x.anna.id, "POST", path, { ...FILM, id: uuidv7(), seconds: 601 })).statusCode,
    ).toBe(400);
  });
});

describe("who sees a film", () => {
  it("those who took part and the leaders, as it is now; nobody else", async () => {
    const x = await world();
    await x.present(x.trainingId, [x.anna, x.bo, x.child, x.guest]);
    const filmId = await film(x.trainingId, x.club.id, x.anna);
    const watch = async (person: { id: string }) =>
      (await api(person.id, "GET", `/films/${filmId}/watch`)).statusCode;
    const address = await ok<FilmWatch>(x.bo.id, "GET", `/films/${filmId}/watch`);
    expect(address.url).toContain(`X-Amz-Expires=300`);
    expect(address.codec).toBe("h264");
    expect(await watch(x.coach)).toBe(200);
    // In the group but not there; a guardian; a guest; another team's leader;
    // the club's manager; another club's; who handles safeguarding.
    for (const person of [x.cia, x.parent, x.guest, x.otherCoach, x.club.manager, x.officer]) {
      expect(await watch(person), person.id).toBeGreaterThan(399);
    }
    expect(await watch(elsewhere.manager)).toBe(404);
    expect(
      (await api(elsewhere.manager.id, "GET", `/activities/${x.trainingId}/films`)).statusCode,
    ).toBe(404);
    // Whoever leaves the group sees it no more.
    await admin("UPDATE group_memberships SET valid_to = now() WHERE person_id = $1", [x.bo.id]);
    expect(await watch(x.bo)).toBeGreaterThan(399);
    // A film's address opens that film alone.
    expect((await api(x.anna.id, "GET", `/films/${uuidv7()}/watch`)).statusCode).toBe(404);
  });

  it("a new no hides it until a leader has looked", async () => {
    const x = await world();
    await x.present(x.trainingId, [x.anna, x.bo]);
    const filmId = await film(x.trainingId, x.club.id, x.anna);
    await objects(x.bo, x.club.id, true);
    expect((await api(x.bo.id, "GET", `/films/${filmId}/watch`)).statusCode).toBe(404);
    expect((await films(x.bo, x.trainingId)).items).toEqual([]);
    expect((await films(x.anna, x.trainingId)).items[0]).toMatchObject({
      ...{ state: "hidden", canWatch: false, look: null },
    });
    const [seen] = (await films(x.coach, x.trainingId)).items;
    expect(seen).toMatchObject({ state: "hidden", canWatch: true });
    expect(seen?.look).toMatchObject({ underAge: 0, opponent: false, removalAsked: false });
    expect(seen?.look?.refusing).toHaveLength(1);
    await ok(x.coach.id, "GET", `/films/${filmId}/watch`);
    const body = { notInPicture: true, seen: seen!.look!.seen };
    expect((await api(x.anna.id, "POST", `/films/${filmId}/keep`, body)).statusCode).toBe(403);
    await ok(x.coach.id, "POST", `/films/${filmId}/keep`, body);
    await ok(x.bo.id, "GET", `/films/${filmId}/watch`);
    // The club's log has the leader's decision, and not who said no.
    expect(await auditActionsOf(h.t, filmId)).toEqual(["film.cleared"]);
    const { rows } = await admin<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit.events
       WHERE club_id = $1 AND action LIKE 'film_objection.%'`,
      [x.club.id],
    );
    expect(rows[0]!.n).toBe(0);
  });

  it("clears only those the leader was shown, and says how many are too young", async () => {
    const x = await world();
    const young = await x.join("member", { birthDate: born(10) });
    await x.joined(x.group);
    const [one, two] = [
      await film(x.trainingId, x.club.id, x.anna),
      await film(x.trainingId, x.club.id, x.anna),
    ];
    const look = async (id = one) =>
      (await films(x.coach, x.trainingId)).items.find((f) => f.id === id)!.look!;
    const first = await look();
    expect(first).toMatchObject({ refusing: [], underAge: 1 });
    // Somebody says no while the leader looks: they were not shown that.
    await objects(x.bo, x.club.id, true);
    const keep = (seen: string) =>
      api(x.coach.id, "POST", `/films/${one}/keep`, { notInPicture: true, seen });
    expect(detailOf(await keep(first.seen))).toBe("film_look_again");
    expect((await films(x.anna, x.trainingId)).items[0]?.state).toBe("hidden");
    const second = await look();
    expect(second).toMatchObject({ refusing: [{}], underAge: 1 });
    // The mark says nothing by itself: another for each film, and no ID in it.
    expect((await look(two)).seen).not.toBe(second.seen);
    for (const id of [x.bo.id, young.id, one]) expect(second.seen).not.toContain(id);
    // Whoever said no or has a protected identity: the same mark.
    await admin("DELETE FROM film_objections WHERE person_id = $1", [x.bo.id]);
    await admin("UPDATE people SET protected_identity = true WHERE id = $1", [x.bo.id]);
    expect((await look()).seen).toBe(second.seen);
    expect((await keep(second.seen)).statusCode).toBe(204);
    await ok(x.cia.id, "GET", `/films/${one}/watch`);
  });

  it("a request to take the match's films away hides those that come after it too", async () => {
    const x = await world();
    const { matchId, key } = await agreedMatch(x);
    // Being looked at by the worker when they ask, and sent afterwards.
    const early = await film(matchId, x.club.id, x.anna);
    await admin("UPDATE films SET state = 'processing' WHERE id = $1", [early]);
    await ok(null, "POST", "/public/film-removals", { key, contact: "kim@example.org" });
    await admin("UPDATE films SET state = 'ready' WHERE id = $1", [early]);
    const late = await film(matchId, x.club.id, x.anna);
    for (const id of [early, late]) {
      expect((await api(x.cia.id, "GET", `/films/${id}/watch`)).statusCode).toBe(404);
    }
    const seen = (await films(x.coach, matchId)).items;
    expect(seen.map((f) => [f.state, f.look?.removalAsked])).toEqual([
      ["hidden", true],
      ["hidden", true],
    ]);
    const requests = `/clubs/${x.club.id}/film-requests`;
    const { items } = await ok<FilmRequestList>(x.club.manager.id, "GET", requests);
    expect(items[0]).toMatchObject({ activityId: matchId, about: null });
    await ok(x.club.manager.id, "POST", `${requests}/${items[0]!.id}/close`, { outcome: "kept" });
    for (const id of [early, late]) await ok(x.cia.id, "GET", `/films/${id}/watch`);
  });

  it("nobody any more after its last day, before its files are deleted too", async () => {
    const x = await world();
    const filmId = await film(x.trainingId, x.club.id, x.anna);
    await ok(x.cia.id, "POST", `/films/${filmId}/report`, { about: "Fel sak filmad" });
    await admin("UPDATE films SET keep_until = $2 WHERE id = $1", [filmId, today]);
    await ok(x.cia.id, "GET", `/films/${filmId}/watch`);
    await admin("UPDATE films SET keep_until = $2 WHERE id = $1", [filmId, addDays(today, -1)]);
    for (const person of [x.cia, x.anna, x.coach, x.officer]) {
      expect((await api(person.id, "GET", `/films/${filmId}/watch`)).statusCode).toBe(404);
    }
    expect((await films(x.coach, x.trainingId)).items).toEqual([]);
    const longer = await api(x.coach.id, "PUT", `/films/${filmId}/keep-until`, {
      keepUntil: addDays(today, 5),
    });
    expect(longer.statusCode).toBe(404);
  });

  it("a reported film can be opened by who handles safeguarding, and that is recorded", async () => {
    const x = await world();
    const filmId = await film(x.trainingId, x.club.id, x.anna);
    await ok(x.cia.id, "POST", `/films/${filmId}/report`, { about: "Fel sak filmad" });
    await ok(x.officer.id, "GET", `/films/${filmId}/watch`);
    expect(await auditActionsOf(h.t, filmId)).toContain("film.viewed_by_officer");
    const path = `/clubs/${x.club.id}/film-requests`;
    const { items } = await ok<FilmRequestList>(x.officer.id, "GET", path);
    expect(items[0]).toMatchObject({ kind: "report", about: "Fel sak filmad", filmId });
    // The club's managers do not see reports.
    expect((await ok<FilmRequestList>(x.club.manager.id, "GET", path)).items).toEqual([]);
    await ok(x.officer.id, "POST", `${path}/${items[0]!.id}/close`, { outcome: "taken_down" });
    expect((await api(x.coach.id, "GET", `/films/${filmId}/watch`)).statusCode).toBe(404);
    const [closed] = (await ok<FilmRequestList>(x.officer.id, "GET", path)).items;
    expect(closed).toMatchObject({ outcome: "taken_down", about: null });
  });
});

describe("taking down and keeping", () => {
  it("is gone at once, by whoever made it, a leader or the club", async () => {
    const x = await world();
    for (const by of [x.anna, x.coach, x.club.manager]) {
      const filmId = await film(x.trainingId, x.club.id, x.anna);
      expect((await api(x.cia.id, "POST", `/films/${filmId}/take-down`)).statusCode).toBe(403);
      await ok(by.id, "POST", `/films/${filmId}/take-down`);
      expect((await api(x.cia.id, "GET", `/films/${filmId}/watch`)).statusCode).toBe(404);
      expect((await films(x.coach, x.trainingId)).items).toEqual([]);
      expect(await auditActionsOf(h.t, filmId)).toEqual(["film.taken_down"]);
    }
  });

  it("is kept longer by a leader, never beyond what the other club agreed to", async () => {
    const x = await world();
    const filmId = await film(x.trainingId, x.club.id, x.anna);
    const until = (days: number, id = filmId) =>
      api(x.coach.id, "PUT", `/films/${id}/keep-until`, { keepUntil: addDays(today, days) });
    expect((await until(200)).statusCode).toBe(204);
    expect(detailOf(await until(FILM_LIMITS.keepLongerDays + 2))).toBe("film_keep_date");
    // The club keeps films for fewer days from now on: not this one.
    await ok(x.club.manager.id, "PUT", `/clubs/${x.club.id}/film-settings`, { keepDays: 10 });
    expect((await films(x.coach, x.trainingId)).items[0]?.keepUntil).toBe(addDays(today, 200));
    // A year from when it was sent, not from each time it is asked for.
    await admin("UPDATE films SET created_at = now() - interval '100 days' WHERE id = $1", [
      filmId,
    ]);
    expect(detailOf(await until(FILM_LIMITS.keepLongerDays - 50))).toBe("film_keep_date");
    expect((await until(FILM_LIMITS.keepLongerDays - 101)).statusCode).toBe(204);
    const { matchId } = await agreedMatch(x);
    const matchFilm = await film(matchId, x.club.id, x.anna);
    expect(detailOf(await until(11, matchFilm))).toBe("film_keep_agreed");
    expect((await until(9, matchFilm)).statusCode).toBe(204);
  });
});

describe("the other club", () => {
  it("answers by a link, without an account", async () => {
    const x = await world();
    const matchId = await x.activity("match");
    expect((await films(x.coach, matchId)).check?.missing).toEqual(["opponent"]);
    expect((await films(x.anna, matchId)).canFilm).toBe(false);
    expect(
      (await api(x.anna.id, "PUT", `/activities/${matchId}/film-agreement`, { team: null }))
        .statusCode,
    ).toBe(403);
    const asked = await ok<FilmAgreement>(
      x.coach.id,
      "PUT",
      `/activities/${matchId}/film-agreement`,
      { team: null },
    );
    const key = asked.link!.split("/").at(-1)!;
    const path = `/public/film-agreements/${key}`;
    expect(await ok<PublicFilmAgreement>(null, "GET", path)).toMatchObject({
      ...{ club: x.club.name, opponent: "Gästerna IF", keepDays: 90, answer: null, open: true },
    });
    expect((await api(null, "GET", `/public/film-agreements/${"x".repeat(43)}`)).statusCode).toBe(
      404,
    );
    await ok(null, "POST", path, { answer: "yes", name: "Kim Ek", role: "Tränare" });
    const agreed = await films(x.coach, matchId);
    expect(agreed.agreement).toMatchObject({
      state: "yes",
      answeredBy: { name: "Kim Ek", role: "Tränare" },
      link: null,
    });
    expect((await films(x.anna, matchId)).canFilm).toBe(true);
    // They want it away: the match's films wait for somebody to look.
    const filmId = await film(matchId, x.club.id, x.anna);
    const receipt = await ok<{ reference: string }>(null, "POST", "/public/film-removals", {
      ...{ club: x.club.slug, key, about: "Vår målvakt vill inte", contact: "kim@example.org" },
    });
    expect(receipt.reference).toHaveLength(8);
    expect((await api(x.anna.id, "GET", `/films/${filmId}/watch`)).statusCode).toBe(404);
    const requests = `/clubs/${x.club.id}/film-requests`;
    const { items } = await ok<FilmRequestList>(x.club.manager.id, "GET", requests);
    expect(items[0]).toMatchObject({
      kind: "removal",
      contact: "kim@example.org",
      activityId: matchId,
    });
    await ok(x.club.manager.id, "POST", `${requests}/${items[0]!.id}/close`, { outcome: "kept" });
    await ok(x.anna.id, "GET", `/films/${filmId}/watch`);
    // Taken back until the match has ended.
    await ok(null, "POST", path, { answer: "no", name: "Kim Ek", role: "Tränare" });
    expect((await api(x.anna.id, "GET", `/films/${filmId}/watch`)).statusCode).toBe(404);
    // An address that is no club's says nothing.
    expect((await api(null, "GET", "/public/clubs/no-such-club/filming")).statusCode).toBe(404);
    expect(await ok(null, "GET", `/public/clubs/${x.club.slug}/filming`)).toMatchObject({
      ...{ club: x.club.name, keepDays: 90 },
    });
  });

  it("is asked again when the opponent or the day is another", async () => {
    const x = await world();
    const { matchId, key } = await agreedMatch(x);
    const row = async () =>
      (
        await admin<{ answer: string | null; name: string | null; role: string | null }>(
          `SELECT answer, answered_name_sealed AS name, answered_role_sealed AS role
           FROM film_agreements WHERE activity_id = $1`,
          [matchId],
        )
      ).rows[0];
    // What they wrote is sealed where it is kept.
    const given = await row();
    expect(given?.answer).toBe("yes");
    expect(`${given?.name} ${given?.role}`).not.toMatch(/Kim|Tränare/);
    expect((await films(x.coach, matchId)).agreement?.answeredBy).toEqual({
      ...{ name: "Kim Ek", role: "Tränare" },
    });
    const change = (body: object) => ok(x.coach.id, "PATCH", `/activities/${matchId}`, body);
    // The same day and the same team, written in another way: the yes holds.
    await change({ opponent: "Gästerna if " });
    await admin("UPDATE activities SET starts_at = starts_at + interval '1 minute' WHERE id = $1", [
      matchId,
    ]);
    expect((await row())?.answer).toBe("yes");
    const move = (days: number) =>
      change({
        startsAt: new Date(x.start + days * 24 * 60 * MIN).toISOString(),
        endsAt: new Date(x.start + (days * 24 * 60 + 90) * MIN).toISOString(),
      });
    await move(2);
    expect(await row()).toEqual({ answer: null, name: null, role: null });
    expect((await films(x.coach, matchId)).agreement?.state).toBe("asked");
    // The link is the same question, about the new day.
    const path = `/public/film-agreements/${key}`;
    await ok(null, "POST", path, { answer: "yes", name: "Kim Ek", role: "Tränare" });
    expect((await row())?.answer).toBe("yes");
    await change({ opponent: "Några andra IF" });
    expect(await row()).toBeUndefined();
    expect((await api(null, "GET", path)).statusCode).toBe(404);
    expect((await films(x.coach, matchId)).check?.missing).toEqual(["opponent"]);
  });

  it("counts its youngest too, and a refusal of theirs looks like no answer", async () => {
    const x = await world();
    const matchId = await x.activity("match");
    const theirs = await h.s.groups.createGroup(elsewhere.ctx, { name: "Damer C", kind: "team" });
    const player = await buildPerson(h.s, { birthDate: born(12) });
    await h.s.memberships.addMember(elsewhere.ctx, player.id);
    await h.s.memberships.addToGroup(elsewhere.ctx, theirs.id, player.id);
    await ok(x.coach.id, "PUT", `/activities/${matchId}/film-agreement`, {
      team: { clubId: elsewhere.id, groupId: theirs.id },
    });
    const asked = await films(x.coach, matchId);
    expect(asked.check?.missing).toEqual(["opponent"]);
    await admin(
      "UPDATE film_agreements SET answer = 'yes', answered_at = now() WHERE activity_id = $1",
      [matchId],
    );
    const filmId = await film(matchId, x.club.id, x.anna);
    const agreed = await films(x.coach, matchId);
    expect(agreed.agreement?.state).toBe("yes");
    expect(agreed.check?.missing).toEqual(["age"]);
    expect(agreed.items[0]?.look).toMatchObject({ reason: true, underAge: 0, opponent: false });
    expect((await api(x.cia.id, "GET", `/films/${filmId}/watch`)).statusCode).toBe(404);
    // Refusing as well: the very answer the leader had before anybody answered.
    await admin("INSERT INTO film_objections (club_id, person_id) VALUES ($1, $2)", [
      elsewhere.id,
      player.id,
    ]);
    const refusing = await films(x.coach, matchId);
    expect({ ...refusing, items: [] }).toEqual({ ...asked, items: [] });
    expect(refusing.items[0]?.look).toMatchObject({ reason: false, opponent: true });
    await admin("DELETE FROM film_objections WHERE person_id = $1", [player.id]);
    await ok(x.coach.id, "PUT", `/groups/${x.group}/film-settings`, {
      underAgeReason: "Spelarna och föräldrarna vill se spelövningarna.",
    });
    expect((await films(x.coach, matchId)).check?.missing).toEqual([]);
    await ok(x.cia.id, "GET", `/films/${filmId}/watch`);
  });

  it("can ask for a film to be taken away when others have filled the club's list", async () => {
    const x = await world();
    const { matchId, key } = await agreedMatch(x);
    const filmId = await film(x.trainingId, x.club.id, x.anna);
    await admin(
      `INSERT INTO film_removal_requests (club_id, kind, about_sealed)
       SELECT $1, 'removal', 'x' FROM generate_series(1, $2::int)`,
      [x.club.id, FILM_LIMITS.requestsWaiting],
    );
    const send = (body: object) =>
      api(null, "POST", "/public/film-removals", { contact: "kim@example.org", ...body });
    expect(detailOf(await send({ club: x.club.slug, about: "En film" }))).toBe(
      "film_requests_full",
    );
    // Without a match there has to be a club, and which film.
    expect((await send({ club: x.club.slug })).statusCode).toBe(400);
    // The match is long over: the link still leads there.
    await admin(
      `UPDATE activities SET starts_at = starts_at - interval '1 hour',
         ends_at = now() - interval '5 minutes' WHERE id = $1`,
      [matchId],
    );
    const page = await ok<PublicFilmAgreement>(null, "GET", `/public/film-agreements/${key}`);
    expect(page.open).toBe(false);
    expect((await send({ key })).statusCode).toBe(201);
    await ok(x.cia.id, "POST", `/films/${filmId}/report`, { about: "Fel sak filmad" });
  });

  it("answers in the service, for itself and its players", async () => {
    const x = await world();
    const matchId = await x.activity("match");
    const theirs = await h.s.groups.createGroup(elsewhere.ctx, { name: "Damer B", kind: "team" });
    const theirCoach = await buildPerson(h.s, { birthDate: born(40) });
    const theirPlayer = await buildPerson(h.s, { birthDate: born(22) });
    for (const [p, fn] of [
      [theirCoach, "head_coach"],
      [theirPlayer, "member"],
    ] as const) {
      await h.s.memberships.addMember(elsewhere.ctx, p.id);
      await h.s.memberships.addToGroup(elsewhere.ctx, theirs.id, p.id, fn);
    }
    const found = await ok<{ items: { groupId: string }[] }>(
      x.coach.id,
      "GET",
      `/activities/${matchId}/film-opponents?q=${encodeURIComponent(elsewhere.name)}`,
    );
    expect(found.items.map((i) => i.groupId)).toContain(theirs.id);
    await ok(x.coach.id, "PUT", `/activities/${matchId}/film-agreement`, {
      team: { clubId: elsewhere.id, groupId: theirs.id },
    });
    const path = `/groups/${theirs.id}/film-agreements`;
    const { items } = await ok<FilmQuestionList>(theirCoach.id, "GET", path);
    expect(items[0]).toMatchObject({ club: x.club.name, team: "Dam senior", answer: null });
    expect(
      (await api(theirPlayer.id, "PUT", `${path}/${items[0]!.id}`, { answer: "yes" })).statusCode,
    ).toBe(403);
    await ok(theirCoach.id, "PUT", `${path}/${items[0]!.id}`, { answer: "yes" });
    expect((await films(x.coach, matchId)).agreement?.state).toBe("yes");
    // One of theirs says no: the asking club sees that there is no yes, and no more.
    await admin("INSERT INTO film_objections (club_id, person_id) VALUES ($1, $2)", [
      elsewhere.id,
      theirPlayer.id,
    ]);
    const after = await films(x.coach, matchId);
    expect(after.agreement).toMatchObject({ state: "asked", answeredBy: null, answeredAt: null });
    expect(after.check).toMatchObject({ missing: ["opponent"], refusing: [] });
    // Another club's question cannot be answered, or seen.
    expect(
      (
        await api(x.coach.id, "PUT", `/groups/${x.group}/film-agreements/${items[0]!.id}`, {
          answer: "yes",
        })
      ).statusCode,
    ).toBe(404);
  });
});

describe('"ska inte filmas"', () => {
  it("is said by the person, or a guardian of a child, and by nobody else", async () => {
    const x = await world();
    const path = `/me/film-objections/${x.child.id}`;
    const own = await ok<FilmObjectionList>(x.anna.id, "GET", `/me/film-objections/${x.anna.id}`);
    expect(own.items).toEqual([
      { clubId: x.club.id, clubName: x.club.name, objected: false, canChange: true },
    ]);
    for (const person of [x.coach, x.club.manager, x.anna]) {
      expect((await api(person.id, "GET", path)).statusCode).toBe(404);
      expect(
        (await api(person.id, "PUT", path, { clubId: x.club.id, objected: true })).statusCode,
      ).toBe(404);
    }
    // At 15 a guardian may say no for the child, and only the child may take it back.
    const said = await objects(x.child, x.club.id, true, x.parent);
    expect(said.items[0]).toMatchObject({ objected: true, canChange: false });
    const back = await api(x.parent.id, "PUT", path, { clubId: x.club.id, objected: false });
    expect(detailOf(back)).toBe("not_allowed");
    expect((await films(x.coach, x.trainingId)).check?.missing).toEqual(["people"]);
  });

  it("of somebody whose age is not known is said by either, and taken back by the guardian", async () => {
    const x = await world();
    await admin("UPDATE people SET birth_date = NULL WHERE id = ANY ($1)", [[x.child.id, x.bo.id]]);
    const take = (by: { id: string }, whose: { id: string }) =>
      api(by.id, "PUT", `/me/film-objections/${whose.id}`, { clubId: x.club.id, objected: false });
    for (const by of [x.child, x.parent]) {
      const said = await objects(x.child, x.club.id, true, by);
      expect(said.items[0]).toMatchObject({ objected: true, canChange: by === x.parent });
      expect(detailOf(await take(x.child, x.child))).toBe("not_allowed");
      expect((await take(x.parent, x.child)).statusCode).toBe(200);
    }
    // Nobody is their guardian: they answer for themselves.
    await objects(x.bo, x.club.id, true);
    expect((await take(x.bo, x.bo)).statusCode).toBe(200);
  });
});

describe("a no that is deleted with the person's data", () => {
  it("takes the films they are in with it, and no other", async () => {
    for (const refuse of [
      "INSERT INTO film_objections (club_id, person_id) VALUES ($2, $1)",
      "UPDATE people SET protected_identity = true WHERE id = $1 AND $2::uuid IS NOT NULL",
    ]) {
      const x = await world();
      const second = await x.activity();
      await x.present(x.trainingId, [x.anna, x.bo, x.cia]);
      await x.present(second, [x.anna, x.cia]);
      const [hidden, cleared, other] = [
        await film(x.trainingId, x.club.id, x.anna),
        await film(x.trainingId, x.club.id, x.anna),
        await film(second, x.club.id, x.anna),
      ];
      // Theirs, of the match where he played against them.
      const against = await h.s.groups.createGroup(elsewhere.ctx, {
        name: "Damer D",
        kind: "team",
      });
      const match = (
        await h.s.activities.createActivity(elsewhere.ctx, against.id, {
          ...{ kind: "match", title: "Match", opponent: x.club.name },
          startsAt: new Date(x.start).toISOString(),
          endsAt: new Date(x.start + 90 * MIN).toISOString(),
        })
      ).activity.id;
      await admin(
        `INSERT INTO film_agreements (club_id, activity_id, other_club_id, other_group_id, keep_days,
           answer, answered_at) VALUES ($1, $2, $3, $4, 90, 'yes', now())`,
        [elsewhere.id, match, x.club.id, x.group],
      );
      const theirs = await film(match, elsewhere.id, elsewhere.manager);
      await admin(refuse, [x.bo.id, x.club.id]);
      await admin("INSERT INTO film_clearances (club_id, film_id, person_id) VALUES ($1, $2, $3)", [
        x.club.id,
        cleared,
        x.bo.id,
      ]);
      await h.t.query("retention", "SELECT privacy.erase_person($1, 'test')", [x.bo.id]);
      const left = async (ids: string[]) =>
        (await admin<{ id: string }>("SELECT id FROM films WHERE id = ANY ($1)", [ids])).rows.map(
          (r) => r.id,
        );
      expect(await left([hidden, theirs])).toEqual([]);
      expect((await left([cleared, other])).sort()).toEqual([cleared, other].sort());
      expect((await api(x.cia.id, "GET", `/films/${hidden}/watch`)).statusCode).toBe(404);
      await ok(x.cia.id, "GET", `/films/${other}/watch`);
    }
  });

  it("also when a former member's data goes", async () => {
    const x = await world();
    await x.present(x.trainingId, [x.anna, x.bo, x.cia]);
    const filmId = await film(x.trainingId, x.club.id, x.anna);
    await objects(x.bo, x.club.id, true);
    for (const table of ["group_memberships", "club_memberships"]) {
      await admin(
        `UPDATE ${table} SET valid_to = now()${table === "club_memberships" ? ", status = 'left'" : ""}
         WHERE club_id = $1 AND person_id = $2`,
        [x.club.id, x.bo.id],
      );
    }
    expect((await films(x.anna, x.trainingId)).items[0]?.state).toBe("hidden");
    const { rows } = await h.t.query<{ purged: boolean }>(
      "retention",
      "SELECT privacy.purge_former_member($1, $2, true) AS purged",
      [x.club.id, x.bo.id],
    );
    expect(rows[0]?.purged).toBe(true);
    expect((await films(x.anna, x.trainingId)).items).toEqual([]);
    expect((await api(x.cia.id, "GET", `/films/${filmId}/watch`)).statusCode).toBe(404);
  });
});

describe("the age in the database", () => {
  it("is that of every country pack", async () => {
    for (const country of SUPPORTED_COUNTRIES) {
      const { rows } = await admin<{ age: number }>("SELECT app.film_learning_age($1) AS age", [
        country,
      ]);
      expect(rows[0]!.age, country).toBe(getCountryPack(country).film.learningAge);
    }
  });
});
