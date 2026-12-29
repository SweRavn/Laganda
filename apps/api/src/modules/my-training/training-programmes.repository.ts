// SPDX-License-Identifier: AGPL-3.0-only
// A person's own training programmes with their pictures and films (P3.38 part
// A, ADR 0100). Global tables: row-level security lets in the person and a
// child's parents and legal guardians. What is in a programme is sealed; this
// file never sees it in plain text.
import { sql, type Tx } from "@laganda/db";
import type { TrainingMediaKind, TrainingMediaShows, TrainingMediaState } from "@laganda/shared";

export interface ProgrammeRow {
  id: string;
  personId: string;
  clientId: string;
  revision: number;
  sealed: string;
  createdAt: Date;
  updatedAt: Date;
}
type ProgrammeDbRow = Omit<ProgrammeRow, "createdAt" | "updatedAt"> & {
  createdAt: Date | string;
  updatedAt: Date | string;
};

const COLUMNS = sql`p.id, p.person_id AS "personId", p.client_id AS "clientId", p.revision,
  p.sealed, p.created_at AS "createdAt", p.updated_at AS "updatedAt"`;
const toRow = (r: ProgrammeDbRow): ProgrammeRow => ({
  ...r,
  createdAt: new Date(r.createdAt),
  updatedAt: new Date(r.updatedAt),
});

/** A uuid[] parameter. */
const uuids = (ids: readonly string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`;

/**
 * Holds the person's consent until the end of the transaction, so that adding
 * waits for taking it back and for other adding (the limits). False: none.
 */
export async function lockConsent(tx: Tx, personId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.training_consents WHERE person_id = ${personId}::uuid FOR UPDATE`);
  return rows.length > 0;
}

export type ProgrammeListRow = ProgrammeRow & { lastDoneAt: Date | null };

/**
 * Every programme of the person, the latest changed first, with the last time
 * a session of it was done: the index is asked for one session after the
 * other, so that the cost is not how often they were done.
 */
export async function programmesOf(tx: Tx, personId: string): Promise<ProgrammeListRow[]> {
  const { rows } = await tx.execute<
    ProgrammeDbRow & { lastDoneAt: Date | string | null } & Record<string, unknown>
  >(sql`
    SELECT ${COLUMNS}, (
      WITH RECURSIVE s AS (
        (SELECT w.programme_session_id AS id, w.started_at FROM public.workouts w
         WHERE w.programme_id = p.id
         ORDER BY w.programme_session_id, w.started_at DESC LIMIT 1)
        UNION ALL
        SELECT n.* FROM s CROSS JOIN LATERAL (
          SELECT w.programme_session_id, w.started_at FROM public.workouts w
          WHERE w.programme_id = p.id AND w.programme_session_id > s.id
          ORDER BY w.programme_session_id, w.started_at DESC LIMIT 1) n
      ) SELECT max(s.started_at) FROM s) AS "lastDoneAt"
    FROM public.training_programmes p WHERE p.person_id = ${personId}::uuid
    ORDER BY p.updated_at DESC, p.id`);
  return rows.map((r) => ({
    ...toRow(r),
    lastDoneAt: r.lastDoneAt === null ? null : new Date(r.lastDoneAt),
  }));
}

/** That there are programmes, for somebody who may know no more. */
export async function programmeDatesOf(
  tx: Tx,
  personId: string,
): Promise<{ id: string; updatedAt: Date }[]> {
  const { rows } = await tx.execute<{ id: string; updatedAt: Date | string }>(sql`
    SELECT id, updated_at AS "updatedAt" FROM public.training_programmes
    WHERE person_id = ${personId}::uuid ORDER BY updated_at DESC, id`);
  return rows.map((r) => ({ id: r.id, updatedAt: new Date(r.updatedAt) }));
}

export async function findProgramme(
  tx: Tx,
  id: string,
  personId?: string,
): Promise<ProgrammeRow | null> {
  const { rows } = await tx.execute<ProgrammeDbRow & Record<string, unknown>>(sql`
    SELECT ${COLUMNS} FROM public.training_programmes p WHERE p.id = ${id}::uuid
      ${personId ? sql`AND p.person_id = ${personId}::uuid` : sql``}`);
  return rows[0] ? toRow(rows[0]) : null;
}

export async function findByClientId(
  tx: Tx,
  personId: string,
  clientId: string,
): Promise<ProgrammeRow | null> {
  const { rows } = await tx.execute<ProgrammeDbRow & Record<string, unknown>>(sql`
    SELECT ${COLUMNS} FROM public.training_programmes p
    WHERE p.person_id = ${personId}::uuid AND p.client_id = ${clientId}::uuid`);
  return rows[0] ? toRow(rows[0]) : null;
}

