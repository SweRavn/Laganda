// SPDX-License-Identifier: AGPL-3.0-only
// A person's workouts and their consent (P3.25, ADR 0082). Global tables:
// row-level security lets in the person and a child's parents and legal
// guardians. Title, note, feeling, pulse and the names of exercises are sealed;
// this file never sees them in plain text.
import { type SQL, sql, type Tx } from "@laganda/db";
import {
  type ExerciseSet,
  hasExercises,
  TRAINING_FORM_KEYS,
  type WorkoutSplit,
} from "@laganda/shared";

export interface TrainingSubject {
  personId: string;
  self: boolean;
  birthDate: string | null;
  consentedAt: Date | null;
  /** The caller's own, when asked for (app.training_development()). */
  development?: { may: boolean; today: string; on: boolean } | null;
}

/** The caller, and those they are a parent or legal guardian of, of any age. */
export async function subjectsOf(
  tx: Tx,
  me: string,
  withDevelopment = false,
): Promise<TrainingSubject[]> {
  const { rows } = await tx.execute<{
    id: string;
    birth_date: string | null;
    consented_at: Date | string | null;
    development?: TrainingSubject["development"];
  }>(sql`
    SELECT p.id, p.birth_date::text AS birth_date, c.consented_at${
      withDevelopment
        ? sql`, CASE WHEN p.id = ${me}::uuid THEN (SELECT jsonb_build_object('may', d.may,
            'today', d.today, 'on', d.chosen_at IS NOT NULL)
          FROM app.training_development() d) END AS development`
        : sql``
    }
    FROM (
      SELECT ${me}::uuid AS id
      UNION
      SELECT g.ward_person_id FROM public.guardianships g
      WHERE g.guardian_person_id = ${me}::uuid AND g.status = 'active' AND g.valid_to IS NULL
        AND g.kind IN ('parent', 'legal_guardian')
    ) x
    JOIN public.people p ON p.id = x.id
    LEFT JOIN public.training_consents c ON c.person_id = p.id
    ORDER BY p.id = ${me}::uuid DESC, p.id`);
  return rows.map((r) => ({
    personId: r.id,
    self: r.id === me,
    birthDate: r.birth_date,
    consentedAt: r.consented_at === null ? null : new Date(r.consented_at),
    ...(r.development ? { development: r.development } : {}),
  }));
}

