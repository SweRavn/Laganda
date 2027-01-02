// SPDX-License-Identifier: AGPL-3.0-only
// Films for the team's own learning (P4.1): the module's own tables. What the
// check needs about an activity is read by app.film_facts, the same way for
// the API, the policies and the worker.

import { sql, type Tx } from "@laganda/db";
import type {
  FilmCodec,
  FilmContentType,
  FilmFactsRow,
  FilmMakers,
  FilmRequestKind,
  FilmRequestOutcome,
  FilmSettingsRow,
  FilmState,
} from "@laganda/shared";

/** A uuid[] parameter. */
const uuidArray = (ids: readonly string[]) => `{${[...new Set(ids)].join(",")}}`;

export async function lockActivity(tx: Tx, activityId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`film:${activityId}`}, 0))`);
}

export async function facts(
  tx: Tx,
  clubId: string,
  activityId: string,
): Promise<FilmFactsRow | null> {
  const { rows } = await tx.execute<{ facts: FilmFactsRow | null }>(
    sql`SELECT app.film_facts(${clubId}::uuid, ${activityId}::uuid) AS facts`,
  );
  return rows[0]?.facts ?? null;
}

// --- Settings ---------------------------------------------------------------------------

export interface ClubRow {
  settings: FilmSettingsRow;
  slug: string;
  country: string;
  seconds: number;
}
/** The club's settings, and how much film it keeps now. */
export async function clubSettings(tx: Tx, clubId: string): Promise<ClubRow | null> {
  const { rows } = await tx.execute<{
    learning_on: boolean | null;
    who_may_film: FilmMakers | null;
    learning_keep_days: number | null;
    slug: string;
    country: string;
    seconds: string;
  }>(sql`
    SELECT s.learning_on, s.who_may_film, s.learning_keep_days, c.slug, c.country,
      (SELECT coalesce(sum(f.seconds), 0) FROM public.films f
       WHERE f.club_id = c.id AND f.state NOT IN ('taken_down', 'refused')) AS seconds
    FROM public.clubs c
    LEFT JOIN public.video_settings s ON s.club_id = c.id AND s.group_id IS NULL
    WHERE c.id = ${clubId}`);
  const row = rows[0];
  return row
    ? {
        settings: {
          learningOn: row.learning_on,
          whoMayFilm: row.who_may_film,
          keepDays: row.learning_keep_days,
        },
        slug: row.slug,
        country: row.country,
        seconds: Number(row.seconds),
      }
    : null;
}

export interface SettingsPatch {
  learningOn: boolean | null;
  whoMayFilm: FilmMakers | null;
  keepDays: number | null;
  underAgeReason: string | null;
}
export async function putSettings(
  tx: Tx,
  clubId: string,
  groupId: string | null,
  values: SettingsPatch,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.video_settings (club_id, group_id, learning_on, who_may_film,
      learning_keep_days, under_age_reason)
    VALUES (${clubId}, ${groupId}, ${values.learningOn}, ${values.whoMayFilm},
      ${values.keepDays}, ${values.underAgeReason})
    ON CONFLICT (club_id, group_id) DO UPDATE SET learning_on = EXCLUDED.learning_on,
      who_may_film = EXCLUDED.who_may_film, learning_keep_days = EXCLUDED.learning_keep_days,
      under_age_reason = EXCLUDED.under_age_reason`);
}

/** Fewer days: the films already there go sooner too, but for those kept longer. */
export async function shortenFilms(tx: Tx, clubId: string, days: number): Promise<void> {
  await tx.execute(sql`
    UPDATE public.films f
    SET keep_until = ((f.created_at AT TIME ZONE c.time_zone)::date + ${days}::int)
    FROM public.clubs c
    WHERE f.club_id = ${clubId} AND c.id = f.club_id AND NOT f.kept_longer
      AND f.keep_until > ((f.created_at AT TIME ZONE c.time_zone)::date + ${days}::int)`);
}

