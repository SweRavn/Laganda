// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes that a leader gives (P3.38 part B, migration 0211).
// Everything is read through app.given_programmes_open(), which asks at every
// request who the acting person is to a programme; what does not open is not
// in its answer. The contents are sealed; this file never sees them in plain
// text.
import { sql, type Tx } from "@laganda/db";
import { GIVEN_PROGRAMME_LIMITS } from "@laganda/shared";

import {
  type MediaDbRow,
  type MediaRow,
  SHOWN_MEDIA,
  toMedia,
} from "./training-programmes.repository.ts";

/** A uuid[] parameter. */
const uuids = (ids: readonly string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`;

export interface GivenAnswer {
  personId: string;
  answer: "added" | "put_aside";
  /** The person's copy, and the revision it was made from. */
  programmeId: string | null;
  revision: number | null;
}

export interface GivenRow {
  id: string;
  clubId: string;
  clubName: string;
  groupId: string;
  groupName: string;
  authorId: string;
  forPersonId: string | null;
  revision: number;
  /** Only when the whole was asked for. */
  sealed: string | null;
  sealedHead: string;
  createdAt: Date;
  updatedAt: Date;
  isAuthor: boolean;
  leads: boolean;
  /** The caller and their children under 18 that it is for. */
  recipients: string[];
  answers: GivenAnswer[];
  added: number | null;
}

/** Those of these that the caller opens now, newest first. */
export async function openGiven(
  tx: Tx,
  ids: readonly string[],
  whole = false,
): Promise<GivenRow[]> {
  if (ids.length === 0) return [];
  const { rows } = await tx.execute<
    Omit<GivenRow, "createdAt" | "updatedAt"> & {
      createdAt: string | Date;
      updatedAt: string | Date;
    } & Record<string, unknown>
  >(sql`
    SELECT id, club_id AS "clubId", club_name AS "clubName", group_id AS "groupId",
      group_name AS "groupName", author_person_id AS "authorId", for_person_id AS "forPersonId",
      revision, sealed, sealed_head AS "sealedHead", created_at AS "createdAt",
      updated_at AS "updatedAt", is_author AS "isAuthor", leads, recipients, answers, added
    FROM app.given_programmes_open(${uuids(ids)}, ${whole})`);
  return rows.map((r) => ({
    ...r,
    createdAt: new Date(r.createdAt),
    updatedAt: new Date(r.updatedAt),
  }));
}

/** The latest that somebody has got and not added. */
export async function waitingFor(tx: Tx, personId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ ids: string[] }>(
    sql`SELECT app.given_programmes_waiting(${personId}::uuid) AS ids`,
  );
  return rows[0]!.ids;
}

/** A page of a team's, or of what the caller has given single persons in the group. */
export async function givenPage(
  tx: Tx,
  group: { clubId: string; groupId: string },
  authorOfOnes: string | null,
  page: { cursor: string | null; limit: number },
): Promise<string[]> {
  const which =
    authorOfOnes === null
      ? sql`p.for_person_id IS NULL`
      : sql`p.for_person_id IS NOT NULL AND p.author_person_id = ${authorOfOnes}::uuid`;
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT p.id FROM public.given_programmes p
    WHERE p.club_id = ${group.clubId}::uuid AND p.group_id = ${group.groupId}::uuid AND ${which}
      AND (${page.cursor}::uuid IS NULL OR p.id < ${page.cursor}::uuid)
    ORDER BY p.id DESC LIMIT ${page.limit}`);
  return rows.map((r) => r.id);
}

