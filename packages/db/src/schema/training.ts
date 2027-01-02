// SPDX-License-Identifier: AGPL-3.0-only
// "Min träning" (P3.25, ADR 0082): a person's own workouts and their consent
// to keep them. Global tables that no club owns: row-level security lets in
// the person and, for a child, the parents and legal guardians
// (app.training_people). How it felt (title, note, feeling, pulse) is one
// sealed value (the global key, AAD `workouts:<id>`); the history redacts
// everything about a workout.

import { sql } from "drizzle-orm";
import {
  bigint,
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

/**
 * That somebody from 16 sees their own figures over time (P3.38 part D). Only the
 * person reads it; deleted when they turn it off. The figures are never stored.
 */
export const trainingDevelopmentChoices = pgTable(
  "training_development_choices",
  {
    id: id(),
    /** The consent's person: deleted with it, and moved with it at a merge. */
    personId: uuid()
      .notNull()
      .references(() => trainingConsents.personId, { onUpdate: "cascade", onDelete: "cascade" }),
    /** Which text was agreed to (consentTexts.training_detail). */
    textVersion: integer().notNull(),
    chosenAt: timestamp(tz).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [unique("training_development_choices_person_unique").on(t.personId)],
);

/** One's own programmes (P3.38 part A, ADR 0100): the content is one sealed value. */
export const trainingProgrammes = pgTable(
  "training_programmes",
  {
    id: id(),
    personId: personRef(),
    /** Made by the client: the same programme sent twice is one. */
    clientId: uuid().notNull(),
    revision: integer().notNull().default(1),
    /** ProgrammeContent, AAD `training_programmes:<id>`. */
    sealed: text().notNull(),
    mergedFrom: uuid(),
    /**
     * A copy of what a leader gave (part B, migration 0211): which one and its
     * revision, whose and when. All or none; kept when the leader's is gone.
     */
    givenOriginId: uuid(),
    givenRevision: integer(),
    givenAt: timestamp(tz),
    givenClubId: uuid(),
    givenByPersonId: uuid().references(() => people.id),
    givenToOne: boolean(),
    /**
     * A copy of what a friend gave (part C, migration 0234): which one, its
     * revision and when, never whose. Not together with a leader's.
     */
    friendOriginId: uuid(),
    friendRevision: integer(),
    friendGivenAt: timestamp(tz),
    ...timestamps,
  },
  (t) => [
    unique("training_programmes_client_unique").on(t.personId, t.clientId),
    index("training_programmes_given_idx")
      .on(t.givenOriginId)
      .where(sql`${t.givenOriginId} IS NOT NULL`),
    index("training_programmes_given_by_idx")
      .on(t.givenByPersonId)
      .where(sql`${t.givenByPersonId} IS NOT NULL`),
  ],
);

/** Their pictures and films; without a programme until it is saved in one. */
export const trainingMedia = pgTable(
  "training_media",
  {
    /** Made by the client. */
    id: uuid().primaryKey(),
    personId: personRef(),
    programmeId: uuid().references(() => trainingProgrammes.id, { onDelete: "cascade" }),
    kind: text().$type<"picture" | "film">().notNull(),
    state: text()
      .$type<"uploading" | "processing" | "ready" | "refused">()
      .notNull()
      .default("uploading"),
    shows: text().$type<"nobody" | "self" | "adult">().notNull(),
    contentType: text().notNull(),
    size: bigint({ mode: "number" }).notNull(),
    hasSound: boolean().notNull().default(false),
    width: integer(),
    height: integer(),
    seconds: integer(),
    tries: smallint().notNull().default(0),
    mergedFrom: uuid(),
    ...timestamps,
  },
  (t) => [
    index("training_media_person_idx").on(t.personId),
    index("training_media_programme_idx")
      .on(t.programmeId)
      .where(sql`${t.programmeId} IS NOT NULL`),
    index("training_media_open_idx")
      .on(t.createdAt)
      .where(sql`${t.state} <> 'ready' OR ${t.programmeId} IS NULL`),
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
    /** Splits and intervals in order, at most 100 (P3.38 part D); null without any. */
    splits:
      jsonb().$type<{ distanceM: number | null; durationS: number | null; rest: boolean }[]>(),
    /** Title, note, feeling and pulse. */
    sealed: text(),
    /** A club's session it is the person's own result of. */
    activityId: uuid().references(() => activities.id, { onDelete: "set null" }),
    /** Done from a programme: which one, and which of its sessions. */
    programmeId: uuid().references(() => trainingProgrammes.id, { onDelete: "set null" }),
    programmeSessionId: uuid(),
    /** Done from a leader's tip (`workout_tips`, migration 0207). */
    tipId: uuid(),
    /** The club of `activityId`, kept when the session is gone (a trigger sets it). */
    activityClubId: uuid(),
    source: text().$type<"manual" | "gps" | "file">().notNull().default("manual"),
    mergedFrom: uuid(),
    ...timestamps,
  },
  (t) => [
    unique("workouts_client_unique").on(t.personId, t.clientId),
    unique("workouts_id_person_unique").on(t.id, t.personId),
    index("workouts_person_idx").on(t.personId, t.startedAt.desc(), t.id, t.activityClubId),
    index("workouts_distance_idx")
      .on(t.personId, t.form, t.distanceM, t.durationS)
      .where(sql`${t.distanceM} IS NOT NULL`),
    index("workouts_splits_idx")
      .on(t.personId, t.form, t.startedAt.desc())
      .where(sql`${t.splits} IS NOT NULL`),
    index("workouts_activity_idx")
      .on(t.activityId)
      .where(sql`${t.activityId} IS NOT NULL`),
    index("workouts_programme_idx")
      .on(t.programmeId, t.programmeSessionId, t.startedAt.desc())
      .where(sql`${t.programmeId} IS NOT NULL`),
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
