// SPDX-License-Identifier: AGPL-3.0-only
// Clubs with the same activity nearby (P3.42 part A, ADR 0104) through the
// HTTP API: the nearest first in steps, only clubs with something in common;
// who is never there, and at once; nothing in an answer says where a club is
// or who is in it, and asking from everywhere tells its square of the map and
// no more; the pages, the settings' audit and history, and that the search
// reads the clubs around, not those of the country.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type { ClubDetail, NearbyClubs } from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import { buildClub, buildPerson, type BuiltClub } from "../../testing/builders.ts";
import { auditActionsOf, historyOf } from "../../testing/core.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";
import { NearbyClubsService } from "./nearby-clubs.service.ts";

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

const api = async (personId: string, method: "GET" | "PATCH", url: string, body?: unknown) =>
  app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(personId, { mfa: true })}` },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
const admin = async <R extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await t.query<R>("admin", text, values)).rows;
const near = async (club: BuiltClub, query = "", personId = club.manager.id) => {
  const res = await api(personId, "GET", `/clubs/${club.id}/nearby-clubs${query}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<NearbyClubs>();
};
const seen = (answer: NearbyClubs) => answer.items.map((c) => [c.name, c.distance]);
const change = (club: BuiltClub, body: Record<string, unknown>) =>
  api(club.manager.id, "PATCH", `/clubs/${club.id}/settings`, body);
const set = async (club: BuiltClub, body: Record<string, unknown>) => {
  const res = await change(club, body);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<ClubDetail>();
};

async function place(club: BuiltClub, at: readonly [number, number] | null, city = "Orten") {
  const [row] = await admin<{ id: string }>(
    `INSERT INTO locations (club_id, name, street, city, latitude, longitude)
     VALUES ($1, 'Hemliga hallen ' || uuidv7(), 'Storgatan 17', $2, $3, $4) RETURNING id`,
    [club.id, city, at?.[0] ?? null, at?.[1] ?? null],
  );
  return row!.id;
}
const refresh = (club: BuiltClub) => admin("SELECT app.refresh_nearby_club($1)", [club.id]);

/** A club with one team of the activity, and its chosen place. */
async function clubAt(
  name: string,
  at: readonly [number, number] | null,
  { profileKey = "volleyball", city = `${name}s ort` } = {},
): Promise<BuiltClub> {
  const club = await buildClub(s, { name });
  // Before the first question: what a club has is kept for a while.
  await subscribeToFeatures(t, [club.id], ["public_pages"]);
  const id = await place(club, at, city);
  const group = await s.groups.createGroup(club.ctx, { name: "Hemliga laget", kind: "team" });
  await admin("UPDATE groups SET profile_key = $2 WHERE id = $1", [group.id, profileKey]);
  if (at) await set(club, { nearbyLocationId: id });
  else
    await set(club, {
      address: { street: "Storgatan 17", postalCode: "123 45", city, country: "SE" },
    });
  await refresh(club);
  return club;
}
/** The middle of the square of a place, and so many kilometres north of it. */
const HERE = [57.72, 12.0] as const;
const north = (km: number) => [HERE[0] + km / 111.195, HERE[1]] as const;

