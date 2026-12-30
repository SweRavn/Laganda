// SPDX-License-Identifier: AGPL-3.0-only
// What is kept ready about clubs nearby (migration 0216). Other clubs are read
// only through app.nearby_clubs, which answers with steps of distance.

import { sql, type Tx } from "@laganda/db";

export interface OwnActivityRow {
  activity: string;
  placeKnown: boolean;
}

/** The current club's activities, those with the most groups first. */
export async function ownActivities(tx: Tx): Promise<OwnActivityRow[]> {
  const { rows } = await tx.execute<{ activity: string; place_known: boolean }>(sql`
    SELECT activity, square_row IS NOT NULL AS place_known FROM public.club_nearby_activities
    WHERE club_id = app.current_club_id() ORDER BY group_count DESC, activity`);
  return rows.map((r) => ({ activity: r.activity, placeKnown: r.place_known }));
}

export interface NearbyRow {
  clubId: string;
  name: string;
  town: string | null;
  country: string;
  /** 1 to 5, as NEARBY_STEPS. */
  step: number;
  activities: string[];
  pageSlug: string | null;
  contactEmail: string | null;
}

export async function nearbyClubs(
  tx: Tx,
  filter: { activity: string; withinStep: number; cursor: string | null; limit: number },
): Promise<NearbyRow[]> {
  const { rows } = await tx.execute<{
    club_id: string;
    name: string;
    town: string | null;
    country: string;
    step: number;
    activities: string[];
    page_slug: string | null;
    contact_email: string | null;
  }>(sql`
    SELECT club_id, name, town, country, step, activities, page_slug, contact_email
    FROM app.nearby_clubs(${filter.activity}, ${filter.withinStep}, ${filter.cursor}::uuid,
      ${filter.limit})`);
  return rows.map((r) => ({
    clubId: r.club_id,
    name: r.name,
    town: r.town,
    country: r.country,
    step: r.step,
    activities: r.activities,
    pageSlug: r.page_slug,
    contactEmail: r.contact_email,
  }));
}
