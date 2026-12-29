// SPDX-License-Identifier: AGPL-3.0-only
// Activities of a section (P3.39 part B, ADR 0101 decisions 7-9) through the
// HTTP API: for everybody the section reaches, for some of its groups or for
// its own members; who has them in their calendar and schedule, also a team
// that comes later; the section's leaders lead them, a team's leaders mark
// their own players and change nothing else; a participant never gets the
// section's list of members; call-ups that follow who joins, leaves and is
// moved; and a section too large for one page.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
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
const ids = (items: { id: string }[]) => items.map((i) => i.id).sort();
const people = (items: { person: { id: string } }[]) => items.map((i) => i.person.id).sort();

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
const range = () => `from=${at(-2 * DAY)}&to=${at(30 * DAY)}`;

interface Section {
  club: BuiltClub;
  section: string;
  /** The section's own: its leader, and a member of its board. */
  leader: BuiltPerson;
  board: BuiltPerson;
  /** Two teams below it, each with a coach and a player. */
  red: string;
  redCoach: BuiltPerson;
  redPlayer: BuiltPerson;
  blue: string;
  blueCoach: BuiltPerson;
  bluePlayer: BuiltPerson;
}

type Role = "member" | "head_coach";
async function join(club: BuiltClub, groupId: string, role: Role = "member") {
  const person = await buildPerson(s, { birthDate: "2000-02-01" });
  await s.memberships.addMember(club.ctx, person.id);
  await s.memberships.addToGroup(club.ctx, groupId, person.id, role);
  return person;
}

async function setup(): Promise<Section> {
  const club = await buildClub(s);
  const group = async (name: string, kind: "section" | "team", parentGroupId?: string) =>
    (
      await s.groups.createGroup(club.ctx, {
        name,
        kind,
        ...(parentGroupId ? { parentGroupId } : {}),
      })
    ).id;
  const section = await group("Fotboll", "section");
  const red = await group("Röd", "team", section);
  const blue = await group("Blå", "team", section);
  return {
    club,
    section,
    red,
    blue,
    leader: await join(club, section, "head_coach"),
    board: await join(club, section),
    redCoach: await join(club, red, "head_coach"),
    redPlayer: await join(club, red),
    blueCoach: await join(club, blue, "head_coach"),
    bluePlayer: await join(club, blue),
  };
}

const body = (startsIn = 5 * DAY) => ({
  kind: "other",
  title: "Städdag",
  startsAt: at(startsIn),
  endsAt: at(startsIn + HOUR),
  responseMode: "requested",
});