/** Saves the consent; false when there is one already (it stays as it was given). */
export async function giveConsent(
  tx: Tx,
  input: { personId: string; textVersion: number; by: string },
): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.training_consents (person_id, text_version, consented_by_person_id)
    VALUES (${input.personId}::uuid, ${input.textVersion}, ${input.by}::uuid)
    ON CONFLICT (person_id) DO NOTHING RETURNING id`);
  return rows[0]?.id ?? null;
}

export async function consentOf(
  tx: Tx,
  personId: string,
): Promise<{ textVersion: number; consentedAt: Date } | null> {
  const { rows } = await tx.execute<{ text_version: number; consented_at: Date | string }>(sql`
    SELECT text_version, consented_at FROM public.training_consents
    WHERE person_id = ${personId}::uuid`);
  const row = rows[0];
  return row ? { textVersion: row.text_version, consentedAt: new Date(row.consented_at) } : null;
}

/**
 * The consent goes, and every workout, programme, picture and film with it,
 * what is shared with teams and what was written about the workouts
 * (their files through a trigger). False when there was nothing.
 */
export async function removeAll(tx: Tx, personId: string): Promise<boolean> {
  // First, and for everybody who has them by a programme that was given; one
  // that a report holds goes when it has been judged (part B of P3.38).
  const media = await tx.execute<{ gone: number }>(sql`
    SELECT app.delete_training_media(ARRAY(SELECT m.id FROM public.training_media m
      WHERE m.person_id = ${personId}::uuid)) AS gone`);
  const { rows } = await tx.execute<{ gone: boolean }>(sql`
    WITH w AS (DELETE FROM public.workouts WHERE person_id = ${personId}::uuid RETURNING 1),
      p AS (DELETE FROM public.training_programmes WHERE person_id = ${personId}::uuid RETURNING 1),
      s AS (DELETE FROM public.workout_shares WHERE person_id = ${personId}::uuid RETURNING 1),
      d AS (DELETE FROM public.workout_tip_dismissals WHERE person_id = ${personId}::uuid),
      c AS (DELETE FROM public.training_consents WHERE person_id = ${personId}::uuid RETURNING 1)
    SELECT EXISTS (SELECT 1 FROM w) OR EXISTS (SELECT 1 FROM s) OR EXISTS (SELECT 1 FROM p)
      OR EXISTS (SELECT 1 FROM c) AS gone`);
  // The copies that went have left an answer behind (a trigger).
  await tx.execute(sql`
    DELETE FROM public.given_programme_answers WHERE person_id = ${personId}::uuid`);
  return media.rows[0]!.gone > 0 || (rows[0]?.gone ?? false);
}

/** Which session of which programme it was (P3.38). */
export interface WorkoutProgrammeRef {
  programmeId: string;
  sessionId: string;
}

export interface WorkoutRow {
  id: string;
  personId: string;
  clientId: string;
  form: string;
  startedAt: Date;
  timeZone: string;
  durationS: number | null;
  distanceM: number | null;
  climbM: number | null;
  measures: Record<string, unknown>;
  sealed: string | null;
  activityId: string | null;
  programme: WorkoutProgrammeRef | null;
  source: string;
  /** Read for one workout and the data export, not for lists; null for a form without them. */
  exercises?: ExerciseRow[] | null;
  /** As the exercises; null when there are none. */
  splits?: WorkoutSplit[] | null;
}

/** An exercise of a workout, its name sealed (AAD `workout_exercises:<id>`). */
export interface ExerciseRow {
  id: string;
  exerciseKey: string;
  fromLibrary: boolean;
  sealedName: string;
  sets: ExerciseSet[];
}

type WorkoutDbRow = {
  id: string;
  person_id: string;
  client_id: string;
  form: string;
  started_at: Date | string;
  time_zone: string;
  duration_s: number | null;
  distance_m: number | null;
  climb_m: number | null;
  measures: Record<string, unknown>;
  sealed: string | null;
  activity_id: string | null;
  programme_id: string | null;
  programme_session_id: string | null;
  source: string;
  exercises?: ExerciseRow[] | null;
  splits?: WorkoutSplit[] | null;
};

const COLUMNS = sql`id, person_id, client_id, form, started_at, time_zone, duration_s, distance_m,
  climb_m, measures, sealed, activity_id, programme_id, programme_session_id, source`;

const WITH_EXERCISES = `{${TRAINING_FORM_KEYS.filter(hasExercises).join(",")}}`;
/** Only for the forms that have them, by the workout's own index. */
const EXERCISES = sql`CASE WHEN form = ANY (${WITH_EXERCISES}::text[]) THEN (
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'exerciseKey', e.exercise_key,
    'fromLibrary', e.from_library, 'sealedName', e.sealed_name, 'sets', e.sets)
    ORDER BY e.sort_order), '[]')
  FROM public.workout_exercises e WHERE e.workout_id = workouts.id) END AS exercises`;

const toRow = (r: WorkoutDbRow): WorkoutRow => ({
  id: r.id,
  personId: r.person_id,
  clientId: r.client_id,
  form: r.form,
  startedAt: new Date(r.started_at),
  timeZone: r.time_zone,
  durationS: r.duration_s,
  distanceM: r.distance_m,
  climbM: r.climb_m,
  measures: r.measures,
  sealed: r.sealed,
  activityId: r.activity_id,
  programme:
    r.programme_id && r.programme_session_id
      ? { programmeId: r.programme_id, sessionId: r.programme_session_id }
      : null,
  source: r.source,
  ...(r.exercises !== undefined ? { exercises: r.exercises } : {}),
  ...(r.splits !== undefined ? { splits: r.splits } : {}),
});

/** `whole`: with the exercises and splits. */
async function select(tx: Tx, where: SQL, limit: number, whole = false): Promise<WorkoutRow[]> {
  const { rows } = await tx.execute<WorkoutDbRow>(sql`
    SELECT ${COLUMNS}${whole ? sql`, splits, ${EXERCISES}` : sql``} FROM public.workouts WHERE ${where}
    ORDER BY started_at DESC, id LIMIT ${limit}`);
  return rows.map(toRow);
}

export const workoutsBetween = (
  tx: Tx,
  personId: string,
  range: { from: string; to: string },
  limit: number,
): Promise<WorkoutRow[]> =>
  select(
    tx,
    sql`person_id = ${personId}::uuid AND started_at >= ${range.from}::timestamptz
      AND started_at < ${range.to}::timestamptz`,
    limit,
  );

/** Newest first; the cursor is the last workout's ID. */
export async function workoutPage(
  tx: Tx,
  personId: string,
  cursor: string | null,
  limit: number,
  whole = false,
): Promise<WorkoutRow[]> {
  if (!cursor) return select(tx, sql`person_id = ${personId}::uuid`, limit, whole);
  const { rows } = await tx.execute<{ started_at: string }>(sql`
    SELECT started_at::text AS started_at FROM public.workouts
    WHERE id = ${cursor}::uuid AND person_id = ${personId}::uuid`);
  const last = rows[0]?.started_at;
  if (!last) return [];
  return select(
    tx,
    sql`person_id = ${personId}::uuid AND started_at <= ${last}::timestamptz
      AND (started_at < ${last}::timestamptz OR id > ${cursor}::uuid)`,
    limit,
    whole,
  );
}

export async function findWorkout(tx: Tx, id: string): Promise<WorkoutRow | null> {
  return (await select(tx, sql`id = ${id}::uuid`, 1, true))[0] ?? null;
}

export async function findByClientId(
  tx: Tx,
  personId: string,
  clientId: string,
): Promise<WorkoutRow | null> {
  const where = sql`person_id = ${personId}::uuid AND client_id = ${clientId}::uuid`;
  return (await select(tx, where, 1, true))[0] ?? null;
}

export type NewWorkout = Omit<WorkoutRow, "startedAt" | "source" | "exercises" | "splits"> & {
  startedAt: string;
  /** The leader's tip it was done from (P3.25 part D). */
  tipId: string | null;
  /** Undefined, at a change: as they are. */
  splits: WorkoutSplit[] | null | undefined;
};

const splitsJson = (splits: WorkoutSplit[] | null | undefined) =>
  splits?.length ? JSON.stringify(splits) : null;

/** Null when a workout with the client's ID is there already. */
export async function insertWorkout(tx: Tx, w: NewWorkout): Promise<WorkoutRow | null> {
  const { rows } = await tx.execute<WorkoutDbRow>(sql`
    INSERT INTO public.workouts (id, person_id, client_id, form, started_at, time_zone, duration_s,
      distance_m, climb_m, measures, sealed, activity_id, programme_id,
      programme_session_id, tip_id, splits)
    VALUES (${w.id}::uuid, ${w.personId}::uuid, ${w.clientId}::uuid, ${w.form},
      ${w.startedAt}::timestamptz, ${w.timeZone}, ${w.durationS}, ${w.distanceM}, ${w.climbM},
      ${JSON.stringify(w.measures)}::jsonb, ${w.sealed}, ${w.activityId}::uuid,
      ${w.programme?.programmeId ?? null}::uuid, ${w.programme?.sessionId ?? null}::uuid,
      ${w.tipId}::uuid, ${splitsJson(w.splits)}::jsonb)
    ON CONFLICT (person_id, client_id) DO NOTHING RETURNING ${COLUMNS}, splits`);
  return rows[0] ? toRow(rows[0]) : null;
}

export async function updateWorkout(
  tx: Tx,
  w: Omit<NewWorkout, "personId" | "clientId" | "activityId" | "programme" | "tipId">,
): Promise<WorkoutRow | null> {
  const { rows } = await tx.execute<WorkoutDbRow>(sql`
    UPDATE public.workouts SET form = ${w.form}, started_at = ${w.startedAt}::timestamptz,
      time_zone = ${w.timeZone}, duration_s = ${w.durationS}, distance_m = ${w.distanceM},
      climb_m = ${w.climbM}, measures = ${JSON.stringify(w.measures)}::jsonb, sealed = ${w.sealed}${
        w.splits === undefined ? sql`` : sql`, splits = ${splitsJson(w.splits)}::jsonb`
      }
    WHERE id = ${w.id}::uuid RETURNING ${COLUMNS}, splits`);
  return rows[0] ? toRow(rows[0]) : null;
}

export async function deleteWorkout(tx: Tx, id: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    DELETE FROM public.workouts WHERE id = ${id}::uuid RETURNING 1`);
  return rows.length > 0;
}