describe("the list", () => {
  it("has the clubs with the activity, the nearest first, and what they have in common", async () => {
    const own = await clubAt("Egna", HERE, { city: "Orten" });
    await clubAt("Åttio", north(80));
    await clubAt("Fyra", north(4), { city: "Orten" });
    await clubAt("Tjugo", north(20));
    await clubAt("Fyrtio", north(40));
    await clubAt("Långt bort", north(140));
    await clubAt("Fotbollen", north(3), { profileKey: "football" });
    // Something plain, or a board, is nothing in common.
    await clubAt("Vanlig", north(3), { profileKey: "general" });
    await clubAt("Samma ort", null, { city: "orten" });
    await clubAt("Annan ort", null, { city: "Annanstans" });

    const all = await near(own);
    expect(seen(all)).toEqual([
      ["Fyra", "under10"],
      ["Tjugo", "under25"],
      ["Fyrtio", "under50"],
      ["Åttio", "under100"],
      ["Samma ort", "town"],
    ]);
    expect(all).toMatchObject({
      ownActivities: [{ key: "volleyball", name: null }],
      activity: "volleyball",
      placeKnown: true,
      nextCursor: null,
    });
    expect(all.items[0]).toEqual({
      id: expect.any(String) as string,
      name: "Fyra",
      town: "Orten",
      country: "SE",
      distance: "under10",
      activities: [{ key: "volleyball", name: null }],
      publicPage: null,
      contactEmail: null,
    });
    expect(seen(await near(own, "?within=25")).map(([name]) => name)).toEqual([
      "Fyra",
      "Tjugo",
      "Samma ort",
    ]);
    // Only the steps.
    expect(
      (await api(own.manager.id, "GET", `/clubs/${own.id}/nearby-clubs?within=12`)).statusCode,
    ).toBe(400);

    // Page by page the same, and a club that is not there tells nothing.
    const names: string[] = [];
    let cursor: string | null = null;
    do {
      const page: NearbyClubs = await near(own, `?limit=2${cursor ? `&cursor=${cursor}` : ""}`);
      names.push(...page.items.map((c) => c.name));
      cursor = page.nextCursor;
    } while (cursor);
    expect(names).toEqual(["Fyra", "Tjugo", "Fyrtio", "Åttio", "Samma ort"]);
    const [football] = await admin<{ id: string }>("SELECT id FROM clubs WHERE name = 'Fotbollen'");
    expect((await near(own, `?cursor=${football!.id}`)).items).toEqual([]);
    expect((await near(own, `?cursor=${own.id}`)).items).toEqual([]);
  });

  it("compares a club's own sport by its name, and lets one choose among one's own", async () => {
    const own = await clubAt("Klättrarna", [61, 15], { profileKey: "choir" });
    const other = await clubAt("Berget", [61.02, 15], { profileKey: "general" });
    for (const [club, sport] of [
      [own, "Klättring"],
      [other, " klättring"],
    ] as const) {
      await admin(
        `WITH p AS (INSERT INTO activity_profiles (club_id, name, content) VALUES ($1, 'Egen',
           jsonb_build_object('family', 'sport', 'sport', $2::text)) RETURNING id)
         UPDATE clubs SET profile_id = p.id, profile_key = NULL FROM p WHERE clubs.id = $1`,
        [club.id, sport],
      );
    }
    const answer = await near(own, "?activity=kl%C3%A4ttring");
    expect(answer.ownActivities).toEqual([
      { key: "choir", name: null },
      { key: "klättring", name: "Klättring" },
    ]);
    expect(answer.items).toMatchObject([
      { name: "Berget", activities: [{ key: "klättring", name: "Klättring" }] },
    ]);
    // The one most groups have from the start; also for an old link.
    expect((await near(own)).activity).toBe("choir");
    expect((await near(own, "?activity=bowling")).activity).toBe("choir");
  });

  it("is for the club's own people, also a child's own account", async () => {
    const own = await clubAt("Barnens", [65, 20]);
    const child = await buildPerson(s, { birthDate: `${new Date().getUTCFullYear() - 14}-01-10` });
    await s.memberships.addMember(own.ctx, child.id);
    await clubAt("Grannen", [65.03, 20]);
    expect(seen(await near(own, "", child.id))).toEqual([["Grannen", "under10"]]);
    const stranger = await buildPerson(s);
    expect((await api(stranger.id, "GET", `/clubs/${own.id}/nearby-clubs`)).statusCode).toBe(404);
    expect((await change({ ...own, manager: child }, { nearbyShown: false })).statusCode).toBe(403);
  });

  it("uses the place where most activities have been until one is chosen", async () => {
    const own = await clubAt("Letarna", [55.5, 13]);
    const other = await buildClub(s, { name: "Spelarna" });
    const team = await s.groups.createGroup(other.ctx, { name: "Laget", kind: "team" });
    await admin("UPDATE groups SET profile_key = 'volleyball' WHERE id = $1", [team.id]);
    const often = await place(other, [55.68, 13], "Ofta");
    const once = await place(other, [55.95, 13], "En gång");
    for (const [location, times] of [
      [often, 3],
      [once, 1],
    ] as const) {
      await admin(
        `INSERT INTO activities (club_id, kind, title, starts_at, ends_at, location_id,
           created_by_person_id)
         SELECT $1, 'training', 'Träning', now() - n * interval '7 days',
           now() - n * interval '7 days' + interval '1 hour', $2, $3
         FROM generate_series(1, $4::int) n`,
        [other.id, location, other.manager.id, times],
      );
    }
    await refresh(other);
    expect((await near(own)).items).toMatchObject([{ town: "Ofta", distance: "under25" }]);
    await set(other, { nearbyLocationId: once });
    expect((await near(own)).items).toMatchObject([{ town: "En gång", distance: "under100" }]);
  });
});

