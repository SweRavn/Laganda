// SPDX-License-Identifier: AGPL-3.0-only
// Pictures in the texts of governing documents and minutes (P3.28 part C,
// migration 0245): whose text has each, and the uploads on their way there.

import { sql, type Tx } from "@laganda/db";
import type { TextPicture } from "@laganda/shared";

const ids = (list: readonly string[]) => sql`${`{${list.join(",")}}`}::uuid[]`;

/** Whose text it is: a governing document's versions, or a meeting's items. */
export type PictureOwner = { kind: "document" | "activity" | "event"; id: string };

const COLUMN = { document: "document_id", activity: "activity_id", event: "event_id" } as const;
const column = (owner: PictureOwner) => sql.raw(COLUMN[owner.kind]);

export type PictureRow = Omit<TextPicture, "images">;

/** Of these, the owner's own: by its index, and only asked for a text that has some. */
export async function picturesOf(
  tx: Tx,
  owner: PictureOwner,
  pictureIds: readonly string[],
): Promise<PictureRow[]> {
  const { rows } = await tx.execute<PictureRow & Record<string, unknown>>(sql`
    SELECT id, status, width, height FROM public.document_pictures
    WHERE ${column(owner)} = ${owner.id}::uuid AND id = ANY (${ids(pictureIds)})`);
  return rows;
}

/**
 * The text has these pictures from now on: the owner's own, those of the
 * meeting it is put together from, and new ones that the writer uploaded in
 * the club. Returns how many of them it may have; only what changes is written.
 */
export async function usePictures(
  tx: Tx,
  input: {
    clubId: string;
    owner: PictureOwner;
    /** Whose uploads; the minutes' pictures are in the meeting's text already. */
    me: string;
    meeting?: PictureOwner | undefined;
    pictureIds: readonly string[];
  },
): Promise<number> {
  const { owner, meeting } = input;
  const { rows } = await tx.execute<{ id: string; kept: boolean }>(sql`
    SELECT p.id, coalesce(p.${column(owner)} = ${owner.id}::uuid, false)
      AND p.unused_since IS NULL AS kept
    FROM public.document_pictures p
    WHERE p.id = ANY (${ids(input.pictureIds)}) AND p.club_id = ${input.clubId}::uuid
      AND (p.${column(owner)} = ${owner.id}::uuid
        OR (num_nonnulls(p.document_id, p.activity_id, p.event_id) = 0
          AND p.uploaded_by_person_id = ${input.me}::uuid AND p.status IN ('processing', 'ready'))
        ${
          meeting
            ? // Minutes that were deleted have let theirs go.
              sql`OR (p.${column(meeting)} = ${meeting.id}::uuid AND NOT EXISTS (
                SELECT 1 FROM public.documents d
                WHERE d.id = p.document_id AND d.deleted_at IS NULL))`
            : sql``
        })
    FOR UPDATE OF p`);
  const taken = rows.filter((r) => !r.kept).map((r) => r.id);
  if (taken.length > 0) {
    await tx.execute(sql`
      UPDATE public.document_pictures SET ${column(owner)} = ${owner.id}::uuid, unused_since = NULL
      WHERE id = ANY (${ids(taken)})`);
  }
  return rows.length;
}

/**
 * Those that no text of its owners has any longer: deleted by the worker
 * after a day, unless one comes back. What a version has is kept with it.
 */
export async function letGoUnused(tx: Tx, pictureIds: readonly string[]): Promise<void> {
  await tx.execute(sql`
    UPDATE public.document_pictures SET unused_since = now()
    WHERE id = ANY (${ids(pictureIds)}) AND unused_since IS NULL
      AND NOT app.document_picture_used(id)`);
}

export async function uploadsSince(tx: Tx, me: string, since: Date): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.document_pictures
    WHERE uploaded_by_person_id = ${me}::uuid AND created_at >= ${since.toISOString()}::timestamptz`);
  return rows[0]!.n;
}

export async function insertPicture(
  tx: Tx,
  p: { id: string; clubId: string; contentType: string; size: number; uploadedBy: string },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.document_pictures (id, club_id, content_type, size, uploaded_by_person_id)
    VALUES (${p.id}, ${p.clubId}, ${p.contentType}, ${p.size}, ${p.uploadedBy})`);
}

/** The state of one's own upload, held until the transaction ends. */
export async function lockUpload(
  tx: Tx,
  clubId: string,
  me: string,
  pictureId: string,
): Promise<TextPicture["status"] | undefined> {
  const { rows } = await tx.execute<{ status: TextPicture["status"] }>(sql`
    SELECT status FROM public.document_pictures
    WHERE id = ${pictureId}::uuid AND club_id = ${clubId}::uuid
      AND uploaded_by_person_id = ${me}::uuid FOR UPDATE`);
  return rows[0]?.status;
}

export async function markProcessing(tx: Tx, pictureId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.document_pictures SET status = 'processing' WHERE id = ${pictureId}::uuid`);
}
