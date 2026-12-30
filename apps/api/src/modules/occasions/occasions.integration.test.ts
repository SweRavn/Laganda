// SPDX-License-Identifier: AGPL-3.0-only
// Groups for one occasion (P3.39 part C, ADR 0101 decisions 10-14) through the
// HTTP API: a group is in it by a yes from somebody who leads it; its people
// have what is planned, once, and lose it when it leaves; the leaders see
// names, answers and attendance while it lasts and nothing else of the groups,
// at any address; the last day; and what stays when it is archived.

import { archiveOccasion, sql } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { EndpointRegistry } from "../../platform/http/endpoint-registry.ts";
import { subscribeToFeatures } from "../../testing/billing.ts";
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
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

type Method = "GET" | "PUT" | "POST" | "PATCH" | "DELETE";

async function api(personId: string, method: Method, url: string, body?: unknown) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(personId, { mfa: false })}` },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
type Answer = Awaited<ReturnType<typeof api>>;
const problem = (res: Answer) => [res.statusCode, res.json<{ detail?: string }>().detail];
const people = (items: { person: { id: string } }[]) => items.map((i) => i.person.id).sort();

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
const day = (offset: number) => at(offset * DAY).slice(0, 10);

interface Occasion {
  groupId: string;
  lastDay: string;
  ended: boolean;
  archived: boolean;
  withoutLeader: boolean;
  canManage: boolean;
  groups: { group: { id: string }; status: string; canLeave: boolean }[];
}
interface Teams {
  club: BuiltClub;
  red: string;
  redCoach: BuiltPerson;
  redPlayer: BuiltPerson;
  blue: string;
  blueCoach: BuiltPerson;
  bluePlayer: BuiltPerson;
}
type Role = "member" | "head_coach" | "assistant_coach";

async function join(club: BuiltClub, groupId: string, role: Role = "member", extra: object = {}) {
  const person = await buildPerson(s, { birthDate: "2000-02-01", ...extra });
  await s.memberships.addMember(club.ctx, person.id);
  await s.memberships.addToGroup(club.ctx, groupId, person.id, role);
  return person;
}
const team = async (club: BuiltClub, name: string) =>
  (await s.groups.createGroup(club.ctx, { name, kind: "team" })).id;

async function setup(): Promise<Teams> {
  const club = await buildClub(s);
  await subscribeToFeatures(t, [club.id], ["chat"]);
  const red = await team(club, "Röd");
  const blue = await team(club, "Blå");
  return {
    club,
    red,
    blue,
    redCoach: await join(club, red, "head_coach"),
    redPlayer: await join(club, red),
    blueCoach: await join(club, blue, "head_coach"),
    bluePlayer: await join(club, blue),
  };
}

async function make(x: Teams, groupIds: string[] = [x.red, x.blue], lastDay = day(20)) {
  const res = await api(x.redCoach.id, "POST", `/clubs/${x.club.id}/occasions`, {
    name: "Cupen",
    lastDay,
    groupIds,
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<Occasion>();
}
const answer = (x: Teams, id: string, say = "yes", who = x.blueCoach, group = x.blue) =>
  api(who.id, "PUT", `/groups/${group}/occasions/${id}`, { answer: say });
/** Made by the red coach, and the blue coach has said yes. */
async function both(x: Teams, lastDay?: string): Promise<string> {
  const { groupId } = await make(x, undefined, lastDay);
  const res = await answer(x, groupId);
  expect(res.statusCode, res.body).toBe(200);
  return groupId;
}
const status = (o: Occasion) => Object.fromEntries(o.groups.map((g) => [g.group.id, g.status]));
const read = async (who: { id: string }, id: string) =>
  (await api(who.id, "GET", `/groups/${id}/occasion`)).json<Occasion>();

async function plan(x: Teams, id: string, extra: object = {}, startsIn = 5 * DAY) {
  const res = await api(x.redCoach.id, "POST", `/groups/${id}/activities`, {
    kind: "training",
    title: "Tillsammans",
    startsAt: at(startsIn),
    endsAt: at(startsIn + HOUR),
    responseMode: "requested",
    ...extra,
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<{ id: string }>().id;
}
const schedule = async (who: { id: string }) =>
  (await api(who.id, "GET", `/me/schedule?from=${at(-2 * DAY)}&to=${at(30 * DAY)}`))
    .json<{ items: { activityId: string }[] }>()
    .items.map((i) => i.activityId)
    .sort();
const calendar = async (who: { id: string }, groupId: string) =>
  (
    await api(
      who.id,
      "GET",
      `/groups/${groupId}/activities?from=${at(-2 * DAY)}&to=${at(30 * DAY)}`,
    )
  )
    .json<{ items: { id: string }[] }>()
    .items.map((i) => i.id)
    .sort();
const leave = (x: Teams, id: string, who = x.blueCoach) =>
  api(who.id, "DELETE", `/groups/${x.blue}/occasions/${id}`);
const archive = async (x: Teams, id: string) =>
  expect(
    await t.db.withSystem("test:occasions", { clubId: x.club.id }, (tx) =>
      archiveOccasion(tx, { clubId: x.club.id, groupId: id }),
    ),
  ).not.toBeNull();
/** The group's channel, as the worker brings it up to date. */
const syncChat = (x: Teams, id: string) =>
  t.db.withSystem("test:occasions", { clubId: x.club.id }, async (tx) => {
    const { rows } = await tx.execute<{ id: string }>(
      sql`SELECT app.chat_sync_group(${id}::uuid) AS id`,
    );
    expect(rows[0]!.id).not.toBeNull();
    return rows[0]!.id;
  });
const audited = async (x: Teams) =>
  (
    await t.query<{ action: string }>(
      "admin",
      `SELECT action FROM audit.events WHERE club_id = $1 AND action LIKE 'group.occasion.%' ORDER BY created_at, id`,
      [x.club.id],
    )
  ).rows.map((r) => r.action);

describe("who is in it", () => {
  it("the maker's own team at once, another when its leader says yes", async () => {
    const x = await setup();
    const made = await make(x);
    const id = made.groupId;
    expect(made).toMatchObject({ canManage: true, ended: false, archived: false });
    expect(status(made)).toEqual({ [x.red]: "in", [x.blue]: "asked" });
    const training = await plan(x, id);
    // Asked is not in: the blue team knows nothing yet, but its coach the question.
    expect(await schedule(x.redPlayer)).toEqual([training]);
    expect(await schedule(x.bluePlayer)).toEqual([]);
    for (const url of [`/activities/${training}`, `/groups/${id}/occasion`]) {
      expect([403, 404]).toContain((await api(x.bluePlayer.id, "GET", url)).statusCode);
    }
    const asked = await api(x.blueCoach.id, "GET", `/groups/${x.blue}/occasions`);
    expect(asked.json()).toMatchObject({
      items: [
        {
          occasion: { id, name: "Cupen" },
          status: "asked",
          askedBy: { id: x.redCoach.id },
          groups: ["Röd"],
        },
      ],
    });
    // Nobody else answers: not whoever asks, nor a player.
    for (const who of [x.redCoach, x.redPlayer, x.bluePlayer]) {
      expect((await answer(x, id, "yes", who)).statusCode).toBe(403);
    }
    expect((await answer(x, id)).statusCode).toBe(200);
    expect(status(await read(x.redCoach, id))).toEqual({ [x.red]: "in", [x.blue]: "in" });
    expect(await schedule(x.bluePlayer)).toEqual([training]);
    expect(await calendar(x.bluePlayer, x.blue)).toEqual([training]);
    expect(await calendar(x.bluePlayer, id)).toEqual([training]);
    expect((await audited(x)).sort()).toEqual([
      "group.occasion.asked",
      "group.occasion.joined",
      "group.occasion.joined",
    ]);
    // Their own coach manages nothing there.
    expect(await read(x.blueCoach, id)).toMatchObject({ canManage: false });
    expect(
      (await api(x.blueCoach.id, "PATCH", `/activities/${training}`, { title: "Annat" }))
        .statusCode,
    ).toBe(403);
  });

  it("a no, a question taken back, and one that nobody answered", async () => {
    const x = await setup();
    const { groupId: id } = await make(x);
    expect((await answer(x, id, "no")).statusCode).toBe(200);
    expect(problem(await answer(x, id))).toEqual([409, "occasion_group_already"]);
    // Asked again, and taken back: the coach has no question any more.
    const groups = `/groups/${id}/occasion/groups`;
    const again = await api(x.redCoach.id, "POST", groups, { groupIds: [x.blue] });
    expect(status(again.json<Occasion>())[x.blue]).toBe("asked");
    expect(problem(await api(x.redCoach.id, "POST", groups, { groupIds: [x.blue] }))).toEqual([
      409,
      "occasion_group_already",
    ]);
    expect((await api(x.redCoach.id, "DELETE", `${groups}/${x.blue}`)).statusCode).toBe(200);
    expect((await answer(x, id)).statusCode).toBe(404);
    // Thirty days without an answer: as if it was never asked.
    await api(x.redCoach.id, "POST", groups, { groupIds: [x.blue] });
    await t.query(
      "admin",
      "UPDATE group_occasion_groups SET asked_at = now() - interval '31 days' WHERE group_id = $1",
      [x.blue],
    );
    expect((await answer(x, id)).statusCode).toBe(404);
    expect(
      (await api(x.blueCoach.id, "GET", `/groups/${x.blue}/occasions`)).json<{ items: unknown[] }>()
        .items,
    ).toEqual([]);
  });

  it("two of a team's leaders at once: one answer, one line in the log", async () => {
    const x = await setup();
    const second = await join(x.club, x.blue, "head_coach");
    const { groupId: id } = await make(x);
    const [one, two] = await Promise.all([answer(x, id), answer(x, id, "yes", second)]);
    expect([one.statusCode, two.statusCode]).toEqual([200, 200]);
    expect((await audited(x)).filter((a) => a === "group.occasion.joined")).toHaveLength(2);
    // A yes and a no at once: one of them stands, the other is told.
    const y = await setup();
    const other = await join(y.club, y.blue, "head_coach");
    const { groupId: next } = await make(y);
    const both = await Promise.all([answer(y, next), answer(y, next, "no", other)]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  });

  it("refuses what cannot be in one, and a last day that is not one", async () => {
    const x = await setup();
    const { club } = x;
    const url = `/clubs/${club.id}/occasions`;
    const post = (extra: object, who = x.redCoach) =>
      api(who.id, "POST", url, { name: "Cupen", lastDay: day(20), groupIds: [], ...extra });
    const section = await s.groups.createGroup(club.ctx, { name: "Fotboll", kind: "section" });
    expect(problem(await post({ groupIds: [section.id] }))).toEqual([409, "not_for_group_kind"]);
    const { groupId: id } = await make(x);
    expect(problem(await post({ groupIds: [id] }))).toEqual([409, "not_for_group_kind"]);
    for (const lastDay of [day(-2), day(400)]) {
      expect(problem(await post({ lastDay }))[1]).toBe("occasion_last_day_invalid");
    }
    expect((await post({}, x.redPlayer)).statusCode).toBe(403);
    const other = await setup();
    expect((await post({ groupIds: [other.red] })).statusCode).toBe(404);
    expect((await post({}, other.redCoach)).statusCode).toBe(404);
    // Outside the tree, and never something else.
    for (const [method, path, body] of [
      ["POST", "/move", { parentGroupId: section.id }],
      ["PATCH", "", { level: "A" }],
    ] as const) {
      const res = await api(club.manager.id, method, `/groups/${id}${path}`, body);
      expect(problem(res), path).toEqual([409, "not_for_group_kind"]);
    }
  });
});

describe("what follows who is in it", () => {
  it("a player who joins or leaves a team; one in two of the teams is there once", async () => {
    const x = await setup();
    const id = await both(x);
    const activity = await plan(x, id);
    // A call-up that follows the groups: everybody but the red player.
    await api(x.redCoach.id, "PUT", `/activities/${activity}/invitees/${x.redPlayer.id}`, {
      calledUp: false,
    });
    const calledUp = async () =>
      (await api(x.redCoach.id, "GET", `/activities/${activity}/invitees`))
        .json<{ candidates: { person: { id: string }; invited: boolean }[] }>()
        .candidates.filter((c) => c.invited)
        .map((c) => c.person.id)
        .sort();
    expect(await calledUp()).toEqual([x.bluePlayer.id]);
    const late = await join(x.club, x.blue);
    await s.memberships.addToGroup(x.club.ctx, x.red, late.id);
    expect(await calledUp()).toEqual([x.bluePlayer.id, late.id].sort());
    expect(await schedule(late)).toEqual([activity]);
    const { counts } = (await api(x.redCoach.id, "GET", `/activities/${activity}/responses`)).json<{
      counts: { roster: number };
    }>();
    expect(counts.roster).toBe(2);

    // The blue team leaves: whoever is in the red one too stays.
    expect((await leave(x, id)).statusCode).toBe(200);
    expect(await calledUp()).toEqual([late.id]);
    expect(await schedule(x.bluePlayer)).toEqual([]);
    expect(await schedule(late)).toEqual([activity]);
    expect(await calendar(x.bluePlayer, x.blue)).toEqual([]);
    expect((await api(x.bluePlayer.id, "GET", `/activities/${activity}`)).statusCode).toBe(404);
    expect((await audited(x)).at(-1)).toBe("group.occasion.left");
  });

  it("a guardian sees and answers for their child, as for the team", async () => {
    const x = await setup();
    const id = await both(x);
    const activity = await plan(x, id);
    const parent = await buildPerson(s);
    const { child } = await s.guardianships.addChild(actor(parent.id), {
      givenName: "Liv",
      familyName: parent.familyName,
      birthDate: "2016-05-01",
    });
    await s.memberships.addMember(x.club.ctx, child.id);
    await s.memberships.addToGroup(x.club.ctx, x.blue, child.id);
    expect(await schedule(parent)).toEqual([activity]);
    const mark = () =>
      api(parent.id, "PUT", `/activities/${activity}/responses/${child.id}`, {
        status: "attending",
      });
    expect((await mark()).statusCode).toBe(200);
    await leave(x, id);
    expect((await mark()).statusCode).toBe(404);
  });

  it("a team that is archived leaves", async () => {
    const x = await setup();
    const id = await both(x);
    await plan(x, id);
    await s.memberships.archiveGroup(x.club.ctx, x.blue);
    expect(status(await read(x.redCoach, id))[x.blue]).toBe("left");
    expect(await schedule(x.bluePlayer)).toEqual([]);
  });

  it("an event with sign-up: the teams' people sign up until their team leaves", async () => {
    const x = await setup();
    const id = await both(x);
    const event = async (extra: object = {}) =>
      api(x.redCoach.id, "POST", `/clubs/${x.club.id}/events`, {
        audience: "groups",
        groupIds: [id],
        publish: true,
        title: "Middag",
        startsAt: at(6 * DAY),
        endsAt: at(6 * DAY + HOUR),
        ...extra,
      });
    const made = await event();
    expect(made.statusCode, made.body).toBe(201);
    const eventId = made.json<{ id: string }>().id;
    expect((await api(x.bluePlayer.id, "GET", `/events/${eventId}`)).statusCode).toBe(200);
    // Not after the last day.
    expect(problem(await event({ startsAt: at(25 * DAY), endsAt: at(25 * DAY + HOUR) }))).toEqual([
      409,
      "occasion_after_last_day",
    ]);
    await leave(x, id);
    expect((await api(x.bluePlayer.id, "GET", `/events/${eventId}`)).statusCode).toBe(404);
  });
});

describe("what its leaders see", () => {
  it("names, answers and attendance of all, until a team leaves", async () => {
    const x = await setup();
    const id = await both(x);
    // They have been in their teams for long.
    await t.query(
      "admin",
      "UPDATE group_memberships SET valid_from = now() - interval '1 year' WHERE club_id = $1",
      [x.club.id],
    );
    const activity = await plan(x, id, {}, -HOUR);
    const present = await api(x.redCoach.id, "PUT", `/activities/${activity}/attendance`, {
      marks: [{ personId: x.bluePlayer.id, status: "present" }],
    });
    expect(present.statusCode, present.body).toBe(200);
    const sheet = async (who: BuiltPerson) =>
      people(
        (await api(who.id, "GET", `/activities/${activity}/attendance`)).json<{
          participants: { person: { id: string } }[];
        }>().participants,
      );
    expect(await sheet(x.redCoach)).toEqual([x.redPlayer.id, x.bluePlayer.id].sort());
    expect(await sheet(x.blueCoach)).toEqual([x.bluePlayer.id]);
    await leave(x, id);
    // Past activities keep the attendance, for the blue team's own coach.
    expect(await sheet(x.redCoach)).toEqual([x.redPlayer.id]);
    expect(await sheet(x.blueCoach)).toEqual([x.bluePlayer.id]);
  });

  it("nobody with a protected identity", async () => {
    const x = await setup();
    const hidden = await join(x.club, x.blue, "member", { protectedIdentity: true });
    const id = await both(x);
    const activity = await plan(x, id);
    for (const path of ["responses", "invitees", "attendance"]) {
      const res = await api(x.redCoach.id, "GET", `/activities/${activity}/${path}`);
      expect(res.statusCode, path).toBe(200);
      expect(res.body, path).not.toContain(hidden.id);
      expect(res.body, path).not.toContain(hidden.familyName);
    }
    expect((await api(x.blueCoach.id, "GET", `/activities/${activity}/responses`)).body).toContain(
      hidden.id,
    );
  });

  /**
   * Every address with a club, group, activity, person, event, series or chat
   * in it, for the blue team's own: a leader of the occasion gets no more of
   * its people than a coach in the club who has nothing to do with it.
   */
  it("at no address anything else of a team, whether it is asked, in or has left", async () => {
    const x = await setup();
    const { club } = x;
    const third = await team(club, "Grön");
    const stranger = await join(club, third, "head_coach");
    const by = x.blueCoach.id;
    const own = async (extra: object = {}) =>
      (
        await api(by, "POST", `/groups/${x.blue}/activities`, {
          kind: "training",
          title: "Blå hemlig träning",
          startsAt: at(3 * DAY),
          endsAt: at(3 * DAY + HOUR),
          ...extra,
        })
      ).json<{ id: string }>().id;
    const activityId = await own();
    const series = (
      await api(by, "POST", `/groups/${x.blue}/activity-series`, {
        kind: "training",
        title: "Blå hemlig serie",
        slots: [{ weekday: 1, startTime: "18:00", durationMinutes: 60 }],
        startsOn: day(1),
        endsOn: day(15),
      })
    ).json<{ series: { id: string } }>().series.id;
    const event = await api(by, "POST", `/clubs/${club.id}/events`, {
      audience: "groups",
      groupIds: [x.blue],
      publish: true,
      title: "Blå hemlig middag",
      startsAt: at(6 * DAY),
      endsAt: at(6 * DAY + HOUR),
    });
    expect(event.statusCode, event.body).toBe(201);
    const chatId = await syncChat(x, x.blue);
    const values: Record<string, string> = {
      clubId: club.id,
      groupId: x.blue,
      personId: x.bluePlayer.id,
      activityId,
      seriesId: series,
      eventId: event.json<{ id: string }>().id,
      chatId,
    };
    const dates = [
      { from: at(-DAY), to: at(20 * DAY) },
      { from: day(-1), to: day(20) },
    ];
    const routes = app.app
      .get(EndpointRegistry)
      .all()
      .filter((e) => e.method === "GET")
      .flatMap((e) => {
        const names = [...e.fullPath.matchAll(/:(\w+)/g)].map((m) => m[1]!);
        if (names.length === 0 || names.some((n) => !(n in values))) return [];
        const query = (e.request?.query as { shape?: Record<string, unknown> } | undefined)?.shape;
        return [{ path: e.fullPath, names, takes: new Set(Object.keys(query ?? {})) }];
      });
    // Clubs, groups, activities, people: the walk is not empty by mistake.
    expect(routes.length).toBeGreaterThan(200);

    const marks = [x.bluePlayer.id, x.blueCoach.id, x.bluePlayer.familyName, "hemlig"];
    const walk = async (ids: Record<string, string>) => {
      const found: string[] = [];
      for (const route of routes) {
        const path = route.path
          .replace(/^\/api\/v1\//, "/")
          .replace(/:(\w+)/g, (_, name: string) => ids[name] ?? values[name]!);
        const url = (range: { from: string; to: string }) => {
          const all: Record<string, string> = { ...range, q: "ab", clubId: club.id };
          const query = Object.entries(all).filter(([k]) => route.takes.has(k));
          return query.length ? `${path}?${new URLSearchParams(query).toString()}` : path;
        };
        const get = async (who: BuiltPerson) => {
          const first = await api(who.id, "GET", url(dates[0]!));
          return first.statusCode === 400 ? api(who.id, "GET", url(dates[1]!)) : first;
        };
        const mine = await get(x.redCoach);
        const seen = marks.filter((m) => mine.body.includes(m));
        if (seen.length === 0) continue;
        const theirs = await get(stranger);
        if (seen.some((m) => !theirs.body.includes(m))) found.push(`${mine.statusCode} ${path}`);
      }
      return found;
    };

    const { groupId: id } = await make(x);
    expect(await walk({}), "asked").toEqual([]);
    await answer(x, id);
    const together = await plan(x, id);
    // While it lasts the leader reads the shared activity, and nothing of the team's own.
    expect((await api(x.redCoach.id, "GET", `/activities/${together}/responses`)).body).toContain(
      x.bluePlayer.id,
    );
    expect(await walk({ groupId: id }), "in").toEqual([]);
    expect(await walk({}), "in").toEqual([]);

    await leave(x, id);
    expect(await walk({}), "left").toEqual([]);
    expect(await walk({ groupId: id, activityId: together }), "left").toEqual([]);
    // In again, and then it is over.
    await api(x.redCoach.id, "POST", `/groups/${id}/occasion/groups`, { groupIds: [x.blue] });
    await answer(x, id);
    await archive(x, id);
    expect(await walk({}), "archived").toEqual([]);
    expect(await walk({ groupId: id, activityId: together }), "archived").toEqual([]);
  }, 600_000);
});

describe("its last day and after", () => {
  it("nothing is planned after it, and it is not moved before what is planned", async () => {
    const x = await setup();
    const id = await both(x, day(10));
    const post = (startsIn: number) =>
      api(x.redCoach.id, "POST", `/groups/${id}/activities`, {
        kind: "training",
        title: "För sent",
        startsAt: at(startsIn),
        endsAt: at(startsIn + HOUR),
      });
    expect(problem(await post(12 * DAY))).toEqual([409, "occasion_after_last_day"]);
    await plan(x, id, {}, 8 * DAY);
    const move = (lastDay: string, who = x.redCoach) =>
      api(who.id, "PATCH", `/groups/${id}/occasion`, { lastDay });
    expect(problem(await move(day(6)))[1]).toBe("occasion_last_day_invalid");
    expect((await move(day(15), x.blueCoach)).statusCode).toBe(403);
    expect((await move(day(15))).json<Occasion>().lastDay).toBe(day(15));
    expect((await post(12 * DAY)).statusCode).toBe(201);
    // The day has passed: nothing new, until it is moved.
    await t.query("admin", "UPDATE groups SET last_day = $2 WHERE id = $1", [id, day(-2)]);
    expect(problem(await post(DAY))).toEqual([409, "occasion_ended"]);
    expect((await read(x.redCoach, id)).ended).toBe(true);
    expect((await move(day(20))).json<Occasion>().ended).toBe(false);
  });

  it("archived: the chat is read and not written, the leaders are members like others", async () => {
    const x = await setup();
    const id = await both(x);
    const activity = await plan(x, id, {}, -HOUR);
    const chats = async (who: BuiltPerson) => {
      const res = await api(who.id, "GET", `/clubs/${x.club.id}/groups/${id}/chats`);
      expect(res.statusCode, res.body).toBe(200);
      return res.json<{ items: { id: string }[] }>().items;
    };
    await syncChat(x, id);
    const [chat] = await chats(x.bluePlayer);
    const messages = `/clubs/${x.club.id}/chats/${chat!.id}/messages`;
    const write = (who: BuiltPerson) => api(who.id, "POST", messages, { body: "Hej" });
    expect((await write(x.bluePlayer)).statusCode).toBe(201);
    await archive(x, id);
    // As the worker does when the group's reach has changed.
    await syncChat(x, id);
    expect((await api(x.bluePlayer.id, "GET", messages)).statusCode).toBe(200);
    expect([403, 409]).toContain((await write(x.bluePlayer)).statusCode);
    for (const [method, url, body] of [
      ["PATCH", `/groups/${id}/occasion`, { lastDay: day(30) }],
      ["POST", `/groups/${id}/occasion/groups`, { groupIds: [x.blue] }],
    ] as const) {
      const res = await api(x.redCoach.id, method, url, body);
      expect([403, 404], `${method} ${url} ${res.body}`).toContain(res.statusCode);
    }
    // Both coaches still have their own players' attendance, and no more.
    const own = await api(x.redCoach.id, "GET", `/activities/${activity}/attendance`);
    expect(own.json()).toMatchObject({ ownGroupsOnly: true });
    expect(own.body).not.toContain(x.bluePlayer.id);
    const sheet = await api(x.blueCoach.id, "GET", `/activities/${activity}/attendance`);
    expect(sheet.statusCode).toBe(200);
    // Nor is it taken up again.
    expect(
      (await api(x.club.manager.id, "POST", `/groups/${id}/restore`, {})).statusCode,
    ).toBeGreaterThanOrEqual(400);
    const { rows } = await t.query<{ n: number }>(
      "admin",
      `SELECT count(*)::int AS n FROM group_memberships WHERE group_id = $1
       AND (valid_to IS NULL OR valid_to > now())`,
      [id],
    );
    expect(rows[0]!.n).toBe(0);
  });

  it("offers no role that takes part, and no blog", async () => {
    const x = await setup();
    const { groupId: id } = await make(x);
    const roles = await api(x.redCoach.id, "GET", `/groups/${id}/assignable-roles`);
    const items = roles.json<{ items: { guest: boolean; permissions: string[] }[] }>().items;
    expect(items.length).toBeGreaterThan(0);
    expect(items.filter((r) => !r.guest && r.permissions.includes("group.participate"))).toEqual(
      [],
    );
    const blog = await api(x.redCoach.id, "GET", `/groups/${id}/posts/new`);
    expect(blog.json()).toMatchObject({ canWrite: false });
  });

  it("the last leader leaves the club: it says that nobody leads it", async () => {
    const x = await setup();
    const id = await both(x);
    expect((await read(x.club.manager, id)).withoutLeader).toBe(false);
    await s.memberships.leaveClub(actor(x.redCoach.id, x.club.id), x.redCoach.id);
    expect(await read(x.club.manager, id)).toMatchObject({ withoutLeader: true, canManage: true });
  });
});