export interface GroupRow {
  country: string;
  club: FilmSettingsRow | null;
  /** The group's own row first, when it has one, then those above it. */
  chain: (FilmSettingsRow & { own: boolean })[];
  underAgeReason: string | null;
  underAge: boolean;
  chosen: string[];
}
/** A group's settings with those above it. `learningAge`: of the club's country. */
export async function groupSettings(
  tx: Tx,
  clubId: string,
  groupId: string,
  learningAgeOf: (country: string) => number,
): Promise<GroupRow | null> {
  const { rows } = await tx.execute<{
    country: string;
    club: FilmSettingsRow | null;
    chain: (FilmSettingsRow & { own: boolean })[];
    reason: string | null;
    youngest: string | null;
    unknown_age: boolean | null;
    today: string;
    chosen: string[];
  }>(sql`
    SELECT c.country, (now() AT TIME ZONE c.time_zone)::date::text AS today,
      (SELECT jsonb_build_object('learningOn', s.learning_on, 'whoMayFilm', s.who_may_film,
          'keepDays', s.learning_keep_days)
        FROM public.video_settings s WHERE s.club_id = c.id AND s.group_id IS NULL) AS club,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('learningOn', s.learning_on,
          'whoMayFilm', s.who_may_film, 'keepDays', s.learning_keep_days,
          'own', ga.depth = 0) ORDER BY ga.depth), '[]')
        FROM public.group_ancestors ga
        JOIN public.video_settings s ON s.club_id = c.id AND s.group_id = ga.ancestor_id
        WHERE ga.group_id = ${groupId}) AS chain,
      (SELECT s.under_age_reason FROM public.video_settings s
        WHERE s.club_id = c.id AND s.group_id = ${groupId}) AS reason,
      m.youngest::text, m.unknown_age,
      ARRAY(SELECT v.person_id FROM public.video_makers v
        WHERE v.group_id = ${groupId} AND EXISTS (SELECT 1 FROM public.group_memberships gm
          WHERE gm.group_id = v.group_id AND gm.person_id = v.person_id AND gm.valid_to IS NULL
            AND NOT gm.guest)
        ORDER BY v.person_id) AS chosen
    FROM public.clubs c
    CROSS JOIN LATERAL (
      SELECT max(p.birth_date) AS youngest, bool_or(p.birth_date IS NULL) AS unknown_age
      FROM public.group_memberships gm JOIN public.people p ON p.id = gm.person_id
      WHERE gm.club_id = c.id AND gm.group_id = ${groupId} AND gm.valid_to IS NULL
        AND gm.participates) m
    WHERE c.id = ${clubId}`);
  const row = rows[0];
  if (!row) return null;
  return {
    country: row.country,
    club: row.club,
    chain: row.chain,
    underAgeReason: row.reason,
    underAge:
      row.unknown_age === true ||
      (row.youngest !== null && isYoung(row.youngest, row.today, learningAgeOf(row.country))),
    chosen: row.chosen,
  };
}
const isYoung = (birthDate: string, on: string, age: number) => {
  const [y, rest] = [Number(birthDate.slice(0, 4)), birthDate.slice(4)];
  return `${y + age}${rest}` > on;
};