async function create(x: Section, extra: object = {}, startsIn?: number): Promise<string> {
  const res = await api(x.leader.id, "POST", `/groups/${x.section}/activities`, {
    ...body(startsIn),
    ...extra,
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<{ id: string }>().id;
}

const calendar = async (who: BuiltPerson, groupId: string) =>
  ids(
    (await api(who.id, "GET", `/groups/${groupId}/activities?${range()}`)).json<{
      items: { id: string }[];
    }>().items,
  );
const schedule = async (who: { id: string }) =>
  (await api(who.id, "GET", `/me/schedule?${range()}`))
    .json<{ items: { activityId: string; groups: { name: string }[] }[] }>()
    .items.map((i) => i.activityId)
    .sort();

describe("whom a section's activity is for", () => {
  it("everybody it reaches has it, also a team that comes later", async () => {
    const x = await setup();
    const id = await create(x);
    const seen = await api(x.redPlayer.id, "GET", `/activities/${id}`);
    expect(seen.json()).toMatchObject({
      canManage: false,
      groups: [{ id: x.section, name: "Fotboll" }],
      section: { id: x.section, name: "Fotboll", reach: "all" },
    });
    // Only the section's leader is shown as leading it.
    expect(ids(seen.json<{ leaders: { id: string }[] }>().leaders)).toEqual([x.leader.id]);
    for (const who of [x.leader, x.board, x.redCoach, x.redPlayer, x.bluePlayer]) {
      expect(await schedule(who)).toEqual([id]);
    }
    expect(await calendar(x.redPlayer, x.red)).toEqual([id]);
    expect(await calendar(x.leader, x.section)).toEqual([id]);

    const green = await s.groups.createGroup(x.club.ctx, {
      name: "Grön",
      kind: "team",
      parentGroupId: x.section,
    });
    const late = await join(x.club, green.id);
    expect(await schedule(late)).toEqual([id]);
    expect(await calendar(late, green.id)).toEqual([id]);

    // One outside the section, and one of another club, do not know of it.
    const outside = await s.groups.createGroup(x.club.ctx, { name: "Innebandy", kind: "team" });
    const stranger = await join(x.club, outside.id);
    const other = await buildClub(s);
    for (const who of [stranger, other.manager]) {
      expect((await api(who.id, "GET", `/activities/${id}`)).statusCode).toBe(404);
      expect(await schedule(who)).toEqual([]);
    }
  });

  it("some of its groups: those, and the section's leaders, not its own members", async () => {
    const x = await setup();
    // A group below a chosen one comes with it and is not listed twice.
    const small = await s.groups.createGroup(x.club.ctx, {
      name: "Röd små",
      kind: "team",
      parentGroupId: x.red,
    });
    const child = await join(x.club, small.id);
    const id = await create(x, { groupIds: [x.red, small.id] });
    const seen = await api(x.redPlayer.id, "GET", `/activities/${id}`);
    expect(seen.json()).toMatchObject({
      groups: [
        { id: x.section, name: "Fotboll" },
        { id: x.red, name: "Röd" },
      ],
      section: { reach: "chosen" },
    });
    for (const who of [x.leader, x.redCoach, x.redPlayer, child]) {
      expect(await schedule(who)).toEqual([id]);
    }
    for (const who of [x.board, x.bluePlayer, x.blueCoach]) expect(await schedule(who)).toEqual([]);
    expect(await calendar(child, small.id)).toEqual([id]);
    expect(await calendar(x.bluePlayer, x.blue)).toEqual([]);
    expect((await api(x.bluePlayer.id, "GET", `/activities/${id}`)).statusCode).toBe(404);
  });

  it("its own members only: nobody in the teams has it", async () => {
    const x = await setup();
    const id = await create(x, { reach: "own" });
    expect(await schedule(x.board)).toEqual([id]);
    expect(await schedule(x.redPlayer)).toEqual([]);
    expect(await calendar(x.redPlayer, x.red)).toEqual([]);
    expect((await api(x.redPlayer.id, "GET", `/activities/${id}`)).statusCode).toBe(404);
  });

  it("refuses what does not belong together", async () => {
    const x = await setup();
    const outside = await s.groups.createGroup(x.club.ctx, { name: "Innebandy", kind: "team" });
    const manager = x.club.manager.id;
    const post = (groupId: string, extra: object) =>
      api(manager, "POST", `/groups/${groupId}/activities`, { ...body(), ...extra });
    expect(problem(await post(x.section, { groupIds: [outside.id] }))).toEqual([
      409,
      "group_not_in_section",
    ]);
    for (const extra of [{ reach: "chosen" }, { reach: "all", groupIds: [x.red] }]) {
      expect(problem(await post(x.section, extra))).toEqual([409, "section_groups_required"]);
    }
    // Only a section reaches below, and no team has a section's activity.
    expect(problem(await post(x.red, { reach: "all" }))).toEqual([409, "not_for_group_kind"]);
    expect(problem(await post(x.red, { groupIds: [x.section] }))).toEqual([
      409,
      "not_for_group_kind",
    ]);
    // The section's own member, a player and a team's coach plan nothing for it.
    for (const who of [x.board, x.redPlayer, x.redCoach]) {
      const res = await api(who.id, "POST", `/groups/${x.section}/activities`, body());
      expect([403, 404]).toContain(res.statusCode);
    }
  });

  it("a series: its sessions are for the same people, also those added later", async () => {
    const x = await setup();
    const day = (n: number) => at(n * DAY).slice(0, 10);
    const made = await api(x.leader.id, "POST", `/groups/${x.section}/activity-series`, {
      kind: "meeting",
      title: "Ledarträff",
      slots: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        startTime: "18:00",
        durationMinutes: 60,
      })),
      startsOn: day(1),
      endsOn: day(3),
      groupIds: [x.red],
    });
    expect(made.statusCode, made.body).toBe(201);
    const { series, created } = made.json<{
      series: { id: string; section: { reach: string } };
      created: number;
    }>();
    expect([created, series.section.reach]).toEqual([3, "chosen"]);
    expect(await schedule(x.redPlayer)).toHaveLength(3);
    const longer = await api(x.leader.id, "PATCH", `/activity-series/${series.id}`, {
      endsOn: day(5),
    });
    expect(longer.statusCode, longer.body).toBe(200);
    expect(await schedule(x.redPlayer)).toHaveLength(5);
    expect(await schedule(x.bluePlayer)).toEqual([]);
    expect(
      (await api(x.redCoach.id, "PATCH", `/activity-series/${series.id}`, { title: "Annat" }))
        .statusCode,
    ).toBe(403);
    expect(
      (await api(x.redCoach.id, "GET", `/activity-series/${series.id}/invitees`)).statusCode,
    ).toBe(403);
  });
});

