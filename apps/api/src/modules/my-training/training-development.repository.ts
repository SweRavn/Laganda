// SPDX-License-Identifier: AGPL-3.0-only
// The choice to see one's own figures over time, and those figures (P3.38
// part D, ADR 0100 decision 8). Nothing here takes a person's ID from the API:
// `app.training_development_person()` says whose workouts are read, and is null
// unless the acting person is 16, has turned it on and has not turned it off.
// The figures are worked out here and now and are never stored.
//
// What a question costs has a ceiling, however many workouts there are: the longest
// distance and the shortest time of a whole workout are one step each in
// `workouts_distance_idx`; the months read two years of `workouts_person_idx`;
// splits and sets are read from the DEVELOPMENT_ROWS_MAX newest.
import { type SQL, sql, type Tx } from "@laganda/db";
import {
  countedDistances,
  DEVELOPMENT_FORMS,
  DEVELOPMENT_ROWS_MAX,
  DEVELOPMENT_WEIGHTS_MAX,
  type ExerciseSet,
  type MonthSums,
  type TimedDistance,
} from "@laganda/shared";

/** Whose workouts: asked of the database once in every query, by those below. */
const ME = sql`me AS MATERIALIZED (SELECT app.training_development_person() AS id)`;
const mine = (column: SQL): SQL => sql`${column} = (SELECT me.id FROM me)`;

export interface DevelopmentChoice {
  textVersion: number;
  chosenAt: Date;
}

export interface DevelopmentState {
  birthDate: string | null;
  consented: boolean;
  /** As the database counts it: 16 years on `today`. */
  may: boolean;
  /** Where the person's teams are, YYYY-MM-DD. */
  today: string;
  choice: DevelopmentChoice | null;
}

/** About the acting person, and nobody else. */
export async function developmentState(tx: Tx): Promise<DevelopmentState | null> {
  const { rows } = await tx.execute<{
    birth_date: string | null;
    consented: boolean;
    may: boolean;
    today: string;
    chosen_at: Date | string | null;
    text_version: number | null;
  }>(sql`
    SELECT p.birth_date::text AS birth_date, c.id IS NOT NULL AS consented, d.may,
      d.today::text AS today, d.chosen_at, d.text_version
    FROM app.training_development() d
    JOIN public.people p ON p.id = (SELECT app.current_person_id())
    LEFT JOIN public.training_consents c ON c.person_id = p.id`);
  const row = rows[0];
  return row
    ? {
        birthDate: row.birth_date,
        consented: row.consented,
        may: row.may,
        today: row.today,
        choice:
          row.chosen_at !== null && row.text_version !== null
            ? { textVersion: row.text_version, chosenAt: new Date(row.chosen_at) }
            : null,
      }
    : null;
}

/** The person's yes; null when there is one. */
export async function insertChoice(
  tx: Tx,
  personId: string,
  textVersion: number,
): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.training_development_choices (person_id, text_version)
    VALUES (${personId}::uuid, ${textVersion})
    ON CONFLICT (person_id) DO NOTHING RETURNING id`);
  return rows[0]?.id ?? null;
}

export async function deleteChoice(tx: Tx, personId: string): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    DELETE FROM public.training_development_choices WHERE person_id = ${personId}::uuid
    RETURNING id`);
  return rows[0]?.id ?? null;
}

/** As it was given, for the person's own "Download my data". */
export async function choiceOf(tx: Tx, personId: string): Promise<DevelopmentChoice | null> {
  const { rows } = await tx.execute<{ text_version: number; chosen_at: Date | string }>(sql`
    SELECT text_version, chosen_at FROM public.training_development_choices
    WHERE person_id = ${personId}::uuid`);
  const row = rows[0];
  return row ? { textVersion: row.text_version, chosenAt: new Date(row.chosen_at) } : null;
}

const array = (values: readonly (string | number)[]) => `{${values.join(",")}}`;

/** The forms with something to show, and whether there are exercises. */
export async function developmentForms(tx: Tx): Promise<{ forms: string[]; exercises: boolean }> {
  const { rows } = await tx.execute<{ forms: string[]; exercises: boolean }>(sql`
    WITH ${ME}
    SELECT ARRAY(
        SELECT f.form FROM unnest(${array(DEVELOPMENT_FORMS)}::text[]) WITH ORDINALITY AS f (form, n)
        WHERE EXISTS (SELECT 1 FROM public.workouts w
          WHERE ${mine(sql`w.person_id`)} AND w.form = f.form AND w.distance_m IS NOT NULL)
        ORDER BY f.n) AS forms,
      EXISTS (SELECT 1 FROM public.workout_exercises e
        WHERE ${mine(sql`e.person_id`)}) AS exercises`);
  return rows[0] ?? { forms: [], exercises: false };
}

/**
 * The longest distance of the form, and the shortest times there are for each
 * of its fixed distances: whole workouts first, then splits.
 */