export async function setChosen(
  tx: Tx,
  clubId: string,
  groupId: string,
  personIds: readonly string[],
): Promise<boolean> {
  await tx.execute(sql`
    DELETE FROM public.video_makers
    WHERE club_id = ${clubId} AND group_id = ${groupId}
      AND person_id <> ALL (${uuidArray(personIds)}::uuid[])`);
  await tx.execute(sql`
    INSERT INTO public.video_makers (club_id, group_id, person_id)
    SELECT DISTINCT gm.club_id, gm.group_id, gm.person_id FROM public.group_memberships gm
    WHERE gm.club_id = ${clubId} AND gm.group_id = ${groupId} AND gm.valid_to IS NULL
      AND NOT gm.guest AND gm.person_id = ANY (${uuidArray(personIds)}::uuid[])
    ON CONFLICT (group_id, person_id) DO NOTHING`);
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.video_makers
    WHERE club_id = ${clubId} AND group_id = ${groupId}`);
  // Somebody who is not in the group was named.
  return rows[0]!.n === new Set(personIds).size;
}

// --- "Ska inte filmas" ---------------------------------------------------------------------

export interface ObjectionRow {
  clubId: string;
  clubName: string;
  country: string;
  timeZone: string;
  objected: boolean;
}
/** The clubs a person is in that film, or where they have said no (withActor). */
export async function objections(tx: Tx, personId: string): Promise<ObjectionRow[]> {
  const { rows } = await tx.execute<{
    club_id: string;
    name: string;
    country: string;
    time_zone: string;
    objected: boolean;
  }>(sql`
    SELECT c.id AS club_id, c.name, c.country, c.time_zone, o.id IS NOT NULL AS objected
    FROM public.clubs c
    LEFT JOIN public.film_objections o ON o.club_id = c.id AND o.person_id = ${personId}
    LEFT JOIN public.video_settings s ON s.club_id = c.id AND s.group_id IS NULL
    WHERE c.id = ANY ((SELECT app.my_clubs_for(ARRAY[${personId}::uuid]))::uuid[])
      AND (o.id IS NOT NULL OR s.learning_on)
    ORDER BY lower(c.name), c.id`);
  return rows.map((r) => ({
    clubId: r.club_id,
    clubName: r.name,
    country: r.country,
    timeZone: r.time_zone,
    objected: r.objected,
  }));
}

export interface DecidingRow {
  birthDate: string | null;
  /** Somebody is their guardian now. */
  hasGuardian: boolean;
}
/** What decides who may answer for the person; null: not somebody the caller sees. */
export async function whoDecides(tx: Tx, personId: string): Promise<DecidingRow | null> {
  const { rows } = await tx.execute<{ birth_date: string | null; has_guardian: boolean }>(sql`
    SELECT p.birth_date::text, p.birth_date IS NULL AND EXISTS (SELECT 1 FROM public.guardianships g
        WHERE g.ward_person_id = p.id AND g.status = 'active' AND g.valid_to IS NULL) AS has_guardian
    FROM public.people p WHERE p.id = ${personId}`);
  const row = rows[0];
  return row ? { birthDate: row.birth_date, hasGuardian: row.has_guardian } : null;
}

export async function setObjection(
  tx: Tx,
  clubId: string,
  personId: string,
  objected: boolean,
): Promise<boolean> {
  const { rows } = await tx.execute<{ id: string }>(
    objected
      ? sql`INSERT INTO public.film_objections (club_id, person_id) VALUES (${clubId}, ${personId})
            ON CONFLICT (club_id, person_id) DO NOTHING RETURNING id`
      : sql`DELETE FROM public.film_objections
            WHERE club_id = ${clubId} AND person_id = ${personId} RETURNING id`,
  );
  return rows.length > 0;
}

// --- Films ----------------------------------------------------------------------------------

export interface FilmRow {
  id: string;
  clubId: string;
  activityId: string;
  madeBy: string | null;
  state: FilmState;
  contentType: FilmContentType;
  size: number;
  seconds: number;
  hasSound: boolean;
  codec: FilmCodec | null;
  uploadId: string | null;
  keepUntil: string;
  /** The day it was sent, in the club's time. */
  sentOn: string;
  createdAt: Date;
  /** Those a leader has said are not in the picture. */
  cleared: string[];
}

const filmColumns = sql`
  f.id, f.club_id, f.activity_id, f.made_by_person_id, f.state, f.content_type, f.size, f.seconds,
  f.has_sound, f.codec, f.upload_id, f.keep_until::text, f.created_at,
  (f.created_at AT TIME ZONE (SELECT c.time_zone FROM public.clubs c WHERE c.id = f.club_id))::date::text
    AS sent_on,
  ARRAY(SELECT x.person_id FROM public.film_clearances x WHERE x.film_id = f.id) AS cleared`;

interface FilmDbRow extends Record<string, unknown> {
  id: string;
  club_id: string;
  activity_id: string;
  made_by_person_id: string | null;
  state: FilmState;
  content_type: FilmContentType;
  size: string;
  seconds: number;
  has_sound: boolean;
  codec: FilmCodec | null;
  upload_id: string | null;
  keep_until: string;
  sent_on: string;
  created_at: string | Date;
  cleared: string[];
}
const toFilm = (r: FilmDbRow): FilmRow => ({
  id: r.id,
  clubId: r.club_id,
  activityId: r.activity_id,
  madeBy: r.made_by_person_id,
  state: r.state,
  contentType: r.content_type,
  size: Number(r.size),
  seconds: r.seconds,
  hasSound: r.has_sound,
  codec: r.codec,
  uploadId: r.upload_id,
  keepUntil: r.keep_until,
  sentOn: r.sent_on,
  createdAt: new Date(r.created_at),
  cleared: r.cleared,
});

/** An activity's films, the newest first: at most 20, and those refused. */
export async function films(tx: Tx, clubId: string, activityId: string): Promise<FilmRow[]> {
  const { rows } = await tx.execute<FilmDbRow>(sql`
    SELECT ${filmColumns} FROM public.films f
    WHERE f.club_id = ${clubId} AND f.activity_id = ${activityId} AND f.state <> 'taken_down'
    ORDER BY f.created_at DESC, f.id DESC LIMIT 60`);
  return rows.map(toFilm);
}

export async function film(
  tx: Tx,
  clubId: string,
  filmId: string,
  lock = false,
): Promise<FilmRow | null> {
  const { rows } = await tx.execute<FilmDbRow>(sql`
    SELECT ${filmColumns} FROM public.films f WHERE f.club_id = ${clubId} AND f.id = ${filmId}
    ${lock ? sql`FOR UPDATE OF f` : sql``}`);
  return rows[0] ? toFilm(rows[0]) : null;
}

/** Whether the ID is taken, in any club the caller can see or not. */
export async function insertFilm(
  tx: Tx,
  values: {
    id: string;
    clubId: string;
    activityId: string;
    madeBy: string;
    contentType: FilmContentType;
    size: number;
    seconds: number;
    hasSound: boolean;
    keepUntil: string;
  },
): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    INSERT INTO public.films (id, club_id, activity_id, made_by_person_id, content_type, size,
      seconds, has_sound, keep_until)
    VALUES (${values.id}, ${values.clubId}, ${values.activityId}, ${values.madeBy},
      ${values.contentType}, ${values.size}, ${values.seconds}, ${values.hasSound},
      ${values.keepUntil})
    ON CONFLICT (id) DO NOTHING RETURNING id`);
  return rows.length > 0;
}

