// SPDX-License-Identifier: AGPL-3.0-only
// A person's workouts and their consent (P3.25, ADR 0082). Global tables:
// row-level security lets in the person and a child's parents and legal
// guardians. Title, note, feeling and pulse are sealed; this file never sees
// them in plain text.
import { type SQL, sql, type Tx } from "@laganda/db";

export interface TrainingSubject {
  personId: string;
  self: boolean;
  birthDate: string | null;
  consentedAt: Date | null;
}

/** The caller, and those they are a parent or legal guardian of, of any age. */
export async function subjectsOf(tx: Tx, me: string): Promise<TrainingSubject[]> {
  const { rows } = await tx.execute<{
    id: string;
    birth_date: string | null;
    consented_at: Date | string | null;
  }>(sql`
    SELECT p.id, p.birth_date::text AS birth_date, c.consented_at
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

/** The consent goes, and every workout with it. False when there was nothing. */
export async function removeAll(tx: Tx, personId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ gone: boolean }>(sql`
    WITH w AS (DELETE FROM public.workouts WHERE person_id = ${personId}::uuid RETURNING 1),
      c AS (DELETE FROM public.training_consents WHERE person_id = ${personId}::uuid RETURNING 1)
    SELECT EXISTS (SELECT 1 FROM w) OR EXISTS (SELECT 1 FROM c) AS gone`);
  return rows[0]?.gone ?? false;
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
  source: string;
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
  source: string;
};

const COLUMNS = sql`id, person_id, client_id, form, started_at, time_zone, duration_s, distance_m,
  climb_m, measures, sealed, activity_id, source`;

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
  source: r.source,
});

async function select(tx: Tx, where: SQL, limit: number): Promise<WorkoutRow[]> {
  const { rows } = await tx.execute<WorkoutDbRow>(sql`
    SELECT ${COLUMNS} FROM public.workouts WHERE ${where}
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
): Promise<WorkoutRow[]> {
  if (!cursor) return select(tx, sql`person_id = ${personId}::uuid`, limit);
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
  );
}

export async function findWorkout(tx: Tx, id: string): Promise<WorkoutRow | null> {
  return (await select(tx, sql`id = ${id}::uuid`, 1))[0] ?? null;
}

export async function findByClientId(
  tx: Tx,
  personId: string,
  clientId: string,
): Promise<WorkoutRow | null> {
  const where = sql`person_id = ${personId}::uuid AND client_id = ${clientId}::uuid`;
  return (await select(tx, where, 1))[0] ?? null;
}

export type NewWorkout = Omit<WorkoutRow, "startedAt" | "source"> & { startedAt: string };

/** Null when a workout with the client's ID is there already. */
export async function insertWorkout(tx: Tx, w: NewWorkout): Promise<WorkoutRow | null> {
  const { rows } = await tx.execute<WorkoutDbRow>(sql`
    INSERT INTO public.workouts (id, person_id, client_id, form, started_at, time_zone, duration_s,
      distance_m, climb_m, measures, sealed, activity_id)
    VALUES (${w.id}::uuid, ${w.personId}::uuid, ${w.clientId}::uuid, ${w.form},
      ${w.startedAt}::timestamptz, ${w.timeZone}, ${w.durationS}, ${w.distanceM}, ${w.climbM},
      ${JSON.stringify(w.measures)}::jsonb, ${w.sealed}, ${w.activityId}::uuid)
    ON CONFLICT (person_id, client_id) DO NOTHING RETURNING ${COLUMNS}`);
  return rows[0] ? toRow(rows[0]) : null;
}

export async function updateWorkout(
  tx: Tx,
  w: Omit<NewWorkout, "personId" | "clientId" | "activityId">,
): Promise<WorkoutRow | null> {
  const { rows } = await tx.execute<WorkoutDbRow>(sql`
    UPDATE public.workouts SET form = ${w.form}, started_at = ${w.startedAt}::timestamptz,
      time_zone = ${w.timeZone}, duration_s = ${w.durationS}, distance_m = ${w.distanceM},
      climb_m = ${w.climbM}, measures = ${JSON.stringify(w.measures)}::jsonb, sealed = ${w.sealed}
    WHERE id = ${w.id}::uuid RETURNING ${COLUMNS}`);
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