export async function givenByClientId(
  tx: Tx,
  authorId: string,
  clientId: string,
): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT id FROM public.given_programmes
    WHERE author_person_id = ${authorId}::uuid AND client_id = ${clientId}::uuid`);
  return rows[0]?.id ?? null;
}

export interface NewGiven {
  id: string;
  clubId: string;
  groupId: string;
  authorId: string;
  forPersonId: string | null;
  clientId: string;
  sealed: string;
  sealedHead: string;
  /** Planned weeks: the writer's last day of one for one person. */
  weeks: number;
}

/** The writer's last day: planned weeks after `from`, and then the months. */
const readableUntil = (from: ReturnType<typeof sql>, weeks: number) =>
  sql`((${from})::date + ${weeks}::int * 7
    + make_interval(months => ${GIVEN_PROGRAMME_LIMITS.writerMonths}))::date`;

/** False when there are as many as fit already. */
export async function insertGiven(tx: Tx, g: NewGiven): Promise<boolean> {
  const { perTeam, perPerson } = GIVEN_PROGRAMME_LIMITS;
  const fits =
    g.forPersonId === null
      ? sql`(SELECT count(*) FROM public.given_programmes t WHERE t.club_id = ${g.clubId}::uuid
          AND t.group_id = ${g.groupId}::uuid AND t.for_person_id IS NULL) < ${perTeam}`
      : sql`(SELECT count(*) FROM public.given_programmes t
          WHERE t.for_person_id = ${g.forPersonId}::uuid AND t.author_person_id = ${g.authorId}::uuid
            AND t.group_id = ${g.groupId}::uuid) < ${perPerson}`;
  const { rows } = await tx.execute(sql`
    INSERT INTO public.given_programmes (id, club_id, group_id, author_person_id, for_person_id,
      client_id, sealed, sealed_head, readable_until)
    SELECT ${g.id}::uuid, ${g.clubId}::uuid, ${g.groupId}::uuid, ${g.authorId}::uuid,
      ${g.forPersonId}::uuid, ${g.clientId}::uuid, ${g.sealed}, ${g.sealedHead},
      CASE WHEN ${g.forPersonId}::uuid IS NOT NULL
        THEN ${readableUntil(sql`now() AT TIME ZONE 'UTC'`, g.weeks)} END
    WHERE ${fits} RETURNING 1`);
  return rows.length > 0;
}

/** False when it is gone or another revision by now. The person's copy is not touched. */
export async function updateGiven(
  tx: Tx,
  g: { id: string; revision: number; sealed: string; sealedHead: string; weeks: number },
): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE public.given_programmes p SET sealed = ${g.sealed}, sealed_head = ${g.sealedHead},
      revision = p.revision + 1,
      readable_until = CASE WHEN p.for_person_id IS NOT NULL
        THEN ${readableUntil(sql`p.created_at AT TIME ZONE 'UTC'`, g.weeks)} END
    WHERE p.id = ${g.id}::uuid AND p.revision = ${g.revision} RETURNING 1`);
  return rows.length > 0;
}

/** With its pictures and films, for everybody; the texts that people have added stay theirs. */
export async function takeBack(tx: Tx, id: string): Promise<boolean> {
  const { rows } = await tx.execute<{ done: boolean }>(
    sql`SELECT app.take_back_given_programme(${id}::uuid) AS done`,
  );
  return rows[0]!.done;
}

/** Puts exactly these pictures and films in it; those that are missing here are not the caller's. */
export async function useMedia(
  tx: Tx,
  givenId: string,
  ids: readonly string[],
): Promise<{ id: string; kind: string; byMinor: boolean }[]> {
  const { rows } = await tx.execute<{ id: string; kind: string; byMinor: boolean }>(sql`
    SELECT id, kind, by_minor AS "byMinor"
    FROM app.use_given_media(${givenId}::uuid, ${uuids(ids)})`);
  return rows;
}

export async function mediaOfGiven(tx: Tx, id: string): Promise<MediaRow[]> {
  const { rows } = await tx.execute<MediaDbRow & Record<string, unknown>>(
    sql`SELECT ${SHOWN_MEDIA} FROM app.given_programme_media(${id}::uuid) m`,
  );
  return rows.map(toMedia);
}

export async function personProgrammesOn(tx: Tx, clubId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ is_on: boolean }>(
    sql`SELECT app.person_programmes_on(${clubId}::uuid) AS is_on`,
  );
  return rows[0]!.is_on;
}

