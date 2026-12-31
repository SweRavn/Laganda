// SPDX-License-Identifier: AGPL-3.0-only
// Pictures and films of training programmes (P3.38 part A, ADR 0100):
// - training:process_media (outbox: one is uploaded). A picture becomes its
//   images (content-pictures.ts). A film loses place, time, phone and
//   everything else, and the sound unless it was chosen; one that is larger
//   than the operators' limit for its length is made smaller; a still is taken from it. The upload is deleted either way.
//   Films wait in the same line as a team's (films.ts): one at a time.
// - training:delete_media (outbox, written by a trigger when a row goes,
//   however that happened): its files and its upload.
// - training:cleanup_media (daily): what nobody saved in a programme, uploads
//   that never came and refused ones; puts those that wait in line again; and
//   forgets which were deleted once no backup can bring them back.
// - training:count_storage (every 15 minutes): how much they all take, for the
//   limit the operators have set (packages/shared/src/ops/storage.ts), and a
//   notice to them when it is nearly or quite reached. Not after each one: a
//   count reads the size of everything there is, and until the next one no
//   more can come than a few people's shares.
// In the files bucket, with the backups (unlike a team's films). IDs only in
// logs.

import { readFile, rm, stat } from "node:fs/promises";

import { type Database, outbox, type OutboxHandler, sql, type Tx } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import {
  DOMAIN_EVENTS,
  STORAGE_WARNING_PERCENT,
  TRAINING_MEDIA_LIMITS,
  TRAINING_MEDIA_SIZES,
  trainingMediaFilmKey,
  type TrainingMediaKind,
  trainingMediaPictureKey,
  type TrainingMediaSize,
  trainingMediaStillKey,
  trainingMediaUploadKey,
  z,
} from "@laganda/shared";
import type { Task } from "graphile-worker";

import { processContentPicture } from "../content-pictures.ts";
import {
  cleanFilm,
  FilmRefusedError,
  filmStill,
  MEDIA_PROGRAMS,
  type MediaPrograms,
  rateFor,
  shrinkFilm,
} from "../films/media.ts";
import { storeFilm, TRIES, workOnFilm } from "../films/work.ts";

export interface TrainingMediaDeps {
  db: Database;
  /** The files bucket. */
  storage: ObjectStorage | null;
  scanner: VirusScanner | null;
  /** FILM_WORK_DIR: room for two copies of the largest film. */
  workDir: string;
  programs?: MediaPrograms;
}

const Payload = z.object({ mediaId: z.uuid() });

/** Films in the films' queue; pictures take a moment and need not wait for them. */
const addProcessJob = (tx: Tx, mediaId: string, kind: TrainingMediaKind) =>
  tx.execute(sql`
    SELECT graphile_worker.add_job('training:process_media', ${JSON.stringify({ mediaId })}::json,
      queue_name := ${kind === "film" ? "films" : null}::text,
      job_key := ${`training:process_media:${mediaId}`}, max_attempts := 12)`);

export function trainingMediaHandler(): OutboxHandler {
  return {
    name: "training-media",
    types: ["training.media.uploaded", "training.media.deleted"],
    async handle(event, tx) {
      if (event.type === "training.media.deleted") {
        const { mediaId } = DOMAIN_EVENTS["training.media.deleted"].parse(event.payload);
        await tx.execute(sql`
          SELECT graphile_worker.add_job('training:delete_media',
            ${JSON.stringify({ mediaId })}::json,
            job_key := ${`training:delete_media:${mediaId}`}, max_attempts := 25)`);
        return;
      }
      const { mediaId } = DOMAIN_EVENTS["training.media.uploaded"].parse(event.payload);
      const { rows } = await tx.execute<{ kind: TrainingMediaKind }>(sql`
        SELECT kind FROM public.training_media WHERE id = ${mediaId}::uuid`);
      // Gone already: its own event has its files deleted.
      if (rows[0]) await addProcessJob(tx, mediaId, rows[0].kind);
    },
  };
}