export async function bestOf(
  tx: Tx,
  form: string,
): Promise<{ longest: { distanceM: number; workoutId: string } | null; timed: TimedDistance[] }> {
  const distances = array(countedDistances(form));
  const { rows } = await tx.execute<{
    what: "longest" | "whole" | "split";
    id: string;
    distance_m: number;
    duration_s: number | null;
  }>(sql`
    WITH ${ME}
    (SELECT 'longest' AS what, w.id, w.distance_m, w.duration_s FROM public.workouts w
     WHERE ${mine(sql`w.person_id`)} AND w.form = ${form} AND w.distance_m IS NOT NULL
     ORDER BY w.distance_m DESC, w.duration_s DESC LIMIT 1)
    UNION ALL
    SELECT 'whole', t.id, t.distance_m, t.duration_s
    FROM unnest(${distances}::integer[]) AS d (distance_m)
    CROSS JOIN LATERAL (
      SELECT w.id, w.distance_m, w.duration_s FROM public.workouts w
      WHERE ${mine(sql`w.person_id`)} AND w.form = ${form} AND w.distance_m = d.distance_m
        AND w.duration_s IS NOT NULL
      ORDER BY w.duration_s LIMIT 1) t
    UNION ALL
    SELECT * FROM (
      SELECT DISTINCT ON (s."distanceM") 'split', w.id, s."distanceM", s."durationS"
      FROM (
        SELECT w.id, w.splits FROM public.workouts w
        WHERE ${mine(sql`w.person_id`)} AND w.form = ${form} AND w.splits IS NOT NULL
        ORDER BY w.started_at DESC LIMIT ${DEVELOPMENT_ROWS_MAX}) w
      CROSS JOIN LATERAL jsonb_to_recordset(w.splits)
        AS s ("distanceM" integer, "durationS" integer, rest boolean)
      WHERE NOT s.rest AND s."durationS" IS NOT NULL
        AND s."distanceM" = ANY (${distances}::integer[])
      ORDER BY s."distanceM", s."durationS", w.id) s`);
  const longest = rows.find((r) => r.what === "longest");
  return {
    longest: longest ? { distanceM: longest.distance_m, workoutId: longest.id } : null,
    timed: rows.flatMap((r) =>
      r.what === "longest" || r.duration_s === null
        ? []
        : [
            {
              workoutId: r.id,
              distanceM: r.distance_m,
              durationS: r.duration_s,
              split: r.what === "split",
            },
          ],
    ),
  };
}

/** What was done in each month since then, where it was done. Months without workouts are not there. */
export async function monthSums(tx: Tx, form: string, from: string): Promise<MonthSums[]> {
  const { rows } = await tx.execute<{
    month: string;
    distance_m: string | null;
    climb_m: string | null;
    paced_distance_m: string | null;
    paced_duration_s: string | null;
  }>(sql`
    WITH ${ME}
    SELECT to_char(w.started_at AT TIME ZONE w.time_zone, 'YYYY-MM') AS month,
      sum(w.distance_m) AS distance_m, sum(w.climb_m) AS climb_m,
      sum(w.distance_m) FILTER (WHERE w.duration_s IS NOT NULL) AS paced_distance_m,
      sum(w.duration_s) FILTER (WHERE w.distance_m IS NOT NULL) AS paced_duration_s
    FROM public.workouts w
    WHERE ${mine(sql`w.person_id`)} AND w.form = ${form}
      -- A day to spare: the month begins earlier east of Greenwich.
      AND w.started_at >= (${from}::date - 1)::timestamp AT TIME ZONE 'UTC'
    GROUP BY 1`);
  const number = (value: string | null) => (value === null ? null : Number(value));
  return rows.map((r) => ({
    month: r.month,
    distanceM: number(r.distance_m),
    climbM: number(r.climb_m),
    pacedDistanceM: number(r.paced_distance_m),
    pacedDurationS: number(r.paced_duration_s),
  }));
}

export interface ExerciseBest {
  heaviest: { set: ExerciseSet; workoutId: string } | null;
  mostTimes: { weightG: number; reps: number; workoutId: string }[];
}

/** Null when the person has not done the exercise. */
export async function exerciseBest(tx: Tx, exerciseKey: string): Promise<ExerciseBest | null> {
  const { rows } = await tx.execute<{
    done: boolean;
    heaviest: ExerciseBest["heaviest"];
    most_times: ExerciseBest["mostTimes"] | null;
  }>(sql`
    WITH ${ME}, times AS MATERIALIZED (
      SELECT e.workout_id, e.sets FROM public.workout_exercises e
      WHERE ${mine(sql`e.person_id`)} AND e.exercise_key = ${exerciseKey}::uuid
      ORDER BY e.started_at DESC, e.id LIMIT ${DEVELOPMENT_ROWS_MAX}
    ), sets AS MATERIALIZED (
      SELECT t.workout_id, s.reps, s."weightG", s.seconds FROM times t
      CROSS JOIN LATERAL jsonb_to_recordset(t.sets) AS s (reps integer, "weightG" integer, seconds integer)
      WHERE s."weightG" IS NOT NULL
    )
    SELECT EXISTS (SELECT 1 FROM times) AS done,
      (SELECT jsonb_build_object('workoutId', s.workout_id, 'set',
          jsonb_build_object('reps', s.reps, 'weightG', s."weightG", 'seconds', s.seconds))
        FROM sets s ORDER BY s."weightG" DESC, s.reps DESC NULLS LAST, s.seconds DESC NULLS LAST
        LIMIT 1) AS heaviest,
      (SELECT jsonb_agg(to_jsonb(m) ORDER BY m."weightG" DESC) FROM (
        SELECT DISTINCT ON (s."weightG") s."weightG", s.reps, s.workout_id AS "workoutId"
        FROM sets s WHERE s.reps IS NOT NULL
        ORDER BY s."weightG" DESC, s.reps DESC LIMIT ${DEVELOPMENT_WEIGHTS_MAX}) m) AS most_times`);
  const row = rows[0];
  return row?.done ? { heaviest: row.heaviest, mostTimes: row.most_times ?? [] } : null;
}
