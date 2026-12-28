// SPDX-License-Identifier: AGPL-3.0-only
// A club's look (P3.32, ADR 0092).

import { PICTURE_CONTENT_TYPES, PICTURE_MAX_BYTES } from "../domain/pictures.ts";
import { HEX_COLOUR } from "../public-pages/colours.ts";
import { z } from "../zod.ts";
import { LOOK_ADJUSTMENTS } from "./colours.ts";
import { LOOK_VARIANTS } from "./drawings.ts";
import { HEADER_STYLES } from "./header.ts";
import { HEADER_PATTERNS } from "./patterns.ts";

const colour = z.string().regex(HEX_COLOUR);

/**
 * What a page needs to look like the club: with the clubs a person has, so
 * that no page asks for it. The colours are as chosen; `lookTheme` computes
 * what is shown.
 */
export const ClubLookSchema = z
  .object({
    variant: z.enum(LOOK_VARIANTS),
    /** The club's own colours; null: the variant's. */
    primaryColour: colour.nullable(),
    accentColour: colour.nullable(),
    /** The same address all day (pre-signed); null: no logo. */
    logo: z.object({ id: z.uuid(), small: z.url(), large: z.url() }).nullable(),
    /** The header (part B); all three are absent from older servers. */
    headerStyle: z.enum(HEADER_STYLES).optional(),
    /** Behind the header's text: a ready-made pattern or the club's own picture, never both. */
    headerPattern: z.enum(HEADER_PATTERNS).nullable().optional(),
    headerPicture: z.object({ id: z.uuid(), small: z.url(), large: z.url() }).nullable().optional(),
  })
  .openapi("ClubLook");
export type ClubLook = z.infer<typeof ClubLookSchema>;

/** GET, PUT and DELETE /clubs/{clubId}/look. */
export const ClubLookSettingsSchema = z
  .object({
    clubId: z.uuid(),
    look: ClubLookSchema,
    /** The variant the club has chosen; null: the one that follows from its activity. */
    chosenVariant: z.enum(LOOK_VARIANTS).nullable(),
    /** The variant that follows from the club's activity profile. */
    activityVariant: z.enum(LOOK_VARIANTS),
    /** Which of the club's own colours are shown darker or lighter than chosen, and in which theme. */
    adjusted: z.array(z.enum(LOOK_ADJUSTMENTS)),
    /** The latest upload that is not the logo (yet). */
    logoUpload: z.enum(["uploading", "processing", "failed"]).nullable(),
    /** The same for the header's picture. */
    headerUpload: z.enum(["uploading", "processing", "failed"]).nullable().default(null),
  })
  .openapi("ClubLookSettings");
export type ClubLookSettings = z.infer<typeof ClubLookSettingsSchema>;

const given = z.string().trim().toLowerCase().regex(HEX_COLOUR);
/**
 * What is left out is as before. The logo and the header's picture have their
 * own endpoints; choosing a pattern, or none (null), takes the picture away.
 */
export const PutClubLookSchema = z
  .object({
    variant: z.enum(LOOK_VARIANTS).nullable(),
    primaryColour: given.nullable(),
    accentColour: given.nullable(),
    headerStyle: z.enum(HEADER_STYLES),
    headerPattern: z.enum(HEADER_PATTERNS).nullable(),
  })
  .partial()
  .strict()
  .refine((body) => !(body.primaryColour === null && body.accentColour), {
    message: "a second colour needs a first",
    path: ["primaryColour"],
  })
  .openapi("PutClubLook");
export type PutClubLookInput = z.input<typeof PutClubLookSchema>;

export const ClubLogoParamsSchema = z.object({ clubId: z.uuid(), pictureId: z.uuid() });
export const StartClubLogoUploadSchema = z
  .object({
    contentType: z.enum(PICTURE_CONTENT_TYPES),
    size: z.number().int().min(1).max(PICTURE_MAX_BYTES),
  })
  .strict()
  .openapi("StartClubLogoUpload");
export type StartClubLogoUploadInput = z.input<typeof StartClubLogoUploadSchema>;
/**
 * A picture for the header: nobody can be recognised in it, which whoever
 * uploads it says. A consent can be taken back, and nothing here could tell
 * whose picture to remove then (ADR 0092).
 */
export const StartClubHeaderUploadSchema = StartClubLogoUploadSchema.extend({
  nobodyRecognisable: z.literal(true),
})
  .strict()
  .openapi("StartClubHeaderUpload");
export type StartClubHeaderUploadInput = z.input<typeof StartClubHeaderUploadSchema>;
export const ClubLogoUploadSchema = z
  .object({
    pictureId: z.uuid(),
    uploadUrl: z.string(),
    headers: z.record(z.string(), z.string()),
    uploadExpiresAt: z.iso.datetime(),
  })
  .openapi("ClubLogoUpload");
