// SPDX-License-Identifier: AGPL-3.0-only
// Who may start a club in this installation (ADR 0018): an operator with
// `clubs` chooses in the console, and that counts before CLUB_CREATION in
// `.env`, as for the installation's functions (ADR 0107).
import { z } from "../zod.ts";

export const CLUB_CREATION_MODES = ["open", "approval", "operators_only"] as const;
export type ClubCreationMode = (typeof CLUB_CREATION_MODES)[number];

/**
 * What starting a club does for one person: it is created, an operator is
 * asked, or neither; `too_young` is for those who could if they were older.
 */
export const CLUB_CREATION_ANSWERS = ["create", "request", "not_allowed", "too_young"] as const;
export type ClubCreationAnswer = (typeof CLUB_CREATION_ANSWERS)[number];

/** `env`: as in `.env`, also where nobody has chosen anything. */
export const CLUB_CREATION_CHOICES = ["env", ...CLUB_CREATION_MODES] as const;
export type ClubCreationChoice = (typeof CLUB_CREATION_CHOICES)[number];

/**
 * From what age one may start a club or ask for one: whoever does becomes its
 * administrator and answers for the members' data. The operators choose; 18
 * until they do. 13 is as low as an account of one's own goes.
 */
export const CLUB_CREATION_AGES = [13, 15, 16, 18] as const;
export type ClubCreationAge = (typeof CLUB_CREATION_AGES)[number];
export const CLUB_CREATION_DEFAULT_AGE: ClubCreationAge = 18;
const age = z.union([z.literal(13), z.literal(15), z.literal(16), z.literal(18)]);

/** What the operators have chosen in the console. */
export interface ClubCreationSetting {
  choice: ClubCreationChoice;
  minimumAge: ClubCreationAge;
}

/** The Valkey channel that says that the choice has changed; the message says which process did. */
export const CLUB_CREATION_CHANGED_CHANNEL = "club-creation:changed";

export const SetOpsClubCreationSchema = z
  .object({ choice: z.enum(CLUB_CREATION_CHOICES).optional(), minimumAge: age.optional() })
  .strict()
  .refine((d) => d.choice !== undefined || d.minimumAge !== undefined, "nothing_to_change")
  .openapi("SetOpsClubCreation");
export type SetOpsClubCreationInput = z.infer<typeof SetOpsClubCreationSchema>;

export const OpsClubCreationSchema = z
  .object({
    /** What counts now. */
    mode: z.enum(CLUB_CREATION_MODES),
    choice: z.enum(CLUB_CREATION_CHOICES),
    /** What `.env` says, or the default of its DEPLOYMENT_MODE. */
    env: z.enum(CLUB_CREATION_MODES),
    minimumAge: age,
    /** The last choice in the console; null where nobody has made one. */
    changedAt: z.iso.datetime().nullable(),
    /** An operator's name in the console; null without one. */
    changedBy: z.string().nullable(),
  })
  .openapi("OpsClubCreation");
export type OpsClubCreation = z.infer<typeof OpsClubCreationSchema>;
