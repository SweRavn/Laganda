// SPDX-License-Identifier: AGPL-3.0-only
// Clubs nearby (P3.42 part A, ADR 0104; docs/seed-data.md): four small clubs
// around Strandviken, so that SVK finds somebody. Havsvik (under 10 km) has
// its public page on with a contact address, Bergby (10-25 km) and Sandbacka
// (25-50 km, also football) have not, and Tystvik has switched itself off. Two
// people without a login of their own run all four. Last, what the worker does
// every night: the groups' activities and places of all clubs are read.

import { sql, type TenantContext } from "@laganda/db";

import type { DemoStep } from "../environment.ts";

const person = (n: number) => `0199a000-0000-7000-8016-00000000000${n}`;
/** Fixed IDs that the tests find. */
export const DEMO_NEARBY_CLUB_IDS = {
  havsvik: "0199a000-0000-7000-8001-000000000011",
  bergby: "0199a000-0000-7000-8001-000000000012",
  sandbacka: "0199a000-0000-7000-8001-000000000013",
  tystvik: "0199a000-0000-7000-8001-000000000014",
} as const;

const CLUBS = [
  {
    key: "havsvik",
    name: "Havsviks Volleybollklubb",
    slug: "havsviks-vk",
    town: "Havsvik",
    at: [58.381, 11.985],
    teams: [["Flickor 12", "volleyball"]],
  },
  {
    key: "bergby",
    name: "Bergby Volley",
    slug: "bergby-volley",
    town: "Bergby",
    at: [58.47, 12.13],
    teams: [["Nybörjarna", "volleyball"]],
  },
  {
    key: "sandbacka",
    name: "Sandbacka IF",
    slug: "sandbacka-if",
    town: "Sandbacka",
    at: [58.07, 11.7],
    teams: [
      ["Fotbollsskolan", "football"],
      ["Volleyboll, mixed", "volleyball"],
    ],
  },
  {
    key: "tystvik",
    name: "Tystviks VBK",
    slug: "tystviks-vbk",
    town: "Tystvik",
    at: [58.33, 12.0],
    teams: [["Damlaget", "volleyball"]],
  },
] as const;

export const nearbyClubsDemoStep: DemoStep = {
  name: "nearby clubs",
  async run(env) {
    const s = env.services;
    const people = [
      { id: person(1), givenName: "Vera", familyName: "Hedlund", birthDate: "1979-05-14" },
      { id: person(2), givenName: "Tore", familyName: "Bergdahl", birthDate: "1968-11-02" },
    ] as const;
    const seedTime = env.clock.past("-3y")!;
    const self = (personId: string) => ({
      seedTime,
      actorKind: "person" as const,
      personId,
      requestId: "seed:nearby-clubs",
    });
    for (const { id, ...details } of people) await s.people.createSelf(self(id), details);
    for (const club of CLUBS) {
      const id = DEMO_NEARBY_CLUB_IDS[club.key];
      await s.onboarding.createClub(
        self(people[0].id),
        { name: club.name, slug: club.slug, country: "SE", joinPolicy: "approval" },
        { id, administratorsGraceUntil: new Date(Date.now() + 86_400_000) },
      );
      const vera: TenantContext = { ...self(people[0].id), clubId: id };
      await s.roles.assignRole(vera, people[1].id, "club_manager");
      for (const [name, profile] of club.teams) {
        const team = await s.groups.createGroup(vera, { name, kind: "team" });
        await s.groups.setProfile(vera, team.id, { profile: { key: profile } });
      }
      const hall = await s.activities.createLocation(vera, {
        name: `${club.town}s idrottshall`,
        city: club.town,
        latitude: club.at[0],
        longitude: club.at[1],
      });
      await s.clubs.updateSettings(vera, {
        nearbyLocationId: hall.id,
        ...(club.key === "tystvik" ? { nearbyShown: false } : {}),
      });
      if (club.key === "havsvik") {
        await s.publicSite.createContact(vera, {
          label: "Kansli",
          email: "kansli@havsvik.example",
          position: 1,
        });
        await s.publicSite.turn(vera, true, {
          withoutAssessment: { reason: "Sidan visar bara föreningen och inga personer." },
        });
      }
    }
    // As the worker's clubs:nearby.
    const { rows } = await env.db.withSystem("seed:nearby-clubs", {}, (tx) =>
      tx.execute<{ id: string }>(sql`SELECT id FROM public.clubs`),
    );
    for (const { id: clubId } of rows) {
      await env.db.withSystem("seed:nearby-clubs", { clubId }, (tx) =>
        tx.execute(sql`SELECT app.refresh_nearby_club(${clubId}::uuid)`),
      );
    }
  },
};
