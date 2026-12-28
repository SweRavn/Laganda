// SPDX-License-Identifier: AGPL-3.0-only
// The clubs' looks and the pictures of their logos (P3.32, ADR 0092). In
// `public_pictures` the rows with purpose "logo" and "header" are this module's, the
// pictures of posts are the public pages'.
import { sql, type Tx } from "@laganda/db";
import { HEADER_STYLES, type HeaderStyle, z } from "@laganda/shared";

/** Which of the look's pictures: the purpose of its rows. */
export type LookPicture = "logo" | "header";
type PictureStatus = "uploading" | "processing" | "ready" | "failed";

const SizedPicture = z.object({ id: z.string(), width: z.number(), height: z.number() });
/** The answer of app.club_look (migrations 0147 and 0171). */
const RawLookSchema = z.object({
  /** As stored; null: none chosen. */
  variant: z.string().nullable(),
  primaryColour: z.string().nullable(),
  accentColour: z.string().nullable(),
  logo: SizedPicture.nullable(),
  headerStyle: z.enum(HEADER_STYLES).nullable(),
  /** As stored. */
  headerPattern: z.string().nullable(),
  headerPicture: SizedPicture.nullable(),
  profileKey: z.string().nullable(),
  family: z.string().nullable(),
});
export type RawClubLook = z.infer<typeof RawLookSchema>;

/** The answer of app.club_look_of, which comes with the clubs: the pictures without their sizes. */
const ListedPicture = z.object({ id: z.string() }).nullable();
const ListedLookSchema = RawLookSchema.extend({
  logo: ListedPicture,
  headerPicture: ListedPicture,
});
export const parseListedLook = (value: unknown): z.infer<typeof ListedLookSchema> =>
  ListedLookSchema.parse(value);

export const parseLook = (value: unknown): RawClubLook => RawLookSchema.parse(value);

export interface LookSettings {
  look: RawClubLook;
  /** What became of the newest upload that is not the logo (yet); null: there is none. */
  upload: PictureStatus | null;
  /** The same for the header's picture. */
  headerUpload: PictureStatus | null;
}

/** For the settings, in one statement; null: no such club. */
export async function lookSettings(tx: Tx, clubId: string): Promise<LookSettings | null> {
  const newest = (purpose: LookPicture) => sql`(SELECT p.status FROM public.public_pictures p
    WHERE p.club_id = ${clubId}::uuid AND p.purpose = ${purpose}
      AND NOT EXISTS (SELECT 1 FROM public.club_looks l
        WHERE l.club_id = p.club_id AND p.id IN (l.logo_picture_id, l.header_picture_id))
    ORDER BY p.created_at DESC, p.id DESC LIMIT 1)`;
  const { rows } = await tx.execute<{
    look: unknown;
    upload: PictureStatus | null;
    header_upload: PictureStatus | null;
  }>(sql`
    SELECT app.club_look(${clubId}::uuid) AS look, ${newest("logo")} AS upload,
      ${newest("header")} AS header_upload`);
  const row = rows[0];
  return row?.look
    ? { look: parseLook(row.look), upload: row.upload, headerUpload: row.header_upload }
    : null;
}

export interface LookRow {
  id: string;
  variant: string | null;
  primaryColour: string | null;
  accentColour: string | null;
  logoPictureId: string | null;
  headerStyle: HeaderStyle | null;
  headerPattern: string | null;
  headerPictureId: string | null;
}

/** The club's own look, made (empty) the first time it is changed. */
export async function lockLook(tx: Tx, clubId: string): Promise<LookRow> {
  const look = await lockedLook(tx, clubId);
  if (look) return look;
  await tx.execute(sql`
    INSERT INTO public.club_looks (club_id) VALUES (${clubId}) ON CONFLICT (club_id) DO NOTHING`);
  return (await lockedLook(tx, clubId))!;
}
async function lockedLook(tx: Tx, clubId: string): Promise<LookRow | undefined> {
  const { rows } = await tx.execute<LookRow & Record<string, unknown>>(sql`
    SELECT id, variant, primary_colour AS "primaryColour", accent_colour AS "accentColour",
      logo_picture_id AS "logoPictureId", header_style AS "headerStyle",
      header_pattern AS "headerPattern", header_picture_id AS "headerPictureId"
    FROM public.club_looks WHERE club_id = ${clubId} FOR UPDATE`);
  return rows[0];
}

export async function updateLook(tx: Tx, look: Omit<LookRow, "logoPictureId">): Promise<void> {
  await tx.execute(sql`
    UPDATE public.club_looks SET variant = ${look.variant}, primary_colour = ${look.primaryColour},
      accent_colour = ${look.accentColour}, header_style = ${look.headerStyle},
      header_pattern = ${look.headerPattern}, header_picture_id = ${look.headerPictureId}
    WHERE id = ${look.id}`);
}

/** What the look had; null: there was none. */
export async function deleteLook(tx: Tx, clubId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    DELETE FROM public.club_looks WHERE club_id = ${clubId} RETURNING id`);
  return rows.length > 0;
}

export async function clearPicture(tx: Tx, clubId: string, purpose: LookPicture): Promise<void> {
  const column = sql.identifier(`${purpose}_picture_id`);
  await tx.execute(sql`
    UPDATE public.club_looks SET ${column} = NULL
    WHERE club_id = ${clubId} AND ${column} IS NOT NULL`);
}

// --- The pictures of the logo and the header -------------------------------------------------------------

export async function uploadsSince(
  tx: Tx,
  clubId: string,
  purpose: LookPicture,
  since: Date,
): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.public_pictures
    WHERE club_id = ${clubId} AND purpose = ${purpose} AND created_at > ${since}`);
  return rows[0]!.n;
}

export async function insertPicture(
  tx: Tx,
  row: {
    id: string;
    clubId: string;
    purpose: LookPicture;
    contentType: string;
    size: number;
    uploadedBy: string;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.public_pictures (id, club_id, purpose, content_type, size, recognisable,
      uploaded_by_person_id)
    VALUES (${row.id}, ${row.clubId}, ${row.purpose}, ${row.contentType}, ${row.size},
      ${row.purpose === "header" ? "nobody" : null}, ${row.uploadedBy})`);
}

/** The picture's status, locked. */
export async function lockPicture(
  tx: Tx,
  clubId: string,
  purpose: LookPicture,
  id: string,
): Promise<PictureStatus | null> {
  const { rows } = await tx.execute<{ status: PictureStatus }>(sql`
    SELECT status FROM public.public_pictures
    WHERE id = ${id} AND club_id = ${clubId} AND purpose = ${purpose} FOR UPDATE`);
  return rows[0]?.status ?? null;
}

export async function markProcessing(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.public_pictures SET status = 'processing' WHERE id = ${id}`);
}

/** Every picture of the club's logo or header, also unfinished ones; their IDs. */
export async function deletePictures(
  tx: Tx,
  clubId: string,
  purposes: readonly LookPicture[],
): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    DELETE FROM public.public_pictures WHERE club_id = ${clubId}
      AND purpose IN (${sql.join(
        purposes.map((p) => sql`${p}`),
        sql`, `,
      )}) RETURNING id`);
  return rows.map((r) => r.id);
}
