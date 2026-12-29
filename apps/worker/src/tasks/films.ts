// SPDX-License-Identifier: AGPL-3.0-only
// The jobs of films for the team's own learning (P4.1 part A, ADR 0090):
// - films:process (outbox: a film is received whole): scans it, takes away
//   place, time and everything else about it (and the sound, unless it is to
//   be kept), makes the list's picture, and only then shows it. One at a time.
// - films:delete_objects (outbox, written by a trigger when a film's row goes,
//   however that happened): its files, and an upload that never ended.
// - films:daily: films past their day, taken down or never sent whole; answers
//   from other clubs and closed requests whose time is over. Whatever still
//   waits to be looked at is put in the queue again.
// - films:metrics: how many films should be gone and are not (the alarm).
// The original goes when the film is ready. IDs only in logs.

import { readFile, rm } from "node:fs/promises";

import { type Database, outbox, type OutboxHandler, sql, type Tx } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import {
  DOMAIN_EVENTS,
  FILM_AGREEMENT_DAYS,
  FILM_LIMITS,
  FILM_REQUEST_DAYS,
  FILM_TAKEN_DOWN_HOURS,
  filmObjectKey,
  filmStillKey,
  filmUploadKey,
  z,
} from "@laganda/shared";
import { metrics } from "@opentelemetry/api";
import type { Task } from "graphile-worker";

import { cleanFilm, filmStill, MEDIA_PROGRAMS, type MediaPrograms } from "../films/media.ts";
import { storeFilm, workOnFilm } from "../films/work.ts";

export interface FilmDeps {
  db: Database;
  /** The films' own bucket. */
  storage: ObjectStorage | null;
  scanner: VirusScanner | null;
  /** FILM_WORK_DIR: room for two copies of the largest film. */
  workDir: string;
  programs?: MediaPrograms;
}

const Payload = z.object({ clubId: z.uuid(), filmId: z.uuid() });

const addProcessJob = (tx: Tx, clubId: string, filmId: string) =>
  tx.execute(sql`
    SELECT graphile_worker.add_job('films:process', ${JSON.stringify({ clubId, filmId })}::json,
      queue_name := 'films', job_key := ${`films:process:${filmId}`}, max_attempts := 12)`);

export function filmsHandler(): OutboxHandler {
  return {
    name: "films",
    types: ["film.uploaded", "film.taken_down", "film.deleted"],
    async handle(event, tx) {
      if (event.type === "film.deleted") {
        const { filmId, uploadId } = DOMAIN_EVENTS["film.deleted"].parse(event.payload);
        await tx.execute(sql`
          SELECT graphile_worker.add_job('films:delete_objects',
            ${JSON.stringify({ filmId, uploadId })}::json,
            job_key := ${`films:delete_objects:${filmId}`}, max_attempts := 25)`);
        return;
      }
      const { clubId, filmId } = Payload.parse(event.payload);
      if (event.type === "film.uploaded") {
        await addProcessJob(tx, clubId, filmId);
        return;
      }
      // Taken down: its row goes now, and with it its files.
      await tx.execute(sql`SELECT set_config('app.club_id', ${clubId}, true)`);
      await tx.execute(sql`
        DELETE FROM public.films
        WHERE club_id = ${clubId} AND id = ${filmId} AND state = 'taken_down'`);
    },
  };
}

export type FilmOutcome = "ready" | "refused" | "gone";

/**
 * Looks at a film and makes it ready. Fails (and is tried again) when a
 * program, the scanner or the storage does not answer: the film stays unseen.
 * A file that makes a program stop, or takes the worker with it, is refused
 * after a few tries.
 */
