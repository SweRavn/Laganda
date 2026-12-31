// SPDX-License-Identifier: AGPL-3.0-only
// A person's own training programmes with their pictures and films (P3.38 part
// A, ADR 0100). Global tables: row-level security lets in the person and a
// child's parents and legal guardians. What is in a programme is sealed; this
// file never sees it in plain text.
import { sql, type Tx } from "@laganda/db";
import type { TrainingMediaKind, TrainingMediaShows, TrainingMediaState } from "@laganda/shared";

import type { TrainingFriendRow } from "../authorization/index.ts";

export interface ProgrammeRow {
  id: string;
  personId: string;
  clientId: string;
  revision: number;
  sealed: string;
  /** A copy: of what a leader gave (part B), or a friend (part C). */
  isGiven: boolean;
  /** A copy of what a friend gave. */
  isFriends: boolean;
  createdAt: Date;
  updatedAt: Date;
}
type ProgrammeDbRow = Omit<ProgrammeRow, "createdAt" | "updatedAt"> & {
  createdAt: Date | string;
  updatedAt: Date | string;
};

const COLUMNS = sql`p.id, p.person_id AS "personId", p.client_id AS "clientId", p.revision,
  p.sealed, p.given_origin_id IS NOT NULL OR p.friend_origin_id IS NOT NULL AS "isGiven",
  p.friend_origin_id IS NOT NULL AS "isFriends", p.created_at AS "createdAt", p.updated_at AS "updatedAt"`;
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

export type ProgrammeListRow = ProgrammeRow & {
  lastDoneAt: Date | null;
  /** A copy that a report hides from everybody. */
  hidden: boolean;
};

/**
 * Every programme of the person, the latest changed first, with the last time
 * a session of it was done: the index is asked for one session after the
 * other, so that the cost is not how often they were done.
 */
export async function programmesOf(tx: Tx, personId: string): Promise<ProgrammeListRow[]> {
  const { rows } = await tx.execute<
    ProgrammeDbRow & { lastDoneAt: Date | string | null; hidden: boolean } & Record<string, unknown>
  >(sql`
    SELECT ${COLUMNS},
      coalesce(coalesce(p.given_origin_id, p.friend_origin_id)
        = ANY ((SELECT app.given_origins_held())::uuid[]), false) AS hidden, (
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
    hidden: r.hidden,
    lastDoneAt: r.lastDoneAt === null ? null : new Date(r.lastDoneAt),
  }));
}

/** What a copy says about where it came from; the name is the presenter's. */
export interface OriginRow {
  clubId: string;
  clubName: string | null;
  authorId: string;
  toOne: boolean;
  givenAt: string;
  givenProgrammeId: string | null;
  newer: boolean;
}

/** By the copy's ID. */
export async function originsOf(
  tx: Tx,
  personId: string,
  programmeId: string | null = null,
): Promise<Map<string, OriginRow>> {
  const { rows } = await tx.execute<OriginRow & { id: string } & Record<string, unknown>>(sql`
    SELECT programme_id AS id, club_id AS "clubId", club_name AS "clubName",
      author_person_id AS "authorId", to_one AS "toOne", given_at AS "givenAt",
      open_id AS "givenProgrammeId", newer
    FROM app.given_copies(${personId}::uuid, ${programmeId}::uuid)`);
  return new Map(
    rows.map(({ id, ...o }) => [id, { ...o, givenAt: new Date(o.givenAt).toISOString() }]),
  );
}

/** What a copy says about the friend who gave it. */
export interface FriendOriginRow {
  /** Null when they have taken it back, or the two are no longer friends. */
  friend: TrainingFriendRow | null;
  givenAt: string;
  friendProgrammeId: string | null;
  newer: boolean;
}

/** By the copy's ID. */
export async function friendOriginsOf(
  tx: Tx,
  personId: string,
  programmeId: string | null = null,
): Promise<Map<string, FriendOriginRow>> {
  const { rows } = await tx.execute<FriendOriginRow & { id: string } & Record<string, unknown>>(sql`
    SELECT programme_id AS id, friend, given_at AS "givenAt", origin_id AS "friendProgrammeId",
      newer
    FROM app.friend_copies(${personId}::uuid, ${programmeId}::uuid)`);
  return new Map(
    rows.map(({ id, ...o }) => [id, { ...o, givenAt: new Date(o.givenAt).toISOString() }]),
  );
}

/** The pictures and films of a programme between friends, for one of the two. */
export async function mediaOfFriends(
  tx: Tx,
  friendProgrammeId: string,
  personId: string,
): Promise<MediaRow[]> {
  const { rows } = await tx.execute<MediaDbRow & Record<string, unknown>>(sql`
    SELECT ${SHOWN_MEDIA}
    FROM app.friend_programme_media(${friendProgrammeId}::uuid, ${personId}::uuid) m`);
  return rows.map(toMedia);
}

/** Some of a person's, by ID. */
export async function sealedProgrammes(
  tx: Tx,
  personId: string,
  ids: readonly string[],
): Promise<{ id: string; sealed: string }[]> {
  const { rows } = await tx.execute<{ id: string; sealed: string }>(sql`
    SELECT id, sealed FROM public.training_programmes
    WHERE id = ANY (${`{${ids.join(",")}}`}::uuid[]) AND person_id = ${personId}::uuid`);
  return rows;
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
    WHERE p.id = ${p.id}::uuid AND p.revision = ${p.revision} AND p.given_origin_id IS NULL
      AND p.friend_origin_id IS NULL
    RETURNING ${COLUMNS}`);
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
  /** A report hides it, and keeps it until it is judged (part B). */
  held: boolean;
  createdAt: Date;
}
export type MediaDbRow = Omit<MediaRow, "size" | "createdAt"> & {
  size: string | number;
  createdAt: Date | string;
};