/** Everything that was made of it; the upload is another matter. */
async function deleteResults(storage: ObjectStorage, mediaId: string): Promise<void> {
  for (const size of Object.keys(TRAINING_MEDIA_SIZES) as TrainingMediaSize[]) {
    await storage.deleteObject(trainingMediaPictureKey(mediaId, size));
  }
  await storage.deleteObject(trainingMediaFilmKey(mediaId));
  await storage.deleteObject(trainingMediaStillKey(mediaId));
}

const fileSize = async (path: string) => (await stat(path)).size;

/** What is kept of it, for its row. */
interface Kept {
  width: number;
  height: number;
  /** A film's. */
  seconds: number | null;
  sound: boolean;
  /** Bytes. */
  size: number;
}

export type TrainingMediaOutcome = "ready" | "refused" | "gone";

/**
 * Looks at one and makes it ready. Fails (and is tried again) when a program,
 * the scanner or the storage does not answer: nobody sees it until then. One
 * that takes the worker with it is refused after a few tries.
 */
export async function processTrainingMedia(
  deps: TrainingMediaDeps,
  mediaId: string,
): Promise<TrainingMediaOutcome> {
  const { db, storage, scanner, workDir, programs = MEDIA_PROGRAMS } = deps;
  const JOB = "training:process_media";
  const { rows } = await db.withSystem(JOB, {}, (tx) =>
    tx.execute<{
      kind: TrainingMediaKind;
      state: string;
      content_type: string;
      size: string;
      has_sound: boolean;
      film_bytes: string;
    }>(sql`
      SELECT m.kind, m.state, m.content_type, m.size, m.has_sound, s.film_bytes
      FROM public.training_media m CROSS JOIN app.training_storage() s
      WHERE m.id = ${mediaId}::uuid`),
  );
  const row = rows[0];
  if (!storage) throw new Error(`${JOB} needs object storage (S3_*)`);
  const uploadKey = trainingMediaUploadKey(mediaId);
  if (row?.state !== "processing") {
    // An earlier try may have stopped before it had cleaned up after itself.
    if (row?.state !== "uploading") await storage.deleteObject(uploadKey);
    if (row?.state !== "uploading" && row?.state !== "ready") await deleteResults(storage, mediaId);
    return "gone";
  }
  const count = async (change: 1 | -1) => {
    const { rows } = await db.withSystem(JOB, {}, (tx) =>
      tx.execute<{ tries: number }>(sql`
        UPDATE public.training_media SET tries = tries + ${change}
        WHERE id = ${mediaId}::uuid AND state = 'processing' RETURNING tries`),
    );
    return rows[0]?.tries ?? 0;
  };
  const size = Number(row.size);

  const picture = async (): Promise<Kept | null> => {
    // Counted before it is opened, as a film is.
    if ((await count(1)) > TRIES) return null;
    try {
      const made = await processContentPicture(
        { storage, scanner },
        {
          upload: { key: uploadKey, contentType: row.content_type, size },
          variants: TRAINING_MEDIA_SIZES,
          keyOf: (variant) => trainingMediaPictureKey(mediaId, variant),
        },
      );
      if (made.result !== "ready") return null;
      const { width, height, bytes } = made;
      return { width, height, seconds: null, sound: false, size: bytes };
    } catch (error) {
      // The scanner or the storage: not the picture's fault.
      await count(-1);
      throw error;
    }
  };

  const film = () =>
    workOnFilm(
      { storage, scanner, workDir, programs },
      { uploadKey, size, maxSeconds: TRAINING_MEDIA_LIMITS.filmSeconds, count },
      async ({ input, path, facts }): Promise<Kept> => {
        const sound = row.has_sound && facts.sound;
        let output = path("clean.mp4");
        let shown = await cleanFilm(programs, input, output, { codec: facts.codec, sound });
        await rm(input);
        // The limit is for the longest film; a shorter one gets its share.
        const length = Math.max(1, Math.min(facts.duration, TRAINING_MEDIA_LIMITS.filmSeconds));
        const share = (Number(row.film_bytes) * length) / TRAINING_MEDIA_LIMITS.filmSeconds;
        // And HEVC, which iPhones film in and many browsers cannot play, is made H.264.
        if (facts.codec !== "h264" || (await fileSize(output)) > share) {
          const smaller = path("small.mp4");
          const rate = rateFor(share, Math.max(1, facts.duration), sound);
          shown = await shrinkFilm(programs, output, smaller, { sound, rate });
          await rm(output);
          output = smaller;
          // It does not hold the rate, or its times do not add up.
          if ((await fileSize(output)) > share) throw new FilmRefusedError("too_long");
        }
        const still = path("still.jpg");
        await filmStill(programs, output, still, facts.seconds);
        await storage.putObject(
          trainingMediaStillKey(mediaId),
          await readFile(still),
          "image/jpeg",
        );
        return {
          ...{ ...shown, seconds: facts.seconds, sound },
          size: await storeFilm(storage, trainingMediaFilmKey(mediaId), output),
        };
      },
    );

  const kept = await (row.kind === "film" ? film() : picture());
  const { rowCount } = await db.withSystem(JOB, {}, (tx) =>
    tx.execute(
      kept
        ? sql`UPDATE public.training_media
              SET state = 'ready', width = ${kept.width}, height = ${kept.height},
                seconds = ${kept.seconds}, has_sound = ${kept.sound}, size = ${kept.size}
              WHERE id = ${mediaId}::uuid AND state = 'processing'`
        : sql`UPDATE public.training_media SET state = 'refused'
              WHERE id = ${mediaId}::uuid AND state = 'processing'`,
    ),
  );
  await storage.deleteObject(uploadKey);
  // Taken away meanwhile: its own job may have run before this one stored it.
  if (!rowCount || !kept) await deleteResults(storage, mediaId);
  return !rowCount ? "gone" : kept ? "ready" : "refused";
}