export async function processFilm(
  deps: FilmDeps,
  clubId: string,
  filmId: string,
): Promise<FilmOutcome> {
  const { db, storage, scanner, workDir, programs = MEDIA_PROGRAMS } = deps;
  const JOB = "films:process";
  const { rows } = await db.withSystem(JOB, { clubId }, (tx) =>
    tx.execute<{ size: string; has_sound: boolean; state: string }>(sql`
      SELECT size, has_sound, state FROM public.films
      WHERE club_id = ${clubId} AND id = ${filmId}`),
  );
  const row = rows[0];
  if (!storage) throw new Error("films:process needs object storage (S3_*)");
  const uploadKey = filmUploadKey(filmId);
  const removeResult = async () => {
    await storage.deleteObject(filmObjectKey(filmId));
    await storage.deleteObject(filmStillKey(filmId));
  };
  if (row?.state !== "processing") {
    // An earlier try may have stopped before it had cleaned up after itself.
    if (row?.state !== "uploading") await storage.deleteObject(uploadKey);
    if (row?.state !== "uploading" && row?.state !== "ready") await removeResult();
    return "gone";
  }
  // Counted before the programs start: whatever stops the worker is counted too.
  const count = async (change: 1 | -1) => {
    const { rows } = await db.withSystem(JOB, { clubId }, (tx) =>
      tx.execute<{ tries: number }>(sql`
        UPDATE public.films SET tries = tries + ${change}
        WHERE club_id = ${clubId} AND id = ${filmId} AND state = 'processing' RETURNING tries`),
    );
    return rows[0]?.tries ?? 0;
  };
  const ready = await workOnFilm(
    { storage, scanner, workDir, programs },
    { uploadKey, size: Number(row.size), maxSeconds: FILM_LIMITS.seconds, count },
    async ({ input, path, facts }) => {
      const [output, still] = [path("out.mp4"), path("still.jpg")];
      const sound = row.has_sound && facts.sound;
      await cleanFilm(programs, input, output, { codec: facts.codec, sound });
      await rm(input);
      await filmStill(programs, output, still, facts.seconds);
      await storage.putObject(filmStillKey(filmId), await readFile(still), "image/jpeg");
      return {
        ...{ codec: facts.codec, seconds: facts.seconds, sound },
        size: await storeFilm(storage, filmObjectKey(filmId), output),
      };
    },
  );
  const found = await db.withSystem(JOB, { clubId }, async (tx) => {
    const { rowCount } = await tx.execute(
      ready
        ? sql`UPDATE public.films SET state = 'ready', codec = ${ready.codec},
                seconds = ${ready.seconds}, has_sound = ${ready.sound}, size = ${ready.size}
              WHERE club_id = ${clubId} AND id = ${filmId} AND state = 'processing'`
        : sql`UPDATE public.films SET state = 'refused'
              WHERE club_id = ${clubId} AND id = ${filmId} AND state = 'processing'`,
    );
    if (rowCount && ready) await outbox.publish(tx, "film.ready", { clubId, filmId });
    return Boolean(rowCount);
  });
  await storage.deleteObject(uploadKey);
  if (!found || !ready) {
    // Taken down meanwhile: its own job may have run before this one stored it.
    await removeResult();
  }
  return !found ? "gone" : ready ? "ready" : "refused";
}

export function processFilmTask(deps: FilmDeps): Task {
  return async (payload, helpers) => {
    const { clubId, filmId } = Payload.parse(payload);
    const outcome = await processFilm(deps, clubId, filmId);
    helpers.logger.info("film processed", { filmId, outcome });
  };
}

const DeletePayload = z.object({ filmId: z.uuid(), uploadId: z.string().max(1024).optional() });
export function deleteFilmObjectsTask(storage: ObjectStorage | null): Task {
  return async (payload) => {
    const { filmId, uploadId } = DeletePayload.parse(payload);
    if (!storage) return;
    const upload = filmUploadKey(filmId);
    if (uploadId) await storage.abortMultipartUpload(upload, uploadId);
    for (const key of [filmObjectKey(filmId), filmStillKey(filmId), upload]) {
      await storage.deleteObject(key);
    }
  };
}

/** A film sent in parts is given up a day after its addresses can still be asked for. */
const UPLOAD_GIVEN_UP = `${FILM_LIMITS.sendDays + 1} days`;

