// SPDX-License-Identifier: AGPL-3.0-only
// clubs:nearby (P3.42 part A): a new group's activity and the place of the
// activities are known the next night, what is gone goes, and nothing is
// written when nothing changed.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { uuidv7 } from "@laganda/shared";
import type { JobHelpers } from "graphile-worker";
import { afterAll, beforeAll, expect, it } from "vitest";

import { nearbyClubsTask } from "./nearby-clubs.ts";

let t: TestDatabase;
const club = uuidv7();
const manager = uuidv7();
const group = uuidv7();
const hall = uuidv7();

beforeAll(async () => {
  t = await createTestDatabase();
  const s = await t.connect("admin");
  try {
    await s.query("BEGIN");
    await s.query("INSERT INTO people (id, given_name, family_name) VALUES ($1, 'P', 'Q')", [
      manager,
    ]);
    await s.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency, profile_key)
       VALUES ($1, 'Nära IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK', 'choir')`,
      [club, `nara-${club.slice(-8)}`],
    );
    await s.query(
      `INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')`,
      [club, manager],
    );
    await s.query("COMMIT");
  } finally {
    await s.end();
  }
});
afterAll(async () => {
  await t?.drop();
});

const known = async () =>
  (
    await t.query(
      "admin",
      `SELECT activity, found, square_row IS NOT NULL AS placed, town
       FROM club_nearby_activities WHERE club_id = $1 ORDER BY activity`,
      [club],
    )
  ).rows;

it("follows the groups and where the activities are, and writes only what changed", async () => {
  // The club's own profile is known at once.
  expect(await known()).toEqual([{ activity: "choir", found: true, placed: false, town: null }]);

  await t.query(
    "admin",
    `INSERT INTO groups (id, club_id, kind, name, profile_key)
     VALUES ($1, $2, 'team', 'Laget', 'volleyball')`,
    [group, club],
  );
  await t.query(
    "admin",
    `INSERT INTO locations (id, club_id, name, city, latitude, longitude)
     VALUES ($1, $2, 'Hallen', 'Orten', 58.35, 11.94)`,
    [hall, club],
  );
  await t.query(
    "admin",
    `INSERT INTO activities (club_id, kind, title, starts_at, ends_at, location_id, created_by_person_id)
     VALUES ($1, 'training', 'Träning', now() - interval '2 days', now() - interval '1 day', $2, $3)`,
    [club, hall, manager],
  );
  expect(await known()).toHaveLength(1);

  const told: unknown[] = [];
  const helpers = {
    logger: { info: (_text: string, meta: unknown) => told.push(meta), error: () => undefined },
  } as unknown as JobHelpers;
  await nearbyClubsTask(t.db)({}, helpers);
  expect(await known()).toEqual([
    { activity: "choir", found: true, placed: true, town: "Orten" },
    { activity: "volleyball", found: true, placed: true, town: "Orten" },
  ]);
  await nearbyClubsTask(t.db)({}, helpers);
  expect(told).toEqual([{ written: 2 }]);

  await t.query("admin", "UPDATE groups SET archived_at = now() WHERE id = $1", [group]);
  await nearbyClubsTask(t.db)({}, helpers);
  expect((await known()).map((r) => r.activity as string)).toEqual(["choir"]);
});
