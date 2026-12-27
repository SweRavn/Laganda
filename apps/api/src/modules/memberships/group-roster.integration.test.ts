// SPDX-License-Identifier: AGPL-3.0-only
// A group's roster for those who manage its members (P3.2): each membership
// with its ID and the club's group role, so the app shows and changes roles.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildClub, buildPerson } from "../../testing/builders.ts";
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
    // With the cache: a renamed role must be seen at once all the same.
    VALKEY_URL: process.env.VALKEY_URL ?? "redis://127.0.0.1:6379",
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
  });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

async function get<T>(personId: string, url: string): Promise<T> {
  const res = await app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method: "GET",
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(personId, { mfa: false })}` },
    } satisfies InjectOptions);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<T>();
}

describe("a group's roster (P3.2)", () => {
  it("names each membership's group role for those who manage the members", async () => {
    const club = await buildClub(s);
    const group = await s.groups.createGroup(club.ctx, { name: "F2017", kind: "team" });
    const player = await buildPerson(s);
    await s.memberships.addMember(club.ctx, player.id);
    const membership = await s.memberships.addToGroup(club.ctx, group.id, player.id);
    const roster = await get<{
      items: { person: { id: string }; memberships?: { id: string; roleId?: string }[] }[];
    }>(club.manager.id, `/groups/${group.id}/members`);
    const entry = roster.items.find((i) => i.person.id === player.id);
    expect(entry?.memberships).toEqual([
      expect.objectContaining({ id: membership.id, roleId: expect.any(String) as unknown }),
    ]);
    // The player (no group.members.manage) sees no memberships.
    const own = await get<{ items: { memberships?: unknown }[] }>(
      player.id,
      `/groups/${group.id}/members`,
    );
    expect(own.items.every((i) => i.memberships === undefined)).toBe(true);
  });

  it("shows roles by the names the club has given them (P3.33)", async () => {
    const club = await buildClub(s);
    const group = await s.groups.createGroup(club.ctx, { name: "F2016", kind: "team" });
    const leader = await buildPerson(s);
    await s.memberships.addMember(club.ctx, leader.id);
    await s.memberships.addToGroup(club.ctx, group.id, leader.id, "team_manager");
    type Named = { roleNames?: unknown };
    const read = async () => {
      const roster = await get<{ items: (Named & { person: { id: string } })[] }>(
        leader.id,
        `/groups/${group.id}/members`,
      );
      const mine = await get<{ groups: Named[] }>(leader.id, "/me/groups");
      const profile = await get<{ club?: { groups: Named[] } }>(
        leader.id,
        `/people/${leader.id}?clubId=${club.ctx.clubId}`,
      );
      return [
        roster.items.find((i) => i.person.id === leader.id)?.roleNames,
        mine.groups[0]?.roleNames,
        profile.club?.groups[0]?.roleNames,
      ];
    };
    // Nothing named: the field is left out, the built-in names apply.
    expect(await read()).toEqual([undefined, undefined, undefined]);

    const inject = async (method: "GET" | "PATCH", url: string, payload?: object) => {
      const res = await app.app
        .getHttpAdapter()
        .getInstance()
        .inject({
          method,
          url: `/api/v1${url}`,
          headers: {
            authorization: `Bearer ${await devToken(club.manager.id, { mfa: true })}`,
          },
          ...(payload ? { payload } : {}),
        } satisfies InjectOptions);
      expect(res.statusCode, res.body).toBe(200);
      return res;
    };
    const rename = async (key: string, sv: string) => {
      const roles = (await inject("GET", `/clubs/${club.ctx.clubId}/roles`)).json<{
        items: { id: string; templateKey: string | null; version: number }[];
      }>();
      const role = roles.items.find((r) => r.templateKey === key)!;
      await inject("PATCH", `/clubs/${club.ctx.clubId}/roles/${role.id}`, {
        version: role.version,
        names: { sv },
      });
    };
    // A new name is seen at once, not when the cached names have expired.
    await rename("team_manager", "Lagansvarig");
    const named = [{ sv: "Lagansvarig" }];
    expect(await read()).toEqual([named, named, named]);
    await rename("club_manager", "Kanslist");
    const clubs = await get<{ clubs: (Named & { roles: string[] })[] }>(
      club.manager.id,
      "/me/clubs",
    );
    expect(clubs.clubs[0]).toMatchObject({
      roles: ["club_manager", "registrar"],
      roleNames: [{ sv: "Kanslist" }, null],
    });
  });
});