export interface FilmsDaily {
  films: number;
  agreements: number;
  requests: number;
  requeued: number;
}
/** Everything whose time is over. Finds the clubs concerned first: most have nothing. */
export async function filmsDaily(db: Database): Promise<FilmsDaily> {
  const JOB = "films:daily";
  const done: FilmsDaily = { films: 0, agreements: 0, requests: 0, requeued: 0 };
  // The day in the club's own time is looked at below: this is the widest.
  const { rows: clubs } = await db.withSystem(JOB, {}, (tx) =>
    tx.execute<{ club_id: string }>(sql`
      SELECT club_id FROM public.films WHERE keep_until <= current_date
      UNION SELECT club_id FROM public.films
        WHERE state IN ('uploading', 'processing', 'refused', 'taken_down')
          AND created_at < now() - interval '1 hour'
      UNION SELECT club_id FROM public.film_agreements
        WHERE created_at < now() - make_interval(days => ${FILM_AGREEMENT_DAYS})
      UNION SELECT club_id FROM public.film_removal_requests
        WHERE closed_at < now() - make_interval(days => ${FILM_REQUEST_DAYS})`),
  );
  for (const { club_id: clubId } of clubs) {
    await db.withSystem(JOB, { clubId }, async (tx) => {
      const films = await tx.execute(sql`
        DELETE FROM public.films f USING public.clubs c
        WHERE f.club_id = ${clubId} AND c.id = f.club_id
          AND (f.keep_until < (now() AT TIME ZONE c.time_zone)::date
            OR f.state = 'taken_down'
            OR f.state = 'uploading' AND f.created_at < now() - ${UPLOAD_GIVEN_UP}::interval
            OR f.state = 'refused' AND f.updated_at < now() - ${UPLOAD_GIVEN_UP}::interval)`);
      done.films += films.rowCount ?? 0;
      const agreements = await tx.execute(sql`
        DELETE FROM public.film_agreements g USING public.activities a
        WHERE g.club_id = ${clubId} AND a.club_id = g.club_id AND a.id = g.activity_id
          AND a.ends_at < now() - make_interval(days => ${FILM_AGREEMENT_DAYS})
          AND NOT EXISTS (SELECT 1 FROM public.films f
            WHERE f.club_id = g.club_id AND f.activity_id = g.activity_id)`);
      done.agreements += agreements.rowCount ?? 0;
      const requests = await tx.execute(sql`
        DELETE FROM public.film_removal_requests
        WHERE club_id = ${clubId}
          AND closed_at < now() - make_interval(days => ${FILM_REQUEST_DAYS})`);
      done.requests += requests.rowCount ?? 0;
      const { rows: waiting } = await tx.execute<{ id: string }>(sql`
        SELECT id FROM public.films
        WHERE club_id = ${clubId} AND state = 'processing'
          AND updated_at < now() - interval '1 hour'`);
      for (const { id } of waiting) await addProcessJob(tx, clubId, id);
      done.requeued += waiting.length;
    });
  }
  return done;
}

export function filmsDailyTask(db: Database): Task {
  return async (_payload, helpers) => {
    const done = await filmsDaily(db);
    helpers.logger.info("films past their time", { ...done });
  };
}

// --- The alarm ----------------------------------------------------------------------------

export interface FilmMetrics {
  /** Should have been deleted a day ago or more. */
  overdue: number;
  /** Received more than two hours ago and still not looked at; training programmes' too. */
  waiting: number;
}
let snapshot: FilmMetrics | null = null;
let registered = false;

function registerGauges(): void {
  if (registered) return;
  registered = true;
  const meter = metrics.getMeter("laganda-worker");
  const overdue = meter.createObservableGauge("laganda.films.overdue", {
    description: "Films that should have been deleted at least a day ago",
  });
  const waiting = meter.createObservableGauge("laganda.films.waiting", {
    description: "Films received more than two hours ago that nobody can see yet",
  });
  meter.addBatchObservableCallback(
    (result) => {
      if (!snapshot) return;
      result.observe(overdue, snapshot.overdue);
      result.observe(waiting, snapshot.waiting);
    },
    [overdue, waiting],
  );
}

export async function readFilmMetrics(db: Database): Promise<FilmMetrics> {
  const { rows } = await db.withSystem("films:metrics", {}, (tx) =>
    tx.execute<{ [K in keyof FilmMetrics]: number }>(sql`
      SELECT
        (SELECT count(*)::int FROM public.films WHERE keep_until < current_date - 2)
          + (SELECT count(*)::int FROM public.films WHERE state = 'taken_down'
              AND taken_down_at < now() - make_interval(hours => ${FILM_TAKEN_DOWN_HOURS})) AS overdue,
        (SELECT count(*)::int FROM public.films WHERE state = 'processing'
          AND updated_at < now() - interval '2 hours')
          + (SELECT count(*)::int FROM public.training_media
              WHERE (state <> 'ready' OR programme_id IS NULL)
                AND created_at < now() - interval '2 hours'
                AND state = 'processing' AND updated_at < now() - interval '2 hours') AS waiting`),
  );
  return rows[0]!;
}

export function filmMetricsTask(db: Database): Task {
  registerGauges();
  return async () => {
    snapshot = await readFilmMetrics(db);
  };
}