describe("the club decides", () => {
  it("is not there when it is invite-only, switched off, suspended or closed, and at once", async () => {
    const own = await clubAt("Frågar", [59.3, 18]);
    const other = await clubAt("Svarar", [59.33, 18]);
    const there = async () => (await near(own)).items.length;
    const nobody = JSON.stringify(await near(own, "?cursor=0199a000-0000-7000-8001-000000000001"));
    const hidden = async () => {
      expect(await there()).toBe(0);
      // Asking for the club itself answers as for one that does not exist.
      expect(JSON.stringify(await near(own, `?cursor=${other.id}`))).toBe(nobody);
    };
    expect(await there()).toBe(1);
    await set(other, { nearbyShown: false });
    await hidden();
    await set(other, { nearbyShown: null });
    expect(await there()).toBe(1);
    await set(other, { joinPolicy: "invite_only" });
    await hidden();
    // The club's own switch counts before how one joins it (decision 4).
    await set(other, { nearbyShown: true });
    expect(await there()).toBe(1);
    await admin("UPDATE clubs SET access_state = 'suspended' WHERE id = $1", [other.id]);
    await hidden();
    await admin("UPDATE clubs SET access_state = 'active', status = 'archived' WHERE id = $1", [
      other.id,
    ]);
    await hidden();
  });

  it("changes the switch and the place with audit and history, and only to a place of its own", async () => {
    const club = await clubAt("Väljer", [60, 17]);
    const other = await clubAt("Annans", [60.5, 17]);
    const hall = await place(club, [60.1, 17]);
    const nowhere = await place(club, null);
    const theirs = await place(other, [60.1, 17]);
    const detail = await set(club, { nearbyShown: false, nearbyLocationId: hall });
    expect(detail.nearbySettings).toEqual({ shown: false, locationId: hall });
    for (const id of [nowhere, theirs]) {
      expect((await change(club, { nearbyLocationId: id })).statusCode).toBe(404);
    }
    const member = await buildPerson(s);
    await s.memberships.addMember(club.ctx, member.id);
    expect((await change({ ...club, manager: member }, { nearbyShown: true })).statusCode).toBe(
      403,
    );

    expect((await auditActionsOf(t, club.id)).at(-1)).toBe("club.settings.updated");
    const [event] = await admin<{ changed_fields: string[] }>(
      `SELECT changed_fields FROM audit.events WHERE resource_id = $1
       ORDER BY created_at DESC, id DESC LIMIT 1`,
      [club.id],
    );
    expect(event!.changed_fields.toSorted()).toEqual(["nearbyLocationId", "nearbyShown"]);
    const history = await historyOf(t, "public.clubs", club.id);
    expect(history.at(-1)).toMatchObject({ actor_person_id: club.manager.id });
    expect(history.at(-1)!.changed_columns).toEqual(
      expect.arrayContaining(["nearby_shown", "nearby_location_id"]),
    );
  });
});