const MEDIA_COLUMNS = sql`m.id, m.person_id AS "personId", m.programme_id AS "programmeId", m.kind,
  m.state, m.shows, m.content_type AS "contentType", m.size, m.has_sound AS "hasSound", m.width,
  m.height, m.seconds, m.created_at AS "createdAt"`;
const MEDIA = sql`${MEDIA_COLUMNS}, m.id = ANY ((SELECT app.training_media_held())::uuid[]) AS held`;
/** Out of a function that leaves out what a report hides. */
export const SHOWN_MEDIA = sql`${MEDIA_COLUMNS}, false AS held`;
export const toMedia = (r: MediaDbRow): MediaRow => ({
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

/**
 * All of a person's, for the export of their data: not one they have deleted
 * and a report between friends keeps (the server's own scope sees it).
 */
export async function mediaOfPerson(tx: Tx, personId: string): Promise<MediaRow[]> {
  const { rows } = await tx.execute<MediaDbRow & Record<string, unknown>>(sql`
    SELECT ${MEDIA} FROM public.training_media m
    WHERE m.person_id = ${personId}::uuid AND m.gone_at IS NULL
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

/**
 * Takes the programme's pictures and films that are not among these out of it:
 * gone, unless others have them by a programme that was given.
 */
export async function releaseOtherMedia(
  tx: Tx,
  programmeId: string,
  keep: readonly string[],
): Promise<void> {
  await tx.execute(sql`SELECT app.release_training_media(${programmeId}::uuid, ${uuids(keep)})`);
}

/** Those that a copy of what a leader gave shows. They are the leader's. */
export async function mediaOfCopy(tx: Tx, programmeId: string): Promise<MediaRow[]> {
  const { rows } = await tx.execute<MediaDbRow & Record<string, unknown>>(
    sql`SELECT ${SHOWN_MEDIA} FROM app.copied_programme_media(${programmeId}::uuid) m`,
  );
  return rows.map(toMedia);
}

/** The person's own that others have by a programme, newest first. */
export async function givenMedia(
  tx: Tx,
  personId: string,
  page: { cursor: string | null; limit: number },
): Promise<MediaRow[]> {
  const { rows } = await tx.execute<MediaDbRow & Record<string, unknown>>(sql`
    SELECT ${SHOWN_MEDIA}
    FROM app.training_media_given(${personId}::uuid, ${page.cursor}::uuid, ${page.limit}) m`);
  return rows.map(toMedia);
}

/**
 * For whoever decides; not while a report about a leader's programme holds it.
 * One that a report between friends holds is gone all the same: nobody tells
 * its owner that there is one.
 */
export async function deleteMedia(tx: Tx, id: string): Promise<boolean> {
  const { rows } = await tx.execute<{ gone: number }>(
    sql`SELECT app.delete_training_media(ARRAY[${id}::uuid]) AS gone`,
  );
  return rows[0]!.gone > 0;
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

/** The given programme that a copy was made of; null for one's own. */
export async function copySource(
  tx: Tx,
  id: string,
): Promise<{ originId: string; revision: number } | null> {
  const { rows } = await tx.execute<{ originId: string; revision: number }>(sql`
    SELECT given_origin_id AS "originId", given_revision AS revision
    FROM public.training_programmes WHERE id = ${id}::uuid AND given_origin_id IS NOT NULL`);
  return rows[0] ?? null;
}
