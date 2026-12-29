// SPDX-License-Identifier: AGPL-3.0-only
// Migration 0154 (ADR 0093): SQL works out which profile a group has. It says
// the same as the shared package for every kind below every shipped profile,
// one group at a time and the whole club at once; and what has something in
// it is found.
import {
  GROUP_KINDS,
  inheritedProfile,
  KIND_PROFILES,
  lastProfile,
  SHIPPED_PROFILES,
  shippedProfile,
} from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase, type TestDatabase } from "./testing/index.ts";

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t.drop();
});

const MANAGER = "0199a000-0000-7000-8000-0000000000a1";
let clubs = 0;

async function newClub(profile: string | null): Promise<string> {
  const id = `0199a000-0000-7000-8000-0000000001${String(++clubs).padStart(2, "0")}`;
  // One implicit transaction: a club needs a club manager when it commits.
  await t.query(
    "admin",
    `INSERT INTO people (id, given_name, family_name) VALUES ('${MANAGER}', 'B', 'P')
       ON CONFLICT DO NOTHING;
     INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency, profile_key)
     VALUES ('${id}', 'K', 'k-applied-${clubs}', 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK',
       ${profile ? `'${profile}'` : "NULL"});
     INSERT INTO club_role_assignments (club_id, person_id, role)
     VALUES ('${id}', '${MANAGER}', 'club_manager');`,
  );
  return id;
}

async function newGroup(
  clubId: string,
  kind: string,
  values: { key?: string | null; own?: string; parent?: string } = {},
): Promise<string> {
  const { rows } = await t.query<{ id: string }>(
    "admin",
    `INSERT INTO groups (club_id, name, kind, profile_key, profile_id, parent_group_id, last_day)
     VALUES ($1, $2, $2, $3, $4, $5, CASE WHEN $2 = 'occasion' THEN current_date END) RETURNING id`,
    [clubId, kind, values.key ?? null, values.own ?? null, values.parent ?? null],
  );
  return rows[0]!.id;
}

interface Applied {
  key: string | null;
  source: string;
  from: string | null;
}
async function applied(groupId: string): Promise<Applied> {
  const { rows } = await t.query<Applied & { profile_id: string | null; family: string | null }>(
    "admin",
    `SELECT profile_key AS key, profile_id, family, source, from_group_id AS "from"
     FROM app.applied_profiles(ARRAY[$1]::uuid[])`,
    [groupId],
  );
  expect(rows).toHaveLength(1);
  const { profile_id: own, family, ...row } = rows[0]!;
  if (!own) expect(family).toBe(shippedProfile(row.key!)!.content.family);
  return row;
}

/** What lists and reports read says the same, for every group of the club. */
async function sportsAgree(clubId: string) {
  const { rows } = await t.query<{ one: string | null; all: string | null; sport: string | null }>(
    "admin",
    `SELECT app.group_sport(g, c) AS one, s.sport AS all,
       CASE WHEN a.profile_id IS NOT NULL
         THEN (SELECT p.content->>'sport' FROM activity_profiles p WHERE p.id = a.profile_id)
         ELSE app.shipped_sport_name(a.profile_key, c.default_locale) END AS sport
     FROM groups g JOIN clubs c ON c.id = g.club_id
     JOIN app.group_sports($1) s ON s.group_id = g.id
     JOIN app.applied_profiles(ARRAY(SELECT id FROM groups WHERE club_id = $1)) a
       ON a.group_id = g.id
     WHERE g.club_id = $1`,
    [clubId],
  );
  expect(rows.length).toBeGreaterThan(0);
  for (const r of rows) expect([r.one, r.all]).toEqual([r.sport, r.sport]);
  return rows.map((r) => r.sport);
}

const kindsBelow = GROUP_KINDS.filter((k) => k !== "collection" && k !== "occasion");

it("SQL knows the families, the kinds' profiles and the last one as the code does", async () => {
  for (const { key, content } of SHIPPED_PROFILES) {
    const { rows } = await t.query("admin", "SELECT app.shipped_profile_family($1) AS family", [
      key,
    ]);
    expect(rows).toEqual([{ family: content.family }]);
  }
  for (const kind of GROUP_KINDS) {
    const { rows } = await t.query(
      "admin",
      "SELECT app.kind_profile($1) AS suggested, app.last_profile($1) AS last",
      [kind],
    );
    expect(rows).toEqual([{ suggested: KIND_PROFILES[kind] ?? null, last: lastProfile(kind) }]);
  }
});