describe("what is told about a club", () => {
  it("has its page and contact address only while the page is on and shows them", async () => {
    const own = await clubAt("Skriver", [62, 17]);
    const other = await clubAt("Publik", [62.02, 17]);
    const them = async () => (await near(own)).items[0]!;
    await admin("UPDATE clubs SET email = 'styrelsen@example.test' WHERE id = $1", [other.id]);
    await admin(
      "INSERT INTO public_contacts (club_id, label, email, position) VALUES ($1, 'Kansli', 'kansli@example.test', 1)",
      [other.id],
    );
    await admin(
      `INSERT INTO club_public_sites (club_id) VALUES ($1) ON CONFLICT (club_id) DO NOTHING`,
      [other.id],
    );
    expect(await them()).toMatchObject({ publicPage: null, contactEmail: null });
    const turn = (on: boolean) =>
      admin("UPDATE club_public_sites SET turned_on_at = $2 WHERE club_id = $1", [
        other.id,
        on ? new Date() : null,
      ]);
    await turn(true);
    expect(await them()).toMatchObject({
      publicPage: other.slug,
      contactEmail: "kansli@example.test",
    });
    await admin(
      `UPDATE club_public_sites SET blocks = '[{"key":"contacts","shown":false}]' WHERE club_id = $1`,
      [other.id],
    );
    expect(await them()).toMatchObject({ publicPage: other.slug, contactEmail: null });
    // No longer in its plan: the page answers nobody.
    const without = new NearbyClubsService(t.db, { has: () => Promise.resolve(false) });
    expect((await without.list(own.ctx, { within: 100, limit: 20 })).items[0]).toMatchObject({
      publicPage: null,
      contactEmail: null,
    });
    await turn(false);
    expect(await them()).toMatchObject({ publicPage: null, contactEmail: null });
  });

  it("is never where it is, its groups or its people", async () => {
    const own = await clubAt("Nyfiken", [66.1, 23]);
    const other = await clubAt("Tyst", [66.1234, 23.4321]);
    const res = await api(own.manager.id, "GET", `/clubs/${own.id}/nearby-clubs`);
    expect(res.json<NearbyClubs>().items).toHaveLength(1);
    for (const secret of [
      "66.1",
      "23.4",
      "square",
      "atitude",
      "Hemliga",
      "Storgatan",
      other.manager.givenName,
      other.manager.familyName,
      other.manager.id,
      own.manager.id,
    ]) {
      expect(res.body).not.toContain(secret);
    }
    // Nor can the app's role read another club's square.
    const rows = await t.db.withTenant(own.ctx, (tx) =>
      tx.execute("SELECT DISTINCT club_id FROM club_nearby_activities"),
    );
    expect(rows.rows).toEqual([{ club_id: own.id }]);
  });

  it("tells whoever asks from everywhere its square of about seven kilometres, not more", async () => {
    // Every answer is worked out from the two squares alone. So two places in
    // one square cannot be told apart from anywhere, and a square is at least
    // six kilometres each way at any latitude where there are clubs.
    const steps = await admin<{ n: number }>(`
      WITH places AS (
        SELECT 55 + random() * 15 AS lat, 5 + random() * 25 AS lng FROM generate_series(1, 300)),
      squares AS (SELECT p.*, s.* FROM places p, app.map_square(p.lat, p.lng) s),
      moved AS (
        -- Somewhere else in the same square.
        SELECT q.square_row, q.square_column, m.square_row AS row2, m.square_column AS column2
        FROM squares q, generate_series(1, 20),
          LATERAL (SELECT (q.square_row + random() * 0.998 - 0.499) * 0.06 AS lat,
            (q.square_column + random() * 0.998 - 0.499) * app.map_column_width(q.square_row) AS lng) o,
          app.map_square(o.lat, o.lng) m)
      SELECT count(*)::int AS n FROM moved
      WHERE (square_row, square_column) <> (row2, column2)`);
    expect(steps).toEqual([{ n: 0 }]);
    const [size] = await admin<{ high: number; narrowest: number; far: number }>(`
      SELECT (0.06 * 111.195)::float8 AS high,
        min(app.map_column_width(r) * cos(radians((r + 0.5) * 0.06)) * 111.32) AS narrowest,
        max(greatest(app.map_step(r, c, r, c + 1),
          app.map_step(r, c, corner.square_row, corner.square_column))) AS far
      FROM generate_series(900, 1190) r, generate_series(80, 200, 20) c,
        app.map_square((r + 1) * 0.06, (c + 0.499) * app.map_column_width(r)) corner`);
    expect(size!.high).toBeGreaterThan(6);
    expect(size!.narrowest).toBeGreaterThan(6);
    // Next door is always "under 10 km".
    expect(size!.far).toBe(1);

    // The same through the API: a club moves four kilometres within its
    // square, and nobody around sees any difference.
    const middle = [58.02, 14.0469] as const;
    const target = await clubAt("Flyttar", [middle[0] - 0.02, middle[1] - 0.01]);
    const askers = [
      await clubAt("Norr", [58.11, 14.0]),
      await clubAt("Söder", [57.8, 14.03]),
      await clubAt("Öster", [58.0, 14.42]),
      await clubAt("Väster", [58.05, 13.2]),
    ];
    const from = async () =>
      Promise.all(
        askers.map(async (a) => (await near(a)).items.find((c) => c.id === target.id)!.distance),
      );
    const before = await from();
    expect(new Set(before).size).toBeGreaterThan(1);
    await set(target, {
      nearbyLocationId: await place(target, [middle[0] + 0.02, middle[1] + 0.01]),
    });
    expect(await from()).toEqual(before);
  });
});

