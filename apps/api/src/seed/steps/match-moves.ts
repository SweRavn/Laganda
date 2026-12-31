// SPDX-License-Identifier: AGPL-3.0-only
// Moving a match between clubs (P3.42 part D, ADR 0104; docs/seed-data.md):
// Bergby Volley asks SVK F2017 about another time for the match that F2017 has
// in its own calendar five days ahead ("Bortamatch mot Bergby VK").

import { sql, type TenantContext } from "@laganda/db";

import type { DemoStep } from "../environment.ts";
import { DEMO_CARPOOL_IDS } from "./carpools.ts";
import { DEMO_NEARBY_CLUB_IDS } from "./nearby-clubs.ts";

/** Fixed IDs that the tests find: the asking team's match. */
export const DEMO_MATCH_MOVE_IDS = {
  match: "0199a000-0000-7000-8042-000000000001",
  /** F2017's own entry of the same match. */
  theirMatch: DEMO_CARPOOL_IDS.svkF2017Match,
} as const;

const DAY_MS = 86_400_000;

export const matchMovesDemoStep: DemoStep = {
  name: "match moves",
  async run(env, _data, core) {
    const { activities, matchMoves } = env.services;
    const clubId = DEMO_NEARBY_CLUB_IDS.bergby;
    const vera: TenantContext = {
      actorKind: "person",
      personId: "0199a000-0000-7000-8016-000000000001",
      clubId,
      requestId: "seed:match-moves",
    };
    const { rows } = await env.db.withTenant(vera, (tx) =>
      tx.execute<{ id: string }>(sql`
        SELECT id FROM public.groups WHERE club_id = ${clubId} AND kind = 'team' LIMIT 1`),
    );
    const day = (offset: number) =>
      new Date(env.clock.now.getTime() + offset * DAY_MS).toISOString().slice(0, 10);
    await activities.createActivity(
      vera,
      rows[0]!.id,
      {
        kind: "match",
        title: "Hemmamatch mot Strandvikens VK",
        opponent: "Strandvikens VK",
        homeAway: "home",
        startsAt: `${day(5)}T09:00:00Z`,
        endsAt: `${day(5)}T11:00:00Z`,
        locationText: "Bergby sporthall",
      },
      { id: DEMO_MATCH_MOVE_IDS.match },
    );
    await matchMoves.ask(vera, DEMO_MATCH_MOVE_IDS.match, {
      times: [
        { startsAt: `${day(8)}T17:00:00Z` },
        { startsAt: `${day(12)}T09:00:00Z` },
        { startsAt: `${day(13)}T13:00:00Z` },
      ],
      reason: "place",
      words: "Hallen är uthyrd till en mässa den dagen.",
      teams: [{ clubId: core.ids.get("svk")!, groupId: core.ids.get("svk-f2017")! }],
    });
  },
};
