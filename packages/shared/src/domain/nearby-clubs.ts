// SPDX-License-Identifier: AGPL-3.0-only
// Clubs with the same activity nearby (P3.42 part A, ADR 0104 decisions 2-5).
// The answers are about clubs only: never where one is (no coordinates, no
// street, no distance but its step), nor its groups or anybody in them.

import { z } from "../zod.ts";

/** How far away, in the steps the server decides; `town`: the same town, the place not known. */
export const NEARBY_STEPS = ["under10", "under25", "under50", "under100", "town"] as const;
export type NearbyStep = (typeof NEARBY_STEPS)[number];

/** The filter: the same steps, in kilometres. */
export const NEARBY_WITHIN = [10, 25, 50, 100] as const;
export type NearbyWithin = (typeof NEARBY_WITHIN)[number];

export const NearbyClubsQuerySchema = z.object({
  /** One of the club's own activities; another, or none: the one most of its groups have. */
  activity: z.string().trim().min(1).max(100).optional(),
  within: z
    .enum(["10", "25", "50", "100"])
    .default("100")
    .transform((km) => Number(km) as NearbyWithin),
  /** The last club of the page before. */
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type NearbyClubsQuery = z.output<typeof NearbyClubsQuerySchema>;

/** `name` null: a shipped activity, named by its key (profiles.shipped). */
const NearbyActivitySchema = z
  .object({ key: z.string(), name: z.string().nullable() })
  .openapi("NearbyActivity");
export type NearbyActivity = z.infer<typeof NearbyActivitySchema>;

export const NearbyClubSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    town: z.string().nullable(),
    country: z.string(),
    distance: z.enum(NEARBY_STEPS),
    /** The activities both clubs have. */
    activities: z.array(NearbyActivitySchema),
    /** The address of its public page (`/c/<slug>`), only while that is published. */
    publicPage: z.string().nullable(),
    /** The first contact address on that page, only while it shows one. */
    contactEmail: z.string().nullable(),
  })
  .openapi("NearbyClub");
export type NearbyClub = z.infer<typeof NearbyClubSchema>;

export const NearbyClubsSchema = z
  .object({
    /** The club's own activities, those with the most groups first; empty: nothing to compare. */
    ownActivities: z.array(NearbyActivitySchema),
    activity: z.string().nullable(),
    within: z.number().int(),
    /** Whether the club's own place is known; false: clubs are found by town only. */
    placeKnown: z.boolean(),
    items: z.array(NearbyClubSchema),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("NearbyClubs");
export type NearbyClubs = z.infer<typeof NearbyClubsSchema>;