export interface FormSum {
  form: string;
  count: number;
  durationS: number;
  distanceM: number;
  climbM: number;
}

export async function sumsBetween(
  tx: Tx,
  personId: string,
  range: { from: string; to: string },
): Promise<FormSum[]> {
  const { rows } = await tx.execute<{
    form: string;
    count: number;
    duration_s: string;
    distance_m: string;
    climb_m: string;
  }>(sql`
    SELECT form, count(*)::int AS count, coalesce(sum(duration_s), 0) AS duration_s,
      coalesce(sum(distance_m), 0) AS distance_m, coalesce(sum(climb_m), 0) AS climb_m
    FROM public.workouts
    WHERE person_id = ${personId}::uuid AND started_at >= ${range.from}::timestamptz
      AND started_at < ${range.to}::timestamptz
    GROUP BY form ORDER BY count(*) DESC, form`);
  return rows.map((r) => ({
    form: r.form,
    count: r.count,
    durationS: Number(r.duration_s),
    distanceM: Number(r.distance_m),
    climbM: Number(r.climb_m),
  }));
}

// --- Exercises (part C) ----------------------------------------------------------------

/** The workout's exercises, in order. */
export async function insertExercises(
  tx: Tx,
  workout: { id: string; personId: string; startedAt: string },
  exercises: readonly ExerciseRow[],
): Promise<void> {
  if (exercises.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.workout_exercises (id, workout_id, person_id, started_at, sort_order,
      exercise_key, from_library, sealed_name, sets)
    SELECT x.id, ${workout.id}::uuid, ${workout.personId}::uuid, ${workout.startedAt}::timestamptz,
      x.ord, x."exerciseKey", x."fromLibrary", x."sealedName", x.sets
    FROM jsonb_to_recordset(${JSON.stringify(exercises.map((e, ord) => ({ ...e, ord })))}::jsonb)
      AS x (id uuid, ord smallint, "exerciseKey" uuid, "fromLibrary" boolean, "sealedName" text,
        sets jsonb)`);
}

export async function deleteExercises(tx: Tx, workoutId: string): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.workout_exercises WHERE workout_id = ${workoutId}::uuid`);
}