/** How many films an activity has, and the club's seconds of film. */
export async function filled(
  tx: Tx,
  clubId: string,
  activityId: string,
): Promise<{ films: number; seconds: number }> {
  const { rows } = await tx.execute<{ films: number; seconds: string }>(sql`
    SELECT count(*) FILTER (WHERE f.activity_id = ${activityId})::int AS films,
      coalesce(sum(f.seconds), 0) AS seconds
    FROM public.films f
    WHERE f.club_id = ${clubId} AND f.state NOT IN ('taken_down', 'refused')`);
  return { films: rows[0]!.films, seconds: Number(rows[0]!.seconds) };
}

export async function setUpload(
  tx: Tx,
  clubId: string,
  filmId: string,
  uploadId: string,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.films SET upload_id = ${uploadId}
    WHERE club_id = ${clubId} AND id = ${filmId} AND state = 'uploading'`);
}

export async function setReceived(tx: Tx, clubId: string, filmId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE public.films SET state = 'processing', upload_id = NULL
    WHERE club_id = ${clubId} AND id = ${filmId} AND state = 'uploading' RETURNING id`);
  return rows.length > 0;
}

export async function setTakenDown(tx: Tx, clubId: string, filmId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE public.films SET state = 'taken_down', taken_down_at = now()
    WHERE club_id = ${clubId} AND id = ${filmId} AND state <> 'taken_down' RETURNING id`);
  return rows.length > 0;
}

export async function insertClearances(
  tx: Tx,
  clubId: string,
  filmId: string,
  personIds: readonly string[],
  by: string,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.film_clearances (club_id, film_id, person_id, cleared_by_person_id)
    SELECT ${clubId}, ${filmId}, x, ${by} FROM unnest(${uuidArray(personIds)}::uuid[]) x
    ON CONFLICT (film_id, person_id) DO NOTHING`);
}