describe("every kind", () => {
  it.each([null, ...SHIPPED_PROFILES.map((p) => p.key)])("in a club with %s", async (key) => {
    const club = await newClub(key);
    const above = key && { reference: { key }, family: shippedProfile(key)!.content.family };
    for (const kind of GROUP_KINDS) {
      const { reference, source } = inheritedProfile(kind, null, above || null);
      const group = await newGroup(club, kind);
      expect(await applied(group), kind).toEqual({ ...reference, source, from: null });
    }
    await sportsAgree(club);
  });

  it.each(SHIPPED_PROFILES.map((p) => p.key))("below a section with %s", async (key) => {
    const club = await newClub("volleyball");
    const clubs = { reference: { key: "volleyball" }, family: "sport" };
    const section = await newGroup(club, "section", { key });
    // One between them that says nothing hands it on.
    const between = await newGroup(club, "section", { parent: section });
    const above = { reference: { key }, family: shippedProfile(key)!.content.family };
    for (const kind of kindsBelow) {
      const { reference, source } = inheritedProfile(kind, above, clubs);
      const from = source === "above" ? section : null;
      const group = await newGroup(club, kind, { parent: between });
      expect(await applied(group), kind).toEqual({ ...reference, source, from });
      // Its own choice is always the group's.
      const own = await newGroup(club, kind, { parent: between, key: "choir" });
      expect(await applied(own)).toEqual({ key: "choir", source: "group", from: null });
    }
    await sportsAgree(club);
  });
});

it("a board's groups get its work, a team below it the sport of the nearest that has one", async () => {
  const club = await newClub(null);
  const football = await newGroup(club, "section", { key: "football" });
  const board = await newGroup(club, "board", { parent: football });
  const group = await newGroup(club, "other", { parent: board });
  const team = await newGroup(club, "team", { parent: group });
  const lower = await newGroup(club, "other", { parent: team });
  expect(await applied(group)).toEqual({ key: "board", source: "above", from: board });
  expect(await applied(team)).toEqual({ key: "football", source: "above", from: football });
  expect(await applied(lower)).toEqual({ key: "board", source: "above", from: board });
  await sportsAgree(club);

  // A club's own profile, of association work and of a sport.
  const own = async (family: string, name: string, sport: string | null) => {
    const { rows } = await t.query<{ id: string }>(
      "admin",
      "INSERT INTO activity_profiles (club_id, name, content) VALUES ($1, $2, $3) RETURNING id",
      [club, name, JSON.stringify({ family, name, sport })],
    );
    return rows[0]!.id;
  };
  const boule = await newGroup(club, "section", { own: await own("sport", "Boule", "Boule") });
  const work = await newGroup(club, "section", {
    own: await own("association", "Utskott", null),
    parent: boule,
  });
  const team2 = await newGroup(club, "team", { parent: work });
  await newGroup(club, "other", { parent: work });
  expect(await applied(team2)).toMatchObject({ source: "above", from: boule });
  const sports = await sportsAgree(club);
  expect(sports.filter((s) => s === "Boule")).toHaveLength(2);
});

it("what there is in a group is found, and an empty one has nothing", async () => {
  const club = await newClub(null);
  const board = await newGroup(club, "board");
  const contents = async () => {
    const { rows } = await t.query<{ contents: string[] }>(
      "admin",
      "SELECT app.group_contents($1) AS contents",
      [board],
    );
    return rows[0]!.contents;
  };
  expect(await contents()).toEqual([]);
  await t.query(
    "admin",
    "UPDATE groups SET capacity = 9, birth_year_from = 1950, level = 'A' WHERE id = $1",
    [board],
  );
  await t.query(
    "admin",
    "INSERT INTO group_waitlist_entries (club_id, group_id, person_id, requested_by_person_id) VALUES ($1, $2, $3, $3)",
    [club, board, MANAGER],
  );
  await t.query(
    "admin",
    "INSERT INTO group_parts (club_id, group_id, name, sort_order) VALUES ($1, $2, 'A', 0)",
    [club, board],
  );
  expect(await contents()).toEqual(["waitlist", "places", "birth_years", "level", "parts"]);
  await t.query("admin", "UPDATE group_waitlist_entries SET status = 'withdrawn'");
  expect(await contents()).not.toContain("waitlist");
});
