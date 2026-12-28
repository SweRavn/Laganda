// SPDX-License-Identifier: AGPL-3.0-only
// "Min träning" (P3.25, ADR 0082): a person's own workouts and their consent
// to keep them. Global tables that no club owns: row-level security lets in
// the person and, for a child, the parents and legal guardians
// (app.training_people). How it felt (title, note, feeling, pulse) is one
// sealed value (the global key, AAD `workouts:<id>`); the history redacts
// everything about a workout.

import { sql } from "drizzle-orm";
import {
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { activities } from "./activities.ts";
import { id, timestamps, tz } from "./columns.ts";
import { people } from "./people.ts";

const personRef = () =>
  uuid()
    .notNull()
    .references(() => people.id);

export const trainingConsents = pgTable(
  "training_consents",
  {
    id: id(),
    personId: personRef(),
    /** Which text was agreed to (consentTexts.my_training). */
    textVersion: integer().notNull(),
    consentedAt: timestamp(tz).notNull().defaultNow(),
    /** The person, or a guardian of a child below the consent age. */
    consentedByPersonId: personRef(),
    /** Who it came from at a merge (no reference: only to undo it). */
    mergedFrom: uuid(),
    ...timestamps,
  },
  (t) => [
    unique("training_consents_person_unique").on(t.personId),
    index("training_consents_consenter_idx").on(t.consentedByPersonId),
  ],
);

export const workouts = pgTable(
  "workouts",
  {
    id: id(),
    personId: personRef(),
    /** Made by the client: the same workout sent twice is one. */
    clientId: uuid().notNull(),
    /** A key of TRAINING_FORMS. */
    form: text().notNull(),
    startedAt: timestamp(tz).notNull(),
    timeZone: text().notNull(),
    durationS: integer(),
    distanceM: integer(),
    climbM: integer(),
    /** What only this form has; checked per form (TRAINING_FORMS). */
    measures: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    /** Title, note, feeling and pulse. */
    sealed: text(),
    /** A club's session it is the person's own result of. */
    activityId: uuid().references(() => activities.id, { onDelete: "set null" }),
    source: text().$type<"manual" | "gps" | "file">().notNull().default("manual"),
    mergedFrom: uuid(),
    ...timestamps,
  },
  (t) => [
    unique("workouts_client_unique").on(t.personId, t.clientId),
    unique("workouts_id_person_unique").on(t.id, t.personId),
    index("workouts_person_idx").on(t.personId, t.startedAt.desc(), t.id),
    index("workouts_activity_idx")
      .on(t.activityId)
      .where(sql`${t.activityId} IS NOT NULL`),
  ],
);

/** A workout's exercises with their sets (part C); reached as the workouts are. */
export const workoutExercises = pgTable(
  "workout_exercises",
  {
    id: id(),
    workoutId: uuid().notNull(),
    /** The workout's (the foreign key), for the index of "last time". */
    personId: uuid().notNull(),
    startedAt: timestamp(tz).notNull(),
    sortOrder: smallint().notNull(),
    /** A keyed hash of the person and the name: their same name is the same exercise. */
    exerciseKey: uuid().notNull(),
    fromLibrary: boolean().notNull(),
    /** AAD `workout_exercises:<id>`. */
    sealedName: text().notNull(),
    sets: jsonb()
      .$type<{ reps: number | null; weightG: number | null; seconds: number | null }[]>()
      .notNull()
      .default([]),
    ...timestamps,
  },
  (t) => [
    unique("workout_exercises_workout_unique").on(t.workoutId, t.personId, t.sortOrder),
    index("workout_exercises_last_idx").on(t.personId, t.exerciseKey, t.startedAt.desc(), t.id),
    foreignKey({
      name: "workout_exercises_workout_fk",
      columns: [t.workoutId, t.personId],
      foreignColumns: [workouts.id, workouts.personId],
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
  ],
);