export async function setPersonProgrammesOn(tx: Tx, clubId: string, on: boolean): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.club_training_settings (club_id, person_programmes_on)
    VALUES (${clubId}::uuid, ${on})
    ON CONFLICT (club_id) DO UPDATE SET person_programmes_on = excluded.person_programmes_on`);
}

// --- The person's -------------------------------------------------------------------------------

/** The person's copy, if there is one: with the same client ID, which is the given one's. */
export async function copyOf(
  tx: Tx,
  personId: string,
  givenId: string,
): Promise<{ id: string; revision: number } | null> {
  const { rows } = await tx.execute<{ id: string; revision: number }>(sql`
    SELECT id, given_revision AS revision FROM public.training_programmes
    WHERE person_id = ${personId}::uuid AND client_id = ${givenId}::uuid
      AND given_origin_id = ${givenId}::uuid`);
  return rows[0] ?? null;
}

export interface NewCopy {
  id: string;
  personId: string;
  sealed: string;
  from: Pick<GivenRow, "id" | "revision" | "updatedAt" | "clubId" | "authorId" | "forPersonId">;
}

/** False when the person has `max` programmes. Their consent is held (lockConsent). */
export async function insertCopy(tx: Tx, c: NewCopy, max: number): Promise<boolean> {
  const { from } = c;
  const { rows } = await tx.execute(sql`
    INSERT INTO public.training_programmes (id, person_id, client_id, sealed, given_origin_id,
      given_revision, given_at, given_club_id, given_by_person_id, given_to_one)
    SELECT ${c.id}::uuid, ${c.personId}::uuid, ${from.id}::uuid, ${c.sealed}, ${from.id}::uuid,
      ${from.revision}, ${from.updatedAt.toISOString()}::timestamptz, ${from.clubId}::uuid,
      ${from.authorId}::uuid, ${from.forPersonId !== null}
    WHERE (SELECT count(*) FROM public.training_programmes t
      WHERE t.person_id = ${c.personId}::uuid) < ${max}
    RETURNING 1`);
  return rows.length > 0;
}

/** Added again after the leader changed it. */
export async function replaceCopy(tx: Tx, c: NewCopy): Promise<void> {
  await tx.execute(sql`
    UPDATE public.training_programmes p SET sealed = ${c.sealed}, revision = p.revision + 1,
      given_revision = ${c.from.revision}, given_at = ${c.from.updatedAt.toISOString()}::timestamptz
    WHERE p.id = ${c.id}::uuid`);
}

/** The copy shows what the given one does. False: that one is gone or changed since it was read. */
export async function copyMedia(
  tx: Tx,
  given: { id: string; revision: number },
  copyId: string,
): Promise<boolean> {
  const { rows } = await tx.execute<{ done: boolean }>(sql`
    SELECT app.copy_given_media(${given.id}::uuid, ${given.revision}, ${copyId}::uuid) AS done`);
  return rows[0]!.done;
}

export async function putAnswer(
  tx: Tx,
  a: {
    givenId: string;
    personId: string;
    answer: GivenAnswer["answer"];
    programmeId: string | null;
    textVersion: number | null;
    by: string;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.given_programme_answers (given_programme_id, person_id, answer,
      programme_id, text_version, answered_by_person_id, by_guardian)
    VALUES (${a.givenId}::uuid, ${a.personId}::uuid, ${a.answer}, ${a.programmeId}::uuid,
      ${a.textVersion}, ${a.by}::uuid, ${a.by !== a.personId})
    ON CONFLICT (given_programme_id, person_id) DO UPDATE SET answer = excluded.answer,
      programme_id = excluded.programme_id, text_version = excluded.text_version,
      answered_by_person_id = excluded.answered_by_person_id, by_guardian = excluded.by_guardian`);
}

// --- The data export ----------------------------------------------------------------------------

/** What somebody has given, but not to whom or whether it was added. */
export async function writtenGiven(
  tx: Tx,
  clubId: string,
  authorId: string,
): Promise<{ id: string; groupId: string; toOne: boolean; sealed: string; createdAt: Date }[]> {
  const { rows } = await tx.execute<{
    id: string;
    group_id: string;
    to_one: boolean;
    sealed: string;
    created_at: string | Date;
  }>(sql`
    SELECT id, group_id, for_person_id IS NOT NULL AS to_one, sealed, created_at
    FROM public.given_programmes 
    WHERE club_id = ${clubId}::uuid AND author_person_id = ${authorId}::uuid ORDER BY id`);
  return rows.map((r) => ({
    id: r.id,
    groupId: r.group_id,
    toOne: r.to_one,
    sealed: r.sealed,
    createdAt: new Date(r.created_at),
  }));
}

export async function answersOf(
  tx: Tx,
  personId: string,
): Promise<{ givenProgrammeId: string; answer: string; textVersion: number | null; at: Date }[]> {
  const { rows } = await tx.execute<{
    given_programme_id: string;
    answer: string;
    text_version: number | null;
    updated_at: string | Date;
  }>(sql`
    SELECT given_programme_id, answer, text_version, updated_at
    FROM public.given_programme_answers WHERE person_id = ${personId}::uuid ORDER BY id`);
  return rows.map((r) => ({
    givenProgrammeId: r.given_programme_id,
    answer: r.answer,
    textVersion: r.text_version,
    at: new Date(r.updated_at),
  }));
}
