// SPDX-License-Identifier: AGPL-3.0-only
// Which profile a group has when it has chosen none (ADR 0093 decision 2).
// The database works it out (`app.applied_profiles`, with
// `app.kind_profile`, `app.last_profile` and `app.shipped_profile_family`);
// this is the same for a group that is not made yet, and a test compares them.

import type { GroupKind } from "../domain/core.ts";
import type { ProfileReference } from "./reference.ts";

/** What a kind suggests: association work, never the club's sport. */
export const KIND_PROFILES: Partial<Record<GroupKind, string>> = {
  board: "board",
  committee: "committee",
  volunteers: "working_group",
};

/** Whether it is something a whole club does: association work is some groups' (ADR 0093). */
export const suitsClub = (family: string): boolean => family !== "association";

/** Kinds that do a sport or something like it: association work does not reach them from above. */
export const TEAM_KINDS: readonly GroupKind[] = ["team", "training_group", "age_group"];

/** What a group of the kind has when nothing else says anything. */
export const lastProfile = (kind: GroupKind): string =>
  TEAM_KINDS.includes(kind) ? "sport" : "general";

interface Above {
  reference: ProfileReference;
  family: string;
}

/**
 * What a group would have without a choice of its own: what its kind
 * suggests, what the group above has (chosen, or suggested by its kind), the
 * club's, and last a plain one.
 */
export function inheritedProfile(
  kind: GroupKind,
  above: Above | null,
  club: Above | null,
): { reference: ProfileReference; source: "kind" | "above" | "club" | "none" } {
  const suggested = KIND_PROFILES[kind];
  if (suggested) return { reference: { key: suggested }, source: "kind" };
  const reaches = (p: Above) => !(TEAM_KINDS.includes(kind) && p.family === "association");
  if (above && reaches(above)) return { reference: above.reference, source: "above" };
  if (club && reaches(club)) return { reference: club.reference, source: "club" };
  return { reference: { key: lastProfile(kind) }, source: "none" };
}