/** The workout has got another time: its exercises were done then too. */
export async function moveExercises(tx: Tx, workoutId: string, startedAt: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.workout_exercises SET started_at = ${startedAt}::timestamptz
    WHERE workout_id = ${workoutId}::uuid AND started_at <> ${startedAt}::timestamptz`);
}

/** Of these exercises, those whose name came from a training library last time. */
export async function knownFromLibrary(
  tx: Tx,
  personId: string,
  keys: readonly string[],
): Promise<Set<string>> {
  const { rows } = await tx.execute<{ key: string }>(sql`
    SELECT k.key FROM unnest(${`{${[...new Set(keys)].join(",")}}`}::uuid[]) AS k (key)
    CROSS JOIN LATERAL (
      SELECT e.from_library FROM public.workout_exercises e
      WHERE e.person_id = ${personId}::uuid AND e.exercise_key = k.key
      ORDER BY e.started_at DESC, e.id LIMIT 1) l
    WHERE l.from_library`);
  return new Set(rows.map((r) => r.key));
}

/** One time an exercise was done. */
export interface ExerciseTimeRow extends ExerciseRow {
  workoutId: string;
  startedAt: Date;
}
type ExerciseTimeDbRow = Omit<ExerciseTimeRow, "startedAt"> & { startedAt: Date | string };

const TIME_COLUMNS = sql`e.id, e.workout_id AS "workoutId", e.started_at AS "startedAt",
  e.exercise_key AS "exerciseKey", e.from_library AS "fromLibrary",
  e.sealed_name AS "sealedName", e.sets`;
const toTime = (r: ExerciseTimeDbRow): ExerciseTimeRow => ({
  ...r,
  startedAt: new Date(r.startedAt),
});
/** For a guardian who does not get the names that the child wrote. */
const onlyLibrary = (only: boolean): SQL => (only ? sql`AND e.from_library` : sql``);

/**
 * Every exercise the person has done with the last time, the latest first.
 * The index is asked for one exercise after the other, so that the cost is
 * how many exercises there are, not how often they were done.
 */
export async function exercisesOf(
  tx: Tx,
  personId: string,
  options: { onlyLibrary: boolean; limit: number },
): Promise<ExerciseTimeRow[]> {
  const { rows } = await tx.execute<ExerciseTimeDbRow & Record<string, unknown>>(sql`
    WITH RECURSIVE l AS (
      (SELECT ${TIME_COLUMNS} FROM public.workout_exercises e
       WHERE e.person_id = ${personId}::uuid
       ORDER BY e.exercise_key, e.started_at DESC, e.id LIMIT 1)
      UNION ALL
      SELECT n.* FROM l CROSS JOIN LATERAL (
        SELECT ${TIME_COLUMNS} FROM public.workout_exercises e
        WHERE e.person_id = ${personId}::uuid AND e.exercise_key > l."exerciseKey"
        ORDER BY e.exercise_key, e.started_at DESC, e.id LIMIT 1) n
    )
    SELECT * FROM (SELECT * FROM l LIMIT ${options.limit}) l
    ${options.onlyLibrary ? sql`WHERE l."fromLibrary"` : sql``}
    ORDER BY l."startedAt" DESC, l.id`);
  return rows.map(toTime);
}

/** The times one exercise was done, newest first; the cursor is the last one's ID. */
export async function exerciseTimes(
  tx: Tx,
  personId: string,
  exerciseKey: string,
  options: { onlyLibrary: boolean; cursor: string | null; limit: number },
): Promise<ExerciseTimeRow[]> {
  let after = sql``;
  if (options.cursor) {
    const { rows } = await tx.execute<{ started_at: string }>(sql`
      SELECT started_at::text AS started_at FROM public.workout_exercises
      WHERE id = ${options.cursor}::uuid AND person_id = ${personId}::uuid`);
    const last = rows[0]?.started_at;
    if (!last) return [];
    after = sql`AND e.started_at <= ${last}::timestamptz
      AND (e.started_at < ${last}::timestamptz OR e.id > ${options.cursor}::uuid)`;
  }
  const { rows } = await tx.execute<ExerciseTimeDbRow & Record<string, unknown>>(sql`
    SELECT ${TIME_COLUMNS} FROM public.workout_exercises e
    WHERE e.person_id = ${personId}::uuid AND e.exercise_key = ${exerciseKey}::uuid
      ${onlyLibrary(options.onlyLibrary)} ${after}
    ORDER BY e.started_at DESC, e.id LIMIT ${options.limit}`);
  return rows.map(toTime);
}
