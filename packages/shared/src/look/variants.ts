// SPDX-License-Identifier: AGPL-3.0-only
// Which ready-made variant a club has until it chooses (ADR 0092, decision 2).

import { type ProfileFamily, shippedProfile } from "../profiles/profile.ts";
import type { LookBase } from "./colours.ts";
import { LOOK_VARIANTS, type LookVariant } from "./drawings.ts";

const VARIANT_OF_FAMILY: Readonly<Record<ProfileFamily, LookVariant>> = {
  general: "general",
  sport: "sport",
  music: "music",
  scouting: "scouting",
  association: "general",
};

/**
 * The variant of a club whose groups usually have a profile of this family
 * (the club's own choice, or its type's when the club was made). Without a
 * profile, or with a family that this version does not know: the product's own.
 */
export const variantOfFamily = (family: string | null | undefined): LookVariant =>
  family && Object.hasOwn(VARIANT_OF_FAMILY, family)
    ? VARIANT_OF_FAMILY[family as ProfileFamily]
    : "general";

/** The variant that follows from what the club does: the family of its activity profile. */
export const activityVariantOf = (club: {
  profileKey: string | null;
  family: string | null;
}): LookVariant =>
  variantOfFamily(
    club.family ?? (club.profileKey ? shippedProfile(club.profileKey)?.content.family : null),
  );

/** A variant that this version knows; null: none, or one of a later version's. */
export const knownVariant = (variant: string | null): LookVariant | null =>
  LOOK_VARIANTS.find((v) => v === variant) ?? null;

/** A look as the database has it (app.club_look, migration 0147). */
export interface StoredLook {
  variant: string | null;
  primaryColour: string | null;
  accentColour: string | null;
  profileKey: string | null;
  family: string | null;
}
/**
 * What a look is computed from: what the club chose, else the variant of what
 * it does.
 */
export const lookBaseOf = (stored: StoredLook): LookBase => ({
  variant: knownVariant(stored.variant) ?? activityVariantOf(stored),
  primaryColour: stored.primaryColour,
  accentColour: stored.accentColour,
});