/** Kept by the leaders: until a day of their own, also when its maker is erased. */
export async function keepLonger(
  tx: Tx,
  clubId: string,
  filmId: string,
  keepUntil: string,
  by: string,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.films SET keep_until = ${keepUntil}, kept_longer = true,
      taken_over_by_person_id = ${by}
    WHERE club_id = ${clubId} AND id = ${filmId}`);
}

// --- The other club --------------------------------------------------------------------------

export interface AgreementRow {
  id: string;
  answer: "yes" | "no" | null;
  /** As they wrote it on the link's page, sealed. */
  nameSealed: string | null;
  roleSealed: string | null;
  answeredAt: Date | null;
  team: { club: string; team: string } | null;
}
export async function agreement(
  tx: Tx,
  clubId: string,
  activityId: string,
): Promise<AgreementRow | null> {
  const { rows } = await tx.execute<{
    id: string;
    answer: "yes" | "no" | null;
    answered_name_sealed: string | null;
    answered_role_sealed: string | null;
    answered_at: string | Date | null;
    club_name: string | null;
    group_name: string | null;
  }>(sql`
    SELECT f.id, f.answer, f.answered_name_sealed, f.answered_role_sealed, f.answered_at,
      t.club_name, t.group_name
    FROM public.film_agreements f
    LEFT JOIN LATERAL app.film_asked_team(f.activity_id) t ON f.other_group_id IS NOT NULL
    WHERE f.club_id = ${clubId} AND f.activity_id = ${activityId}`);
  const row = rows[0];
  return row
    ? {
        id: row.id,
        answer: row.answer,
        nameSealed: row.answered_name_sealed,
        roleSealed: row.answered_role_sealed,
        answeredAt: row.answered_at ? new Date(row.answered_at) : null,
        team:
          row.club_name !== null && row.group_name !== null
            ? { club: row.club_name, team: row.group_name }
            : null,
      }
    : null;
}

/** Asks (again): another way of asking, or a new link, forgets the answer to the old. */
export async function ask(
  tx: Tx,
  values: {
    clubId: string;
    activityId: string;
    askedBy: string;
    keepDays: number;
    team: { clubId: string; groupId: string } | null;
    keyHash: string | null;
  },
): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.film_agreements (club_id, activity_id, asked_by_person_id, keep_days,
      other_club_id, other_group_id, key_hash)
    VALUES (${values.clubId}, ${values.activityId}, ${values.askedBy}, ${values.keepDays},
      ${values.team?.clubId ?? null}, ${values.team?.groupId ?? null}, ${values.keyHash})
    ON CONFLICT (club_id, activity_id) DO UPDATE SET asked_by_person_id = EXCLUDED.asked_by_person_id,
      keep_days = EXCLUDED.keep_days, other_club_id = EXCLUDED.other_club_id,
      other_group_id = EXCLUDED.other_group_id, key_hash = EXCLUDED.key_hash,
      answer = NULL, answered_at = NULL, answered_name_sealed = NULL,
      answered_role_sealed = NULL, answered_by_person_id = NULL
    RETURNING id`);
  return rows[0]!.id;
}

export interface OpponentRow {
  clubId: string;
  club: string;
  groupId: string;
  team: string;
}
export async function opponents(tx: Tx, query: string): Promise<OpponentRow[]> {
  const { rows } = await tx.execute<{
    club_id: string;
    club_name: string;
    group_id: string;
    group_name: string;
  }>(sql`SELECT * FROM app.film_opponents(${query}) LIMIT 100`);
  return rows.map((r) => ({
    clubId: r.club_id,
    club: r.club_name,
    groupId: r.group_id,
    team: r.group_name,
  }));
}