describe("a team's leader and a participant", () => {
  it("the coach marks their own players, and changes nothing else", async () => {
    const x = await setup();
    const id = await create(x, {}, 30 * 60_000);
    const sheet = await api(x.redCoach.id, "GET", `/activities/${id}/attendance`);
    const mine = sheet.json<{
      ownGroupsOnly?: boolean;
      canRecord: boolean;
      participants: { person: { id: string } }[];
      leaders: { person: { id: string } }[];
    }>();
    expect([mine.ownGroupsOnly, mine.canRecord]).toEqual([true, true]);
    expect(people(mine.participants)).toEqual([x.redPlayer.id]);
    expect(people(mine.leaders)).toEqual([x.redCoach.id]);

    const mark = (who: BuiltPerson, personId: string) =>
      api(who.id, "PUT", `/activities/${id}/attendance`, {
        marks: [{ personId, status: "present" }],
      });
    expect((await mark(x.redCoach, x.redPlayer.id)).statusCode).toBe(200);
    // Not another team's player, nor one from outside as a guest.
    expect(problem(await mark(x.redCoach, x.bluePlayer.id))).toEqual([409, "not_on_roster"]);
    expect(problem(await mark(x.redCoach, x.club.manager.id))).toEqual([409, "not_on_roster"]);
    expect((await mark(x.redPlayer, x.redPlayer.id)).statusCode).toBe(403);
    expect((await mark(x.blueCoach, x.bluePlayer.id)).statusCode).toBe(200);
    // Another team's marks are not on the coach's list; the section's leader sees all.
    const after = await api(x.redCoach.id, "GET", `/activities/${id}/attendance`);
    expect(people(after.json<typeof mine>().participants)).toEqual([x.redPlayer.id]);
    const whole = (await api(x.leader.id, "GET", `/activities/${id}/attendance`)).json<
      typeof mine
    >();
    expect(whole.ownGroupsOnly).toBeUndefined();
    expect(people(whole.participants)).toEqual(
      [x.board.id, x.redPlayer.id, x.bluePlayer.id].sort(),
    );
    const blue = await api(x.leader.id, "GET", `/activities/${id}/attendance?groupId=${x.blue}`);
    expect(people(blue.json<typeof mine>().participants)).toEqual([x.bluePlayer.id]);
    // A coach who asks for another team still gets their own.
    const asked = await api(x.redCoach.id, "GET", `/activities/${id}/attendance?groupId=${x.blue}`);
    expect(people(asked.json<typeof mine>().participants)).toEqual([x.redPlayer.id]);
  });

  it("the coach reads the answers of their own, and may not plan or call up", async () => {
    const x = await setup();
    const id = await create(x);
    for (const [method, url, input] of [
      ["PATCH", "", { title: "Annat" }],
      ["POST", "/cancel", {}],
      ["DELETE", "", undefined],
      ["GET", "/invitees", undefined],
      ["PUT", "/invitees", { inviteesOnly: false }],
      ["PUT", `/invitees/${x.redPlayer.id}`, { calledUp: false }],
    ] as const) {
      const res = await api(x.redCoach.id, method, `/activities/${id}${url}`, input);
      expect(res.statusCode, `${method} ${url}`).toBe(403);
    }
    // Answers for themselves, not for a player.
    const answer = (who: BuiltPerson, forId: string) =>
      api(who.id, "PUT", `/activities/${id}/responses/${forId}`, { status: "attending" });
    expect((await answer(x.redCoach, x.redCoach.id)).statusCode).toBe(200);
    expect((await answer(x.redCoach, x.redPlayer.id)).statusCode).toBe(404);
    expect((await answer(x.leader, x.redPlayer.id)).statusCode).toBe(200);
    expect((await answer(x.bluePlayer, x.bluePlayer.id)).statusCode).toBe(200);

    type List = {
      items: { person: { id: string } }[];
      counts: { roster: number; attending: number };
    };
    const own = (await api(x.redCoach.id, "GET", `/activities/${id}/responses`)).json<List>();
    expect(people(own.items)).toEqual([x.redCoach.id, x.redPlayer.id].sort());
    expect(own.counts).toMatchObject({ roster: 1, attending: 1 });
    const all = (await api(x.leader.id, "GET", `/activities/${id}/responses`)).json<List>();
    expect(all.items).toHaveLength(6);
    expect(all.counts).toMatchObject({ roster: 3, attending: 2 });
    expect((await api(x.redPlayer.id, "GET", `/activities/${id}/responses`)).statusCode).toBe(403);
  });

  it("a participant sees who comes, never the section's members", async () => {
    const x = await setup();
    const id = await create(x);
    await api(x.bluePlayer.id, "PUT", `/activities/${id}/responses/${x.bluePlayer.id}`, {
      status: "attending",
    });
    const summary = await api(x.redPlayer.id, "GET", `/activities/${id}/responses/summary`);
    const seen = summary.json<{ attending: { id: string }[]; counts: { roster: number } }>();
    expect(ids(seen.attending)).toEqual([x.bluePlayer.id]);
    expect(seen.counts.roster).toBe(3);
    for (const path of ["members", "reached-members"]) {
      expect((await api(x.redPlayer.id, "GET", `/groups/${x.section}/${path}`)).statusCode).toBe(
        403,
      );
    }
  });
});

