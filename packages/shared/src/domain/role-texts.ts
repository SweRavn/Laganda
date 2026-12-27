// SPDX-License-Identifier: AGPL-3.0-only
// What a club calls a role, per language (ADR 0046). A file of its own: the
// responses that show roles and the roles' own schemas both need it.
import { z } from "../zod.ts";

/** A text per language (sv, en, nb); at least one language. */
export const RoleTextsSchema = z
  .object({
    sv: z.string().trim().min(1).max(60).optional(),
    en: z.string().trim().min(1).max(60).optional(),
    nb: z.string().trim().min(1).max(60).optional(),
  })
  .openapi("RoleTexts");
export type RoleTexts = z.infer<typeof RoleTextsSchema>;

/**
 * The club's own names of a list of roles, in the list's order; null where it
 * has none (the built-in name applies). Left out when it has named none
 * (P3.33), and by older servers.
 */
export const OwnRoleNamesSchema = z.array(RoleTextsSchema.nullable()).optional();