/** Null when the person has `max` of them. The person's consent is held (lockConsent). */
export async function insertProgramme(
  tx: Tx,
  p: Pick<ProgrammeRow, "id" | "personId" | "clientId" | "sealed">,
  max: number,
): Promise<ProgrammeRow | null> {
  const { rows } = await tx.execute<ProgrammeDbRow & Record<string, unknown>>(sql`
    INSERT INTO public.training_programmes AS p (id, person_id, client_id, sealed)
    SELECT ${p.id}::uuid, ${p.personId}::uuid, ${p.clientId}::uuid, ${p.sealed}
    WHERE (SELECT count(*) FROM public.training_programmes t
      WHERE t.person_id = ${p.personId}::uuid) < ${max}
    RETURNING ${COLUMNS}`);
  return rows[0] ? toRow(rows[0]) : null;
}

/** Null when it is gone or another revision by now. */
export async function updateProgramme(
  tx: Tx,
  p: { id: string; revision: number; sealed: string },
): Promise<ProgrammeRow | null> {
  const { rows } = await tx.execute<ProgrammeDbRow & Record<string, unknown>>(sql`
    UPDATE public.training_programmes p SET sealed = ${p.sealed}, revision = p.revision + 1
    WHERE p.id = ${p.id}::uuid AND p.revision = ${p.revision} RETURNING ${COLUMNS}`);
  return rows[0] ? toRow(rows[0]) : null;
}

/** With its pictures and films (foreign key); the workouts done from it stay. */
export async function deleteProgramme(tx: Tx, id: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    DELETE FROM public.training_programmes WHERE id = ${id}::uuid RETURNING 1`);
  return rows.length > 0;
}

export interface SessionDone {
  sessionId: string;
  workoutId: string;
  startedAt: Date;
}

/** The latest time each of these sessions was done. */
export async function lastDone(
  tx: Tx,
  programmeId: string,
  sessionIds: readonly string[],
): Promise<SessionDone[]> {
  if (sessionIds.length === 0) return [];
  const { rows } = await tx.execute<{
    sessionId: string;
    workoutId: string;
    startedAt: Date | string;
  }>(sql`
    SELECT s.id AS "sessionId", l.id AS "workoutId", l.started_at AS "startedAt"
    FROM unnest(${uuids(sessionIds)}) AS s (id) CROSS JOIN LATERAL (
      SELECT w.id, w.started_at FROM public.workouts w
      WHERE w.programme_id = ${programmeId}::uuid AND w.programme_session_id = s.id
      ORDER BY w.started_at DESC LIMIT 1) l`);
  return rows.map((r) => ({ ...r, startedAt: new Date(r.startedAt) }));
}

// --- Pictures and films ----------------------------------------------------------------

export interface MediaRow {
  id: string;
  personId: string;
  programmeId: string | null;
  kind: TrainingMediaKind;
  state: TrainingMediaState;
  shows: TrainingMediaShows;
  contentType: string;
  size: number;
  hasSound: boolean;
  width: number | null;
  height: number | null;
  seconds: number | null;
  createdAt: Date;
}
type MediaDbRow = Omit<MediaRow, "size" | "createdAt"> & {
  size: string | number;
  createdAt: Date | string;
};

const MEDIA = sql`m.id, m.person_id AS "personId", m.programme_id AS "programmeId", m.kind,
  m.state, m.shows, m.content_type AS "contentType", m.size, m.has_sound AS "hasSound", m.width,
  m.height, m.seconds, m.created_at AS "createdAt"`;
const toMedia = (r: MediaDbRow): MediaRow => ({
  ...r,
  size: Number(r.size),
  createdAt: new Date(r.createdAt),
});

export async function findMedia(tx: Tx, id: string): Promise<MediaRow | null> {
  const { rows } = await tx.execute<MediaDbRow & Record<string, unknown>>(sql`
    SELECT ${MEDIA} FROM public.training_media m WHERE m.id = ${id}::uuid`);
  return rows[0] ? toMedia(rows[0]) : null;
}

export async function mediaOfProgramme(tx: Tx, programmeId: string): Promise<MediaRow[]> {
  const { rows } = await tx.execute<MediaDbRow & Record<string, unknown>>(sql`
    SELECT ${MEDIA} FROM public.training_media m WHERE m.programme_id = ${programmeId}::uuid
    ORDER BY m.created_at, m.id`);
  return rows.map(toMedia);
}

/** All of a person's, for the export of their data. */
export async function mediaOfPerson(tx: Tx, personId: string): Promise<MediaRow[]> {
  const { rows } = await tx.execute<MediaDbRow & Record<string, unknown>>(sql`
    SELECT ${MEDIA} FROM public.training_media m WHERE m.person_id = ${personId}::uuid
    ORDER BY m.created_at, m.id`);
  return rows.map(toMedia);
}

/** Of these, those the programme may have: the same person's, loose or in it already. */
export async function linkMedia(
  tx: Tx,
  programme: { id: string; personId: string },
  ids: readonly string[],
): Promise<MediaRow[]> {
  if (ids.length === 0) return [];
  const { rows } = await tx.execute<MediaDbRow & Record<string, unknown>>(sql`
    WITH linked AS (
      UPDATE public.training_media m SET programme_id = ${programme.id}::uuid
      WHERE m.id = ANY (${uuids(ids)}) AND m.person_id = ${programme.personId}::uuid
        AND m.programme_id IS NULL
      RETURNING ${MEDIA})
    SELECT * FROM linked
    UNION ALL
    SELECT ${MEDIA} FROM public.training_media m
    WHERE m.programme_id = ${programme.id}::uuid AND m.id = ANY (${uuids(ids)})
      AND m.person_id = ${programme.personId}::uuid`);
  return rows.map(toMedia);
}

/** Takes away the programme's pictures and films that are not among these. */
export async function deleteOtherMedia(
  tx: Tx,
  programmeId: string,
  keep: readonly string[],
): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.training_media
    WHERE programme_id = ${programmeId}::uuid AND NOT id = ANY (${uuids(keep)})`);
}