export function processTrainingMediaTask(deps: TrainingMediaDeps): Task {
  return async (payload, helpers) => {
    const { mediaId } = Payload.parse(payload);
    const outcome = await processTrainingMedia(deps, mediaId);
    helpers.logger.info("training media processed", { mediaId, outcome });
  };
}

/**
 * Deletes the files of one that is gone. A phone can send one again under the
 * same ID: then the files belong to the new row, and go with it.
 */
export async function deleteTrainingMediaObjects(
  { db, storage }: Pick<TrainingMediaDeps, "db" | "storage">,
  mediaId: string,
): Promise<void> {
  if (!storage) return;
  const { rows } = await db.withSystem("training:delete_media", {}, (tx) =>
    tx.execute(sql`SELECT 1 FROM public.training_media WHERE id = ${mediaId}::uuid`),
  );
  if (rows.length > 0) return;
  await deleteResults(storage, mediaId);
  await storage.deleteObject(trainingMediaUploadKey(mediaId));
}

export function deleteTrainingMediaTask(deps: Pick<TrainingMediaDeps, "db" | "storage">): Task {
  return async (payload, helpers) => {
    const { mediaId } = Payload.parse(payload);
    await deleteTrainingMediaObjects(deps, mediaId);
    helpers.logger.info("training media's files deleted", { mediaId });
  };
}

/** Longer than any backup (12 months): docs/gdpr.md. */
const LEDGER_MONTHS = 13;

export interface TrainingMediaCleanup {
  deleted: number;
  requeued: number;
  forgotten: number;
}

