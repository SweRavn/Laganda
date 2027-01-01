// SPDX-License-Identifier: AGPL-3.0-only
// Pictures in announcements' texts (P3.28 part B, ADR 0088):
// - announcements:process_picture (outbox: a picture was uploaded): checks it
//   and makes its images (content-pictures.ts); the upload is deleted either way.
// - announcements:delete_picture_objects (outbox: a picture was deleted, by
//   itself or with its announcement).
// - announcements:cleanup_pictures (nightly): deletes the pictures that no
//   text has had for a day (never saved in one, or taken out of it).
// IDs only in logs; never images.

import { type Database, type OutboxHandler, sql } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import {
  announcementPictureObjectKey,
  announcementPictureUploadKey,
  DOMAIN_EVENTS,
  TEXT_PICTURE_SIZES,
  type TextPictureSize,
  z,
} from "@laganda/shared";
import type { Task } from "graphile-worker";

import { processContentPicture } from "../content-pictures.ts";

interface Deps {
  db: Database;
  storage: ObjectStorage | null;
  scanner: VirusScanner | null;
}

export function announcementPicturesHandler(): OutboxHandler {
  return {
    name: "announcement-pictures",
    types: ["announcement.picture.uploaded", "announcement.picture.deleted"],
    async handle(event, tx) {
      const uploaded = event.type === "announcement.picture.uploaded";
      const payload = DOMAIN_EVENTS[
        uploaded ? "announcement.picture.uploaded" : "announcement.picture.deleted"
      ].parse(event.payload);
      const task = uploaded
        ? "announcements:process_picture"
        : "announcements:delete_picture_objects";
      await tx.execute(sql`
        SELECT graphile_worker.add_job(${task}, ${JSON.stringify(payload)}::json,
          job_key := ${`${task}:${payload.pictureId}`}, max_attempts := 10)`);
    },
  };
}

const ProcessPayload = z.object({ clubId: z.uuid(), pictureId: z.uuid() });
export type AnnouncementPictureOutcome = "ready" | "infected" | "failed" | "skipped";

/** Processes one uploaded picture; "skipped" if it is not waiting (any more). */
export async function processAnnouncementPicture(
  { db, storage, scanner }: Deps,
  { clubId, pictureId }: z.infer<typeof ProcessPayload>,
): Promise<AnnouncementPictureOutcome> {
  const job = "announcements:process_picture";
  const { rows } = await db.withSystem(job, { clubId }, (tx) =>
    tx.execute<{ content_type: string; size: number }>(sql`
      SELECT content_type, size FROM public.announcement_pictures
      WHERE id = ${pictureId}::uuid AND status = 'processing'`),
  );
  const row = rows[0];
  if (!row) return "skipped";
  if (!storage) throw new Error(`${job} needs object storage (S3_*)`);
  const uploadKey = announcementPictureUploadKey(pictureId);
  const outcome = await processContentPicture(
    { storage, scanner },
    {
      upload: { key: uploadKey, contentType: row.content_type, size: row.size },
      variants: TEXT_PICTURE_SIZES,
      keyOf: (size) => announcementPictureObjectKey(pictureId, size),
    },
  );
  const { rows: saved } = await db.withSystem(job, { clubId }, (tx) =>
    tx.execute(
      outcome.result === "ready"
        ? sql`
            UPDATE public.announcement_pictures
            SET status = 'ready', width = ${outcome.width}, height = ${outcome.height}
            WHERE id = ${pictureId}::uuid AND status = 'processing' RETURNING id`
        : sql`
            UPDATE public.announcement_pictures SET status = 'failed'
            WHERE id = ${pictureId}::uuid AND status = 'processing' RETURNING id`,
    ),
  );
  if (saved.length === 0) {
    // Deleted meanwhile: its images and the upload go too.
    await deleteAnnouncementPictureObjects(storage, pictureId);
    return "skipped";
  }
  await storage.deleteObject(uploadKey);
  return outcome.result;
}

export function processAnnouncementPictureTask(deps: Deps): Task {
  return async (payload, helpers) => {
    const input = ProcessPayload.parse(payload);
    const outcome = await processAnnouncementPicture(deps, input);
    helpers.logger.info("announcement picture processed", { pictureId: input.pictureId, outcome });
  };
}

/** Deletes the images of a deleted picture (and an upload left behind). */
export async function deleteAnnouncementPictureObjects(
  storage: ObjectStorage | null,
  pictureId: string,
): Promise<void> {
  if (!storage) return;
  for (const size of Object.keys(TEXT_PICTURE_SIZES) as TextPictureSize[])
    await storage.deleteObject(announcementPictureObjectKey(pictureId, size));
  await storage.deleteObject(announcementPictureUploadKey(pictureId));
}

const DeletePayload = z.object({ pictureId: z.uuid() });
export function deleteAnnouncementPictureObjectsTask(storage: ObjectStorage | null): Task {
  return async (payload, helpers) => {
    const { pictureId } = DeletePayload.parse(payload);
    await deleteAnnouncementPictureObjects(storage, pictureId);
    helpers.logger.info("announcement picture's images deleted", { pictureId });
  };
}

const UNUSED_KEPT = "1 day";
const CLEANUP_BATCH = 500;

/** Deletes pictures that no text has had for a day. Returns how many. */
export async function cleanupAnnouncementPictures(db: Database): Promise<number> {
  const job = "announcements:cleanup_pictures";
  const { rows: clubs } = await db.withSystem(job, {}, (tx) =>
    tx.execute<{ id: string }>(sql`SELECT id FROM public.clubs`),
  );
  let deleted = 0;
  for (const { id: clubId } of clubs) {
    const { rows } = await db.withSystem(job, { clubId }, (tx) =>
      // The table's trigger tells of each, so that its images go too.
      tx.execute(sql`
        DELETE FROM public.announcement_pictures
        WHERE unused_since < now() - ${UNUSED_KEPT}::interval AND id IN (
          SELECT id FROM public.announcement_pictures
          WHERE club_id = ${clubId}::uuid AND unused_since < now() - ${UNUSED_KEPT}::interval
          ORDER BY unused_since LIMIT ${CLEANUP_BATCH})
        RETURNING id`),
    );
    deleted += rows.length;
  }
  return deleted;
}

export function cleanupAnnouncementPicturesTask(db: Database): Task {
  return async (_payload, helpers) => {
    const deleted = await cleanupAnnouncementPictures(db);
    if (deleted > 0)
      helpers.logger.info("unused announcement pictures deleted", { pictures: deleted });
  };
}
