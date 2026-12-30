// SPDX-License-Identifier: AGPL-3.0-only
// Clubs with the same activity nearby (P3.42 part A, ADR 0104).

import type { Database, TenantContext } from "@laganda/db";
import {
  NEARBY_STEPS,
  NEARBY_WITHIN,
  type NearbyActivity,
  type NearbyClubs,
  type NearbyClubsQuery,
  shippedProfile,
} from "@laganda/shared";

import type { EntitlementsService } from "../entitlements/index.ts";
import * as repo from "./nearby-clubs.repository.ts";

const NOTHING = {
  ownActivities: [],
  activity: null,
  placeKnown: false,
  items: [],
  nextCursor: null,
};

export class NearbyClubsService {
  private readonly db: Database;
  private readonly entitlements: Pick<EntitlementsService, "has">;

  constructor(db: Database, entitlements: Pick<EntitlementsService, "has">) {
    this.db = db;
    this.entitlements = entitlements;
  }

  async list(context: TenantContext, query: NearbyClubsQuery): Promise<NearbyClubs> {
    const { within, limit } = query;
    const found = await this.db.withTenant(context, async (tx) => {
      const own = await repo.ownActivities(tx);
      // An activity the club no longer has (an old link) gives its first.
      const chosen = own.find((a) => a.activity === query.activity) ?? own[0];
      if (!chosen) return null;
      const rows = await repo.nearbyClubs(tx, {
        activity: chosen.activity,
        withinStep: NEARBY_WITHIN.indexOf(within) + 1,
        cursor: query.cursor ?? null,
        limit: limit + 1,
      });
      return { own, chosen, rows };
    });
    if (!found) return { ...NOTHING, within };
    const page = found.rows.slice(0, limit);
    const items: NearbyClubs["items"] = [];
    for (const row of page) {
      // A public page that the club's plan no longer has is not shown to anybody.
      const published =
        row.pageSlug !== null && (await this.entitlements.has(row.clubId, "public_pages"));
      items.push({
        id: row.clubId,
        name: row.name,
        town: row.town,
        country: row.country,
        distance: NEARBY_STEPS[row.step - 1]!,
        activities: row.activities.map(activityOf),
        publicPage: published ? row.pageSlug : null,
        contactEmail: published ? row.contactEmail : null,
      });
    }
    return {
      ownActivities: found.own.map((a) => activityOf(a.activity)),
      activity: found.chosen.activity,
      within,
      placeKnown: found.chosen.placeKnown,
      items,
      nextCursor: found.rows.length > limit ? page.at(-1)!.clubId : null,
    };
  }
}

/** A club's own sport is kept in lower case, so that spellings meet. */
const activityOf = (key: string): NearbyActivity => ({
  key,
  name: shippedProfile(key) ? null : key.charAt(0).toLocaleUpperCase() + key.slice(1),
});