describe("call-ups of a section's activity", () => {
  interface Invitees {
    candidates: { person: { id: string }; invited: boolean }[];
    invitedCount: number;
    nextCursor?: string | null;
  }
  const calledUp = async (x: Section, id: string) =>
    (await api(x.leader.id, "GET", `/activities/${id}/invitees`))
      .json<Invitees>()
      .candidates.filter((c) => c.invited)
      .map((c) => c.person.id)
      .sort();
  /** Everyone but the red player: a call-up that follows the groups. */
  const leaveOut = async (x: Section, id: string) => {
    const res = await api(x.leader.id, "PUT", `/activities/${id}/invitees/${x.redPlayer.id}`, {
      calledUp: false,
    });
    expect(res.statusCode, res.body).toBe(200);
  };

  it("follow who joins and leaves a team below, and who is left out stays out", async () => {
    const x = await setup();
    const id = await create(x);
    await leaveOut(x, id);
    expect(await calledUp(x, id)).toEqual([x.board.id, x.bluePlayer.id].sort());
    const late = await join(x.club, x.red);
    expect(await calledUp(x, id)).toEqual([x.board.id, x.bluePlayer.id, late.id].sort());
    expect(await schedule(late)).toEqual([id]);
    expect(await schedule(x.redPlayer)).toEqual([]);

    await t.query(
      "admin",
      "UPDATE group_memberships SET valid_to = now() + interval '1 millisecond' WHERE group_id = $1 AND person_id = $2",
      [x.red, late.id],
    );
    expect(await calledUp(x, id)).toEqual([x.board.id, x.bluePlayer.id].sort());
  });

  it("follow a team that is moved into the section, and out of it", async () => {
    const x = await setup();
    const id = await create(x);
    await leaveOut(x, id);
    const team = await s.groups.createGroup(x.club.ctx, { name: "Grön", kind: "team" });
    const player = await join(x.club, team.id);
    await s.groups.moveGroup(x.club.ctx, team.id, { parentGroupId: x.section });
    expect(await calledUp(x, id)).toEqual([x.board.id, x.bluePlayer.id, player.id].sort());
    await s.groups.moveGroup(x.club.ctx, team.id, { parentGroupId: null });
    expect(await calledUp(x, id)).toEqual([x.board.id, x.bluePlayer.id].sort());
    expect(await schedule(player)).toEqual([]);
  });

  it("a page at a time in a large section: who is not on the page stays as they are", async () => {
    const x = await setup();
    const id = await create(x);
    // 250 more in the red team.
    await t.query(
      "admin",
      `WITH p AS (
         INSERT INTO people (id, given_name, family_name, birth_date)
         SELECT uuidv7(), 'Spelare', 'Nr ' || lpad(n::text, 3, '0'), '2001-01-01'
         FROM generate_series(1, 250) n RETURNING id),
       c AS (
         INSERT INTO club_memberships (club_id, person_id, membership_type, status)
         SELECT cm.club_id, p.id, cm.membership_type, cm.status FROM p, club_memberships cm
         WHERE cm.person_id = $2),
       cp AS (INSERT INTO club_profiles (club_id, person_id)
         SELECT cm.club_id, p.id FROM p, club_memberships cm WHERE cm.person_id = $2)
       INSERT INTO group_memberships (club_id, group_id, person_id, function, role_id, participates)
       SELECT gm.club_id, gm.group_id, p.id, gm.function, gm.role_id, true
       FROM p, group_memberships gm WHERE gm.group_id = $1 AND gm.person_id = $2`,
      [x.red, x.redPlayer.id],
    );
    const page = async (query = "") =>
      (await api(x.leader.id, "GET", `/activities/${id}/invitees${query}`)).json<Invitees>();
    const first = await page();
    expect(first.candidates).toHaveLength(200);
    const second = await page(`?cursor=${first.nextCursor}`);
    expect(second.candidates).toHaveLength(53);
    expect(second.nextCursor).toBeNull();
    expect(new Set([...people(first.candidates), ...people(second.candidates)]).size).toBe(253);

    // The second page is sent back without its first person.
    const offeredIds = second.candidates.map((c) => c.person.id);
    const res = await api(x.leader.id, "PUT", `/activities/${id}/invitees`, {
      inviteesOnly: true,
      personIds: offeredIds.slice(1),
      offeredIds,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<Invitees>().invitedCount).toBe(252);
  });
});
