// SPDX-License-Identifier: AGPL-3.0-only
// Pictures in governing documents and minutes (P3.28 part C, ADR 0088):
// - documents:process_picture (outbox: a picture was uploaded): checks it and
//   makes its images (content-pictures.ts); the upload is deleted either way.
// - documents:delete_picture_objects (outbox: a picture was deleted).
// - documents:cleanup_pictures (nightly): deletes the pictures that no text
//   has had for a day. Asked of the texts themselves, so that what a version
//   shows is there for as long as the version is.
// IDs only in logs; never images.

import { type Database, type OutboxHandler, sql } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import {
  documentPictureObjectKey,
  documentPictureUploadKey,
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

export function documentPicturesHandler(): OutboxHandler {
  return {
    name: "document-pictures",
    types: ["document.picture.uploaded", "document.picture.deleted"],
    async handle(event, tx) {
      const uploaded = event.type === "document.picture.uploaded";
      const payload = DOMAIN_EVENTS[
        uploaded ? "document.picture.uploaded" : "document.picture.deleted"
      ].parse(event.payload);
      const task = uploaded ? "documents:process_picture" : "documents:delete_picture_objects";
      await tx.execute(sql`
        SELECT graphile_worker.add_job(${task}, ${JSON.stringify(payload)}::json,
          job_key := ${`${task}:${payload.pictureId}`}, max_attempts := 10)`);
    },
  };
}

const ProcessPayload = z.object({ clubId: z.uuid(), pictureId: z.uuid() });
export type DocumentPictureOutcome = "ready" | "infected" | "failed" | "skipped";

/** Processes one uploaded picture; "skipped" if it is not waiting (any more). */
export async function processDocumentPicture(
  { db, storage, scanner }: Deps,
  { clubId, pictureId }: z.infer<typeof ProcessPayload>,
): Promise<DocumentPictureOutcome> {
  const job = "documents:process_picture";
  const { rows } = await db.withSystem(job, { clubId }, (tx) =>
    tx.execute<{ content_type: string; size: number }>(sql`
      SELECT content_type, size FROM public.document_pictures
      WHERE id = ${pictureId}::uuid AND status = 'processing'`),
  );
  const row = rows[0];
  if (!row) return "skipped";
  if (!storage) throw new Error(`${job} needs object storage (S3_*)`);
  const uploadKey = documentPictureUploadKey(pictureId);
  const outcome = await processContentPicture(
    { storage, scanner },
    {
      upload: { key: uploadKey, contentType: row.content_type, size: row.size },
      variants: TEXT_PICTURE_SIZES,
      keyOf: (size) => documentPictureObjectKey(pictureId, size),
    },
  );
  const { rows: saved } = await db.withSystem(job, { clubId }, (tx) =>
    tx.execute(
      outcome.result === "ready"
        ? sql`
            UPDATE public.document_pictures
            SET status = 'ready', width = ${outcome.width}, height = ${outcome.height}
            WHERE id = ${pictureId}::uuid AND status = 'processing' RETURNING id`
        : sql`
            UPDATE public.document_pictures SET status = 'failed'
            WHERE id = ${pictureId}::uuid AND status = 'processing' RETURNING id`,
    ),
  );
  if (saved.length === 0) {
    // Deleted meanwhile: its images and the upload go too.
    await deleteDocumentPictureObjects(storage, pictureId);
    return "skipped";
  }
  await storage.deleteObject(uploadKey);
  return outcome.result;
}

export function processDocumentPictureTask(deps: Deps): Task {
  return async (payload, helpers) => {
    const input = ProcessPayload.parse(payload);
    const outcome = await processDocumentPicture(deps, input);
    helpers.logger.info("document picture processed", { pictureId: input.pictureId, outcome });
  };
}

/** Deletes the images of a deleted picture (and an upload left behind). */
export async function deleteDocumentPictureObjects(
  storage: ObjectStorage | null,
  pictureId: string,
): Promise<void> {
  if (!storage) return;
  for (const size of Object.keys(TEXT_PICTURE_SIZES) as TextPictureSize[])
    await storage.deleteObject(documentPictureObjectKey(pictureId, size));
  await storage.deleteObject(documentPictureUploadKey(pictureId));
}

const DeletePayload = z.object({ pictureId: z.uuid() });
export function deleteDocumentPictureObjectsTask(storage: ObjectStorage | null): Task {
  return async (payload, helpers) => {
    const { pictureId } = DeletePayload.parse(payload);
    await deleteDocumentPictureObjects(storage, pictureId);
    helpers.logger.info("document picture's images deleted", { pictureId });
  };
}

const UNUSED_KEPT = "1 day";
const CLEANUP_BATCH = 500;

/** Deletes pictures that no text has had for a day. Returns how many. */
export async function cleanupDocumentPictures(db: Database): Promise<number> {
  const job = "documents:cleanup_pictures";
  const { rows: clubs } = await db.withSystem(job, {}, (tx) =>
    tx.execute<{ id: string }>(sql`SELECT id FROM public.clubs`),
  );
  let deleted = 0;
  for (const { id: clubId } of clubs) {
    deleted += await db.withSystem(job, { clubId }, async (tx) => {
      // Held, so that a text that is saved with one meanwhile waits and then finds it gone.
      const { rows } = await tx.execute<{ id: string }>(sql`
        SELECT id FROM public.document_pictures
        WHERE club_id = ${clubId}::uuid AND unused_since < now() - ${UNUSED_KEPT}::interval
        ORDER BY unused_since LIMIT ${CLEANUP_BATCH} FOR UPDATE SKIP LOCKED`);
      if (rows.length === 0) return 0;
      const ids = `{${rows.map((r) => r.id).join(",")}}`;
      // A document that went, whose meeting still has it (or the other way round).
      await tx.execute(sql`
        UPDATE public.document_pictures SET unused_since = NULL
        WHERE id = ANY (${ids}::uuid[]) AND app.document_picture_used(id)`);
      // The table's trigger tells of each, so that its images go too.
      const gone = await tx.execute(sql`
        DELETE FROM public.document_pictures
        WHERE id = ANY (${ids}::uuid[]) AND unused_since IS NOT NULL RETURNING id`);
      return gone.rows.length;
    });
  }
  return deleted;
}

export function cleanupDocumentPicturesTask(db: Database): Task {
  return async (_payload, helpers) => {
    const deleted = await cleanupDocumentPictures(db);
    if (deleted > 0) helpers.logger.info("unused document pictures deleted", { pictures: deleted });
  };
}