/**
 * What the person's pictures and films take, how many wait, and the operators'
 * limits. Of a refused one nothing is kept. A film on its way counts as what
 * it may take when it is made smaller: the upload can be more than a person's
 * whole room.
 */
export async function mediaUse(
  tx: Tx,
  personId: string,
): Promise<{
  bytes: number;
  waiting: number;
  filmBytes: number;
  personBytes: number;
  isFull: boolean;
}> {
  const { rows } = await tx.execute<{
    bytes: string;
    waiting: number;
    filmBytes: string;
    personBytes: string;
    isFull: boolean;
  }>(sql`
    SELECT coalesce(sum(CASE WHEN m.kind = 'film' AND m.state <> 'ready'
        THEN least(m.size, l.film_bytes) ELSE m.size END) FILTER (WHERE m.state <> 'refused'), 0)
        AS bytes,
      (count(*) FILTER (WHERE m.state IN ('uploading', 'processing')))::int AS waiting,
      l.film_bytes AS "filmBytes", l.person_bytes AS "personBytes", l.is_full AS "isFull"
    FROM app.training_storage() l
      LEFT JOIN public.training_media m ON m.person_id = ${personId}::uuid
    GROUP BY l.film_bytes, l.person_bytes, l.is_full`);
  const row = rows[0]!;
  return {
    bytes: Number(row.bytes),
    waiting: row.waiting,
    filmBytes: Number(row.filmBytes),
    personBytes: Number(row.personBytes),
    isFull: row.isFull,
  };
}

export type NewMedia = Pick<
  MediaRow,
  "id" | "personId" | "kind" | "shows" | "contentType" | "size" | "hasSound"
>;

/** Null when the ID is taken. */
export async function insertMedia(tx: Tx, m: NewMedia): Promise<MediaRow | null> {
  const { rows } = await tx.execute<MediaDbRow & Record<string, unknown>>(sql`
    INSERT INTO public.training_media AS m (id, person_id, kind, shows, content_type, size,
      has_sound)
    VALUES (${m.id}::uuid, ${m.personId}::uuid, ${m.kind}, ${m.shows}, ${m.contentType},
      ${m.size}, ${m.hasSound})
    ON CONFLICT (id) DO NOTHING RETURNING ${MEDIA}`);
  return rows[0] ? toMedia(rows[0]) : null;
}

/** The file is here; null when it was not waited for (any more). */
export async function markProcessing(tx: Tx, id: string): Promise<MediaRow | null> {
  const { rows } = await tx.execute<MediaDbRow & Record<string, unknown>>(sql`
    UPDATE public.training_media m SET state = 'processing'
    WHERE m.id = ${id}::uuid AND m.state = 'uploading' RETURNING ${MEDIA}`);
  return rows[0] ? toMedia(rows[0]) : null;
}