export interface QuestionRow {
  id: string;
  club: string;
  team: string;
  startsAt: Date;
  endsAt: Date;
  timeZone: string;
  keepDays: number;
  answer: "yes" | "no" | null;
}
/** What other clubs have asked the team, for matches not long over. */
export async function questions(tx: Tx, groupId: string): Promise<QuestionRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    club_name: string;
    team_name: string;
    starts_at: string | Date;
    ends_at: string | Date;
    time_zone: string;
    keep_days: number;
    answer: "yes" | "no" | null;
  }>(sql`SELECT * FROM app.film_questions(${groupId}::uuid) ORDER BY starts_at DESC`);
  return rows.map((r) => ({
    id: r.id,
    club: r.club_name,
    team: r.team_name,
    startsAt: new Date(r.starts_at),
    endsAt: new Date(r.ends_at),
    timeZone: r.time_zone,
    keepDays: r.keep_days,
    answer: r.answer,
  }));
}

/** Of the team now: those who "ska inte filmas", an objection or a protected identity alike. */
export async function refusingIn(tx: Tx, clubId: string, groupId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT DISTINCT gm.person_id FROM public.group_memberships gm
    LEFT JOIN public.people p ON p.id = gm.person_id
    LEFT JOIN public.club_profiles cp ON cp.club_id = gm.club_id AND cp.person_id = gm.person_id
    LEFT JOIN public.film_objections o ON o.club_id = gm.club_id AND o.person_id = gm.person_id
    WHERE gm.club_id = ${clubId} AND gm.group_id = ${groupId} AND gm.valid_to IS NULL
      AND (coalesce(p.protected_identity, false) OR coalesce(cp.protected_identity_club, false)
        OR o.id IS NOT NULL)
    ORDER BY gm.person_id`);
  return rows.map((r) => r.person_id);
}

export async function answerQuestion(
  tx: Tx,
  groupId: string,
  agreementId: string,
  answer: "yes" | "no",
): Promise<boolean> {
  const { rows } = await tx.execute<{ club: string | null }>(sql`
    SELECT app.answer_film_question(${groupId}::uuid, ${agreementId}::uuid, ${answer}) AS club`);
  return rows[0]!.club !== null;
}

export interface KeyRow {
  id: string;
  clubId: string;
  activityId: string;
  club: string;
  team: string;
  opponent: string | null;
  startsAt: Date;
  endsAt: Date;
  timeZone: string;
  keepDays: number;
  answer: "yes" | "no" | null;
}
export async function agreementByKey(tx: Tx, keyHash: string): Promise<KeyRow | null> {
  const { rows } = await tx.execute<{
    id: string;
    club_id: string;
    activity_id: string;
    club_name: string;
    team_name: string | null;
    opponent: string | null;
    starts_at: string | Date;
    ends_at: string | Date;
    time_zone: string;
    keep_days: number;
    answer: "yes" | "no" | null;
  }>(sql`SELECT * FROM app.film_agreement_by_key(${keyHash})`);
  const r = rows[0];
  return r
    ? {
        id: r.id,
        clubId: r.club_id,
        activityId: r.activity_id,
        club: r.club_name,
        team: r.team_name ?? "",
        opponent: r.opponent,
        startsAt: new Date(r.starts_at),
        endsAt: new Date(r.ends_at),
        timeZone: r.time_zone,
        keepDays: r.keep_days,
        answer: r.answer,
      }
    : null;
}

export async function answerByKey(
  tx: Tx,
  clubId: string,
  agreementId: string,
  values: { answer: "yes" | "no"; nameSealed: string; roleSealed: string },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.film_agreements SET answer = ${values.answer}, answered_at = now(),
      answered_name_sealed = ${values.nameSealed}, answered_role_sealed = ${values.roleSealed}
    WHERE club_id = ${clubId} AND id = ${agreementId}`);
}

export async function info(
  tx: Tx,
  slug: string,
): Promise<{ clubId: string; club: string; keepDays: number; contactEmail: string | null } | null> {
  const { rows } = await tx.execute<{
    club_id: string;
    club_name: string;
    keep_days: number;
    contact_email: string | null;
  }>(sql`SELECT * FROM app.film_info(${slug})`);
  const r = rows[0];
  return r
    ? {
        clubId: r.club_id,
        club: r.club_name,
        keepDays: r.keep_days,
        contactEmail: r.contact_email,
      }
    : null;
}