/** The files follow from the rows' trigger. */
export async function cleanupTrainingMedia(db: Database): Promise<TrainingMediaCleanup> {
  return db.withSystem("training:cleanup_media", {}, async (tx) => {
    // The first line of each is what training_media_open_idx has.
    const deleted = await tx.execute(sql`
      DELETE FROM public.training_media
      WHERE (state <> 'ready' OR programme_id IS NULL) AND created_at < now() - interval '1 day'
        AND (state = 'uploading'
          OR state = 'refused' AND updated_at < now() - interval '1 day'
          OR programme_id IS NULL
            AND created_at < now() - make_interval(days => ${TRAINING_MEDIA_LIMITS.unusedDays})
            -- Not one that others have by a programme that was given, or a report keeps.
            AND id <> ALL (app.training_media_held()) AND id <> ALL (app.friend_media_held())
            AND NOT EXISTS (SELECT 1 FROM public.training_media_uses u
              WHERE u.media_id = training_media.id))`);
    const { rows: waiting } = await tx.execute<{ id: string; kind: TrainingMediaKind }>(sql`
      SELECT id, kind FROM public.training_media
      WHERE (state <> 'ready' OR programme_id IS NULL) AND created_at < now() - interval '1 hour'
        AND state = 'processing' AND updated_at < now() - interval '1 hour'
      ORDER BY created_at`);
    for (const { id, kind } of waiting) await addProcessJob(tx, id, kind);
    const forgotten = await tx.execute(sql`
      DELETE FROM privacy.training_media_ledger
      WHERE deleted_at < now() - make_interval(months => ${LEDGER_MONTHS})`);
    return {
      deleted: deleted.rowCount ?? 0,
      requeued: waiting.length,
      forgotten: forgotten.rowCount ?? 0,
    };
  });
}

export function cleanupTrainingMediaTask(db: Database): Task {
  return async (_payload, helpers) => {
    const done = await cleanupTrainingMedia(db);
    if (done.deleted || done.requeued || done.forgotten) {
      helpers.logger.info("training media cleaned up", { ...done });
    }
  };
}

/** What is counted, and which notice it gave. */
export interface TrainingStorageCount {
  usedBytes: number;
  warned: "near" | "full" | null;
}

/** Each notice is sent once, and again only when the use has been below its level. */
export async function countTrainingStorage(db: Database): Promise<TrainingStorageCount> {
  return db.withSystem("training:count_storage", {}, async (tx) => {
    const { rows } = await tx.execute<{
      used: string;
      near: boolean;
      full: boolean;
      told_near: boolean;
      told_full: boolean;
    }>(sql`
      SELECT u.used, u.used >= t.total * ${STORAGE_WARNING_PERCENT}::int / 100 AS near,
        u.used >= t.total AS "full",
        s.warned_at IS NOT NULL AS told_near, s.full_warned_at IS NOT NULL AS told_full
      FROM (SELECT warned_at, full_warned_at FROM ops.storage_status FOR UPDATE) s
      CROSS JOIN (SELECT app.training_storage_used() AS used) u
      CROSS JOIN (SELECT training_total_gb * 1073741824::bigint AS total
        FROM ops.storage_settings) t`);
    const row = rows[0]!;
    await tx.execute(sql`
      UPDATE ops.storage_status SET training_bytes = ${row.used}::bigint, counted_at = now(),
        warned_at = CASE WHEN ${row.near}::boolean THEN coalesce(warned_at, now()) END,
        full_warned_at = CASE WHEN ${row.full}::boolean THEN coalesce(full_warned_at, now()) END`);
    const warned = row.full && !row.told_full ? "full" : row.near && !row.told_near ? "near" : null;
    if (warned) await outbox.publish(tx, "ops.storage.low", { warning: warned });
    return { usedBytes: Number(row.used), warned };
  });
}

export function countTrainingStorageTask(db: Database): Task {
  return async (_payload, helpers) => {
    const { warned } = await countTrainingStorage(db);
    if (warned) helpers.logger.warn("training media storage", { warned });
  };
}
