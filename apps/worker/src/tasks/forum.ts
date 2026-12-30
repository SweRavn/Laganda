// SPDX-License-Identifier: AGPL-3.0-only
// The forum (P3.42 part B, docs/dpia-forum.md section 6):
// - forum:process_picture (outbox: a picture was uploaded): checks it and
//   makes its images (content-pictures.ts); the upload is deleted either way.
// - forum:delete_picture_objects (outbox: a post or an upload was deleted).
// - forum:retention (nightly): questions without a new post for three years,
//   reports and decisions a year after they were closed, and pictures that
//   were uploaded and never sent. Everything through indexes, in batches.
//   For forums on other subjects (part C1) also unanswered requests,
//   invitations and questions to moderate.
// - forum:memberships (nightly): members of such a forum who have left the
//   club they were there from are members no more.
// - forum:waiting (hourly): what the moderators of a forum on another subject
//   have left for three days, or that nobody is left to look at, comes to the
//   operators.
// IDs only in logs; never images or texts.

import { type Database, outbox, type OutboxHandler, sql } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import {
  DOMAIN_EVENTS,
  FORUM_PICTURE_SIZES,
  forumPictureObjectKey,
  type ForumPictureSize,
  forumPictureUploadKey,
  z,
} from "@laganda/shared";
import type { Task } from "graphile-worker";

import { processContentPicture } from "../content-pictures.ts";

interface Deps {
  db: Database;
  storage: ObjectStorage | null;
  scanner: VirusScanner | null;
}
const PicturePayload = z.object({ pictureId: z.uuid() });

export function forumPicturesHandler(): OutboxHandler {
  return {
    name: "forum-pictures",
    types: ["forum.picture.uploaded", "forum.picture.deleted"],
    async handle(event, tx) {
      const uploaded = event.type === "forum.picture.uploaded";
      const payload = DOMAIN_EVENTS[
        uploaded ? "forum.picture.uploaded" : "forum.picture.deleted"
      ].parse(event.payload);
      const task = uploaded ? "forum:process_picture" : "forum:delete_picture_objects";
      await tx.execute(sql`
        SELECT graphile_worker.add_job(${task}, ${JSON.stringify(payload)}::json,
          job_key := ${`${task}:${payload.pictureId}`}, max_attempts := 10)`);
    },
  };
}

export type ForumPictureOutcome = "ready" | "infected" | "failed" | "skipped";

/** Processes one uploaded picture; "skipped" if it is not waiting (any more). */
export async function processForumPicture(
  { db, storage, scanner }: Deps,
  pictureId: string,
): Promise<ForumPictureOutcome> {
  const job = "forum:process_picture";
  const { rows } = await db.withSystem(job, {}, (tx) =>
    tx.execute<{ content_type: string; size: number }>(sql`
      SELECT content_type, size FROM public.forum_pictures
      WHERE id = ${pictureId}::uuid AND status = 'processing'`),
  );
  const row = rows[0];
  if (!row) return "skipped";
  if (!storage) throw new Error(`${job} needs object storage (S3_*)`);
  const uploadKey = forumPictureUploadKey(pictureId);
  const outcome = await processContentPicture(
    { storage, scanner },
    {
      upload: { key: uploadKey, contentType: row.content_type, size: row.size },
      variants: FORUM_PICTURE_SIZES,
      keyOf: (size) => forumPictureObjectKey(pictureId, size),
    },
  );
  const { rows: saved } = await db.withSystem(job, {}, (tx) =>
    tx.execute(
      outcome.result === "ready"
        ? sql`
            UPDATE public.forum_pictures
            SET status = 'ready', width = ${outcome.width}, height = ${outcome.height}
            WHERE id = ${pictureId}::uuid AND status = 'processing' RETURNING id`
        : sql`
            UPDATE public.forum_pictures SET status = 'failed'
            WHERE id = ${pictureId}::uuid AND status = 'processing' RETURNING id`,
    ),
  );
  if (saved.length === 0) {
    // Deleted meanwhile: its images and the upload go too.
    await deleteForumPictureObjects(storage, pictureId);
    return "skipped";
  }
  await storage.deleteObject(uploadKey);
  return outcome.result;
}

export function processForumPictureTask(deps: Deps): Task {
  return async (payload, helpers) => {
    const { pictureId } = PicturePayload.parse(payload);
    const outcome = await processForumPicture(deps, pictureId);
    helpers.logger.info("forum picture processed", { pictureId, outcome });
  };
}

/** Deletes the images of a deleted picture (and an upload left behind). */
export async function deleteForumPictureObjects(
  storage: ObjectStorage | null,
  pictureId: string,
): Promise<void> {
  if (!storage) return;
  for (const size of Object.keys(FORUM_PICTURE_SIZES) as ForumPictureSize[])
    await storage.deleteObject(forumPictureObjectKey(pictureId, size));
  await storage.deleteObject(forumPictureUploadKey(pictureId));
}

export function deleteForumPictureObjectsTask(storage: ObjectStorage | null): Task {
  return async (payload) => {
    await deleteForumPictureObjects(storage, PicturePayload.parse(payload).pictureId);
  };
}

const BATCH = 500;

/** Deletes what is past its time; returns how many rows. */
export async function cleanUpForums(db: Database, batch = BATCH): Promise<number> {
  let deleted = 0;
  for (;;) {
    const { rows } = await db.withSystem("forum:retention", {}, (tx) =>
      tx.execute<{ n: number }>(sql`SELECT app.clean_up_forums(${batch}) AS n`),
    );
    const n = rows[0]!.n;
    deleted += n;
    if (n === 0) return deleted;
  }
}

/** Ends the memberships of those who have left the club; returns how many. */
export async function endForumMemberships(db: Database, batch = BATCH): Promise<number> {
  let all = 0;
  for (let after: string | null = null; ;) {
    const { rows } = await db.withSystem("forum:memberships", {}, (tx) =>
      tx.execute<{ next_id: string | null; ended: number }>(
        sql`SELECT next_id, ended FROM app.end_forum_memberships(${after}::uuid, ${batch})`,
      ),
    );
    const { next_id, ended } = rows[0]!;
    all += ended;
    if (next_id === null) return all;
    after = next_id;
  }
}

/** Brings what has waited too long to the operators; returns in how many forums. */
export async function raiseForumWaiting(db: Database, batch = BATCH): Promise<number> {
  return db.withSystem("forum:waiting", {}, async (tx) => {
    const { rows } = await tx.execute<{ forum_id: string }>(
      sql`SELECT forum_id FROM app.raise_forum_waiting(${batch})`,
    );
    for (const { forum_id: forumId } of rows)
      await outbox.publish(tx, "forum.waiting.raised", { forumId });
    return rows.length;
  });
}

export function forumWaitingTask(db: Database): Task {
  return async (_payload, helpers) => {
    const forums = await raiseForumWaiting(db);
    if (forums > 0) helpers.logger.info("reports of forums brought to the operators", { forums });
  };
}

export function forumMembershipsTask(db: Database): Task {
  return async (_payload, helpers) => {
    const ended = await endForumMemberships(db);
    if (ended > 0) helpers.logger.info("memberships in forums ended", { ended });
  };
}

export function forumRetentionTask(db: Database): Task {
  return async (_payload, helpers) => {
    const rows = await cleanUpForums(db);
    if (rows > 0) helpers.logger.info("old rows of the forum deleted", { rows });
  };
}