describe("the cost", () => {
  it("does not grow with the clubs of the country", async () => {
    const own = await clubAt("Mitt i", [40, 0]);
    await clubAt("Bredvid", [40.03, 0]);
    // Four thousand clubs elsewhere, without what a real club has around it.
    await t.query(
      "admin",
      `SET session_replication_role = replica;
       INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency, club_type_id)
         SELECT gen_random_uuid(), 'Fylld ' || n, 'fylld-' || n, 'SE', 'sv-SE', 'Europe/Stockholm',
           'SEK', (SELECT club_type_id FROM clubs LIMIT 1) FROM generate_series(1, 4000) n;
       INSERT INTO club_nearby_activities (club_id, activity, group_count, found, square_row,
         square_column, name, slug, town, country)
         SELECT id, 'volleyball', 1, true, 200 + (random() * 300)::int, (random() * 900)::int, name,
           slug, 'Fylld ort', 'SE' FROM clubs WHERE name LIKE 'Fylld %';
       SET session_replication_role = DEFAULT;
       ANALYZE club_nearby_activities`,
    );
    const results = (await t.query(
      "admin",
      `BEGIN;
       SELECT set_config('app.club_id', '${own.id}', true),
         set_config('app.person_id', '${own.manager.id}', true);
       SELECT name FROM app.nearby_clubs('volleyball', 4, NULL, 21);
       SELECT seq_tup_read::int AS read, idx_tup_fetch::int AS fetched
         FROM pg_stat_xact_user_tables WHERE relname = 'club_nearby_activities';
       COMMIT`,
    )) as unknown as { rows: Record<string, unknown>[] }[];
    expect(results[2]!.rows).toEqual([{ name: "Bredvid" }]);
    const { read, fetched } = results[3]!.rows[0] as { read: number; fetched: number };
    expect(read).toBe(0);
    expect(fetched).toBeLessThan(20);
  });
});
