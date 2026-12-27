// SPDX-License-Identifier: AGPL-3.0-only
// Association work (P3.35, ADR 0093) through the HTTP API: a board has its
// profile without anybody choosing it, shows nothing that suits a team unless
// there is something of it or the club has turned it on, and may do what it
// could before; assignments are read by those who read the roster.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type {
  ActivityDefaults,
  ActivityDetail,
  ActivityProfile,
  ActivityProfileList,
  GroupDetail,
  GroupMemberList,
  MatchDocumentation,
  MyGroupPermissions,
  OpenGroups,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";

import { buildClub, buildPerson, type BuiltPerson } from "../../testing/builders.ts";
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

async function call(
  person: { id: string },
  method: "GET" | "PUT" | "POST" | "PATCH",
  url: string,
  body?: unknown,
) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(person.id, { mfa: true })}` },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}
async function ok<T>(...args: Parameters<typeof call>): Promise<T> {
  const res = await call(...args);
  expect(res.statusCode, res.body).toBeLessThan(300);
  return (res.body === "" ? null : res.json()) as T;
}

/** A volleyball club with a board that nobody chose anything for, and a team. */
async function setting() {
  const club = await buildClub(s);
  const person = async () => {
    const built = await buildPerson(s);
    await s.memberships.addMember(club.ctx, built.id);
    return built;
  };
  const manager = await person();
  await s.roles.assignRole(club.ctx, manager.id, "club_manager");
  await ok(manager, "PUT", `/clubs/${club.id}/activity-profiles/default`, {
    profile: { key: "volleyball" },
  });
  const board = await s.groups.createGroup(club.ctx, { name: "Styrelsen", kind: "board" });
  const team = await s.groups.createGroup(club.ctx, { name: "Damer", kind: "team" });
  const join = async (groupId: string, fn: "member" | "head_coach" | "other_leader") => {
    const who = await person();
    const { id } = await s.memberships.addToGroup(club.ctx, groupId, who.id, fn);
    return { ...who, membershipId: id };
  };
  const detail = (who: BuiltPerson, id: string) => ok<GroupDetail>(who, "GET", `/groups/${id}`);
  const tool = (key: string, enabled: boolean | null) =>
    ok(manager, "PUT", `/clubs/${club.id}/tools/${key}`, { profile: { key: "board" }, enabled });
  return { club, manager, board, team, person, join, detail, tool };
}

const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const evening = (kind: string, days = 1) => ({
  kind,
  title: "Kväll",
  startsAt: day(days),
  endsAt: new Date(Date.parse(day(days)) + 3_600_000).toISOString(),
});

it("a board has its own profile and none of a team's functions; the team is as it was", async () => {
  const x = await setting();
  const board = await x.detail(x.manager, x.board.id);
  expect(board.profile).toMatchObject({
    key: "board",
    family: "association",
    source: "kind",
    from: null,
    words: { member: { key: "board_member" } },
    tools: [],
    shows: [],
  });
  expect(board.sport).toBeNull();
  const team = await x.detail(x.manager, x.team.id);
  expect(team.profile).toMatchObject({ key: "volleyball", source: "club" });
  expect(team.profile!.shows).toEqual(expect.arrayContaining(["waitlist", "sizes", "training"]));
  expect(team.profile!.tools).toContain("rules");

  // What the manager may do is the same in both: showing is not access.
  expect([board.canReadSizes, board.canManageWaitlist]).toEqual([
    team.canReadSizes,
    team.canManageWaitlist,
  ]);

  const defaults = (id: string) =>
    ok<ActivityDefaults>(x.manager, "GET", `/groups/${id}/activity-defaults`);
  expect(await defaults(x.board.id)).toEqual({ kind: "meeting", profileKind: null });
  expect(await defaults(x.team.id)).toEqual({ kind: "training", profileKind: null });

  const mine = await ok<MyGroupPermissions>(
    x.manager,
    "GET",
    `/me/group-permissions?clubId=${x.club.id}&limit=50`,
  );
  expect(mine.items.find((g) => g.groupId === x.board.id)).toMatchObject({ tools: [], shows: [] });
});

it("one is not offered to apply to a board, but someone in its queue is seen until it is empty", async () => {
  const x = await setting();
  const applicant = await x.person();
  await ok(x.manager, "PATCH", `/groups/${x.board.id}`, { admissionMode: "waitlist" });
  const offered = async (id: string) =>
    (await ok<OpenGroups>(applicant, "GET", `/clubs/${x.club.id}/open-groups`)).items.find(
      (g) => g.id === id,
    )?.offersPlaces;
  expect(await offered(x.board.id)).toBe(false);
  expect(await offered(x.team.id)).toBe(true);

  // The endpoint takes the application as before.
  const { id } = await ok<{ id: string }>(applicant, "POST", `/groups/${x.board.id}/waitlist`, {
    personId: applicant.id,
  });
  const shows = async () => (await x.detail(x.manager, x.board.id)).profile!.shows;
  expect(await shows()).toEqual(["waitlist"]);
  expect(await offered(x.board.id)).toBe(true);
  await t.query("admin", "UPDATE group_waitlist_entries SET status = 'withdrawn' WHERE id = $1", [
    id,
  ]);
  expect(await shows()).toEqual([]);

  // The club's own word, and back to the profile's.
  await x.tool("waitlist", true);
  expect(await shows()).toEqual(["waitlist"]);
  await x.tool("waitlist", null);
  expect(await shows()).toEqual([]);
});

it("a match that a board has keeps its tools, and what was only proposed is not proposed again", async () => {
  const x = await setting();
  const url = `/groups/${x.board.id}/activities`;
  const match = await ok<{ id: string }>(x.manager, "POST", url, evening("match"));
  await ok(x.manager, "POST", url, evening("training", 2));
  expect(
    await ok<ActivityDefaults>(x.manager, "GET", `/groups/${x.board.id}/activity-defaults`),
  ).toEqual({ kind: "meeting", profileKind: null });
  const coach = await x.join(x.board.id, "head_coach");
  const detail = await ok<ActivityDetail>(coach, "GET", `/activities/${match.id}`);
  expect(detail.tools).toEqual(expect.arrayContaining(["playing_time", "score"]));
  await ok<MatchDocumentation>(coach, "GET", `/activities/${match.id}/match`);
});

it("assignments are read by the board and nobody outside it, and give no rights", async () => {
  const x = await setting();
  const chair = await x.join(x.board.id, "member");
  const other = await x.join(x.board.id, "member");
  const outside = await x.join(x.team.id, "member");
  const before = await x.detail(chair, x.board.id);
  await ok(x.manager, "PUT", `/groups/${x.board.id}/memberships/${chair.membershipId}/fields`, {
    fields: { assignment: "chair" },
  });
  const roster = await ok<GroupMemberList>(other, "GET", `/groups/${x.board.id}/members`);
  expect(roster.items.find((m) => m.person.id === chair.id)?.fieldValues).toEqual({
    assignment: "chair",
  });
  expect((await call(outside, "GET", `/groups/${x.board.id}/members`)).statusCode).toBe(403);
  expect(await x.detail(chair, x.board.id)).toEqual(before);
  // Only one of the choices.
  const wrong = await call(
    x.manager,
    "PUT",
    `/groups/${x.board.id}/memberships/${chair.membershipId}/fields`,
    { fields: { assignment: "king" } },
  );
  expect(wrong.statusCode).toBe(400);
});

it("a club's own general profile keeps what it showed; a new one says what it shows", async () => {
  const x = await setting();
  const base = `/clubs/${x.club.id}/activity-profiles`;
  const list = await ok<ActivityProfileList>(x.manager, "GET", base);
  const general = list.items.find((p) => p.key === "general")!.content;
  const content = {
    ...general,
    name: "Schack",
    kinds: [],
    words: { member: null, leader: null, part: null },
  };
  const made = await ok<ActivityProfile>(x.manager, "POST", base, { content });
  expect(made.shows).not.toContain("waitlist");
  // One from before ADR 0093 says nothing.
  await t.query("admin", "UPDATE activity_profiles SET content = content - 'shows' WHERE id = $1", [
    made.id,
  ]);
  const old = await ok<ActivityProfile>(x.manager, "PATCH", `${base}/${made.id}`, { content });
  expect(old.shows).toContain("waitlist");
});