// --- Requests ----------------------------------------------------------------------------------

export interface RequestRow {
  id: string;
  kind: FilmRequestKind;
  createdAt: Date;
  aboutSealed: string | null;
  contactSealed: string | null;
  activityId: string | null;
  filmId: string | null;
  outcome: FilmRequestOutcome | null;
  closedAt: Date | null;
}
/** How many wait about the same thing: a film reported, a match, or no match named. */
export async function requestsWaiting(
  tx: Tx,
  clubId: string,
  about: { kind: FilmRequestKind; activityId: string | null; filmId: string | null },
): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.film_removal_requests
    WHERE club_id = ${clubId} AND closed_at IS NULL AND kind = ${about.kind}
      AND ${about.activityId ? sql`activity_id = ${about.activityId}` : sql`activity_id IS NULL`}
      AND ${about.filmId ? sql`film_id = ${about.filmId}` : sql`film_id IS NULL`}`);
  return rows[0]!.n;
}

export async function insertRequest(
  tx: Tx,
  values: {
    id: string;
    clubId: string;
    kind: FilmRequestKind;
    activityId: string | null;
    filmId: string | null;
    aboutSealed: string | null;
    contactSealed: string | null;
    askedBy: string | null;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.film_removal_requests (id, club_id, kind, activity_id, film_id,
      about_sealed, contact_sealed, asked_by_person_id)
    VALUES (${values.id}, ${values.clubId}, ${values.kind}, ${values.activityId}, ${values.filmId},
      ${values.aboutSealed}, ${values.contactSealed}, ${values.askedBy})`);
}

const requestColumns = sql`id, kind, created_at, about_sealed, contact_sealed, activity_id, film_id,
  outcome, closed_at`;
interface RequestDbRow extends Record<string, unknown> {
  id: string;
  kind: FilmRequestKind;
  created_at: string | Date;
  about_sealed: string | null;
  contact_sealed: string | null;
  activity_id: string | null;
  film_id: string | null;
  outcome: FilmRequestOutcome | null;
  closed_at: string | Date | null;
}
const toRequest = (r: RequestDbRow): RequestRow => ({
  id: r.id,
  kind: r.kind,
  createdAt: new Date(r.created_at),
  aboutSealed: r.about_sealed,
  contactSealed: r.contact_sealed,
  activityId: r.activity_id,
  filmId: r.film_id,
  outcome: r.outcome,
  closedAt: r.closed_at ? new Date(r.closed_at) : null,
});

/** The newest first; reports only for those who handle safeguarding. */
export async function requests(
  tx: Tx,
  clubId: string,
  options: { kinds: readonly FilmRequestKind[]; cursor: string | null; limit: number },
): Promise<RequestRow[]> {
  const { rows } = await tx.execute<RequestDbRow>(sql`
    SELECT ${requestColumns} FROM public.film_removal_requests
    WHERE club_id = ${clubId} AND kind = ANY (string_to_array(${options.kinds.join(",")}, ','))
      ${options.cursor ? sql`AND id < ${options.cursor}::uuid` : sql``}
    ORDER BY id DESC LIMIT ${options.limit}`);
  return rows.map(toRequest);
}
export async function lockRequest(
  tx: Tx,
  clubId: string,
  requestId: string,
): Promise<RequestRow | null> {
  const { rows } = await tx.execute<RequestDbRow>(sql`
    SELECT ${requestColumns} FROM public.film_removal_requests
    WHERE club_id = ${clubId} AND id = ${requestId} FOR UPDATE`);
  return rows[0] ? toRequest(rows[0]) : null;
}
/** Closed: what they wrote and how to reach them is deleted. */
export async function closeRequest(
  tx: Tx,
  clubId: string,
  requestId: string,
  outcome: FilmRequestOutcome,
  by: string,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.film_removal_requests SET outcome = ${outcome}, closed_at = now(),
      closed_by_person_id = ${by}, about_sealed = NULL, contact_sealed = NULL
    WHERE club_id = ${clubId} AND id = ${requestId}`);
}
