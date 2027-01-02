// SPDX-License-Identifier: AGPL-3.0-only
// Who may start a club in this installation (ADR 0018): an operator with
// `clubs` chooses in the console, and that counts before CLUB_CREATION in
// `.env`, as for the installation's functions (ADR 0107).
import { z } from "../zod.ts";

export const CLUB_CREATION_MODES = ["open", "approval", "operators_only"] as const;
export type ClubCreationMode = (typeof CLUB_CREATION_MODES)[number];

/** What starting a club does for one person: it is created, an operator is asked, or neither. */
export const CLUB_CREATION_ANSWERS = ["create", "request", "not_allowed"] as const;
export type ClubCreationAnswer = (typeof CLUB_CREATION_ANSWERS)[number];

/** `env`: as in `.env`, also where nobody has chosen anything. */
export const CLUB_CREATION_CHOICES = ["env", ...CLUB_CREATION_MODES] as const;
export type ClubCreationChoice = (typeof CLUB_CREATION_CHOICES)[number];

/** The Valkey channel that says that the choice has changed; the message says which process did. */
export const CLUB_CREATION_CHANGED_CHANNEL = "club-creation:changed";

export const SetOpsClubCreationSchema = z
  .object({ choice: z.enum(CLUB_CREATION_CHOICES) })
  .strict()
  .openapi("SetOpsClubCreation");
export type SetOpsClubCreationInput = z.infer<typeof SetOpsClubCreationSchema>;

export const OpsClubCreationSchema = z
  .object({
    /** What counts now. */
    mode: z.enum(CLUB_CREATION_MODES),
    choice: z.enum(CLUB_CREATION_CHOICES),
    /** What `.env` says, or the default of its DEPLOYMENT_MODE. */
    env: z.enum(CLUB_CREATION_MODES),
    /** The last choice in the console; null where nobody has made one. */
    changedAt: z.iso.datetime().nullable(),
    /** An operator's name in the console; null without one. */
    changedBy: z.string().nullable(),
  })
  .openapi("OpsClubCreation");
export type OpsClubCreation = z.infer<typeof OpsClubCreationSchema>;
