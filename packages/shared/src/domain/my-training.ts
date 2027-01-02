// SPDX-License-Identifier: AGPL-3.0-only
// "Min träning" (P3.25 parts A and C, ADR 0082): what is sent and answered. A workout
// belongs to a person; nobody at a club reads it.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";
import {
  EXERCISE_NAME_MAX,
  EXERCISE_SETS_MAX,
  FEELINGS,
  hasExercises,
  hasSplits,
  SET_MAX,
  SWIM_STROKES,
  TRAINING_FORM_KEYS,
  TRAINING_RANGE_DAYS,
  type TrainingFormKey,
  WORKOUT_EXERCISES_MAX,
  WORKOUT_NOTE_MAX,
  WORKOUT_SPLITS_MAX,
  WORKOUT_TITLE_MAX,
} from "./training-forms.ts";
import { WorkoutProgrammeSchema } from "./training-programmes.ts";

const DAY_MS = 86_400_000;

export const TRAINING_CONSENT_TEXT_VERSION = 4;

/** What only one form has (`workouts.measures`). A new form's go here. */
export const WORKOUT_MEASURES = {
  run: z.object({}).strict(),
  walk: z.object({}).strict(),
  bike: z.object({}).strict(),
  ski: z.object({}).strict(),
  gym: z.object({}).strict(),
  swim: z
    .object({
      poolLengthM: z.number().int().min(10).max(100).optional(),
      lengths: z.number().int().min(1).max(5000).optional(),
      stroke: z.enum(SWIM_STROKES).optional(),
    })
    .strict(),
} as const satisfies Record<TrainingFormKey, z.ZodType>;

/** The time zone's name as the platform knows it. */
export const TimeZoneSchema = z
  .string()
  .max(64)
  .refine(
    (zone) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: zone });
        return true;
      } catch {
        return false;
      }
    },
    { message: "unknown time zone" },
  );

const at = z.iso.datetime({ offset: true });

const counted = (max: number) => z.number().int().min(1).max(max).nullable().default(null);

/** One set: at least one of the three. */
export const ExerciseSetSchema = z
  .object({
    reps: counted(SET_MAX.reps),
    /** Whole grams. */
    weightG: counted(SET_MAX.weightG),
    seconds: counted(SET_MAX.seconds),
  })
  .strict()
  .refine((s) => s.reps !== null || s.weightG !== null || s.seconds !== null, {
    message: "an empty set",
  })
  .openapi("ExerciseSet");

/**
 * An exercise of a workout, known by its name: the same name again is the
 * same exercise, whoever wrote it first.
 */
export const WorkoutExerciseInputSchema = z
  .object({
    name: z.string().trim().min(1).max(EXERCISE_NAME_MAX),
    /**
     * Where the name comes from, when it was picked in a club's training
     * library. If the caller may read it there it is that exercise's title;
     * otherwise the name counts as the person's own, and nothing is refused.
     */
    library: z.object({ clubId: z.uuid(), itemId: z.uuid() }).strict().optional(),
    sets: z.array(ExerciseSetSchema).max(EXERCISE_SETS_MAX),
  })
  .strict()
  .openapi("WorkoutExerciseInput");

export const WorkoutExercisesInputSchema = z
  .array(WorkoutExerciseInputSchema)
  .max(WORKOUT_EXERCISES_MAX);

const durationS = z.number().int().min(1).max(604_800).nullable().default(null);
const distanceM = z.number().int().min(1).max(2_000_000).nullable().default(null);

/** A split or an interval, written by hand (P3.38 part D): a distance, a time or both. */
export const WorkoutSplitSchema = z
  .object({
    distanceM,
    durationS,
    /** The rest between two intervals: it has no shortest time. */
    rest: z.boolean().default(false),
  })
  .strict()
  .refine((s) => s.distanceM !== null || s.durationS !== null, { message: "an empty split" })
  .openapi("WorkoutSplit");

const WorkoutFields = z.object({
  form: z.enum(TRAINING_FORM_KEYS),
  startedAt: at,
  timeZone: TimeZoneSchema,
  durationS,
  distanceM,
  climbM: z.number().int().min(0).max(30_000).nullable().default(null),
  /** What only this form has; for `swim`: poolLengthM, lengths and stroke. */
  measures: z.record(z.string(), z.unknown()).default({}),
  title: z.string().trim().max(WORKOUT_TITLE_MAX).nullable().default(null),
  /** Written for oneself: a guardian of a child from 13 does not get it. */
  note: z.string().trim().max(WORKOUT_NOTE_MAX).nullable().default(null),
  feeling: z.enum(FEELINGS).nullable().default(null),
  /** Average pulse, beats a minute. */
  pulse: z.number().int().min(25).max(250).nullable().default(null),
  /**
   * The gym's exercises, in order, instead of those that are there. Stays as it
   * is when it is left out (an app from before it), as the splits do.
   */
  exercises: WorkoutExercisesInputSchema.optional(),
  /** Splits and intervals, in order, instead of those that are there; not at the gym. */
  splits: z.array(WorkoutSplitSchema).max(WORKOUT_SPLITS_MAX).optional(),
});

type Fields = z.output<typeof WorkoutFields>;

function checkFields(value: Fields, ctx: z.RefinementCtx): void {
  const measures = WORKOUT_MEASURES[value.form].safeParse(value.measures);
  if (!measures.success) {
    ctx.addIssue({ code: "custom", path: ["measures"], message: "not measures of this form" });
  }
  if (value.exercises?.length && !hasExercises(value.form)) {
    ctx.addIssue({ code: "custom", path: ["exercises"], message: "not a form with exercises" });
  }
  if (value.splits?.length && !hasSplits(value.form)) {
    ctx.addIssue({ code: "custom", path: ["splits"], message: "not a form with splits" });
  }
  const started = new Date(value.startedAt).getTime();
  // A day's leeway: a phone's clock, and being on the other side of the date line.
  if (started > Date.now() + DAY_MS) {
    ctx.addIssue({ code: "custom", path: ["startedAt"], message: "not yet" });
  }
  if (started < Date.UTC(1950, 0, 1)) {
    ctx.addIssue({ code: "custom", path: ["startedAt"], message: "too long ago" });
  }
}

export const AddWorkoutSchema = WorkoutFields.extend({
  /** Made by the client: sent again, it answers with the workout already saved. */
  clientId: z.uuid(),
  /** Whose; one's own by default. */
  personId: z.uuid().optional(),
  /** A club's session this is one's own result of. */
  activityId: z.uuid().nullable().default(null),
  /** Done from a programme of the same person's. One that is gone by now is no error: null then. */
  programme: WorkoutProgrammeSchema.nullable().default(null),
  /** Done from a leader's tip (P3.25 part D). One that is gone by now is no error. */
  tipId: z.uuid().nullable().optional(),
})
  .strict()
  .superRefine(checkFields)
  .openapi("AddWorkoutRequest");
export type AddWorkoutInput = z.input<typeof AddWorkoutSchema>;
export type AddWorkoutData = z.output<typeof AddWorkoutSchema>;

/** The whole workout as it is to be: what is left out is removed, but for the exercises and splits. */
export const UpdateWorkoutSchema = WorkoutFields.strict()
  .superRefine(checkFields)
  .openapi("UpdateWorkoutRequest");
export type UpdateWorkoutInput = z.input<typeof UpdateWorkoutSchema>;
export type UpdateWorkoutData = z.output<typeof UpdateWorkoutSchema>;

/**
 * Who can see a workout, for the sentence beside it: the person alone, or a
 * child's guardians too, from the consent age without the note.
 */
export const WORKOUT_AUDIENCES = ["self", "guardians", "guardians_limited"] as const;
export type WorkoutAudience = (typeof WORKOUT_AUDIENCES)[number];

export const WorkoutExerciseSchema = z
  .object({
    /**
     * The exercise, the same each time it is done (`/me/exercises/{exerciseId}`).
     * Null, as the name, for a guardian of a child who decides for themselves,
     * when the child wrote the name.
     */
    exerciseId: z.uuid().nullable(),
    name: z.string().nullable(),
    /** The name is from a club's training library, not the person's own words. */
    fromLibrary: z.boolean(),
    sets: z.array(ExerciseSetSchema),
  })
  .openapi("WorkoutExercise");
export type WorkoutExercise = z.infer<typeof WorkoutExerciseSchema>;

export const WorkoutSchema = z
  .object({
    id: z.uuid(),
    personId: z.uuid(),
    clientId: z.uuid(),
    /** A key of TRAINING_FORMS; an unknown one is from a newer server. */
    form: z.string(),
    startedAt: at,
    timeZone: z.string(),
    durationS: z.number().int().nullable(),
    distanceM: z.number().int().nullable(),
    climbM: z.number().int().nullable(),
    measures: z.record(z.string(), z.unknown()),
    title: z.string().nullable(),
    /** Null also for a guardian of a child who decides for themselves. */
    note: z.string().nullable(),
    feeling: z.string().nullable(),
    pulse: z.number().int().nullable(),
    activityId: z.uuid().nullable(),
    /** `manual`, `gps` or `file`. */
    source: z.string(),
    /** One of WORKOUT_AUDIENCES: nobody at a club, in any case. */
    audience: z.string(),
    /** May change and remove it. */
    canManage: z.boolean(),
    /** The programme's session it was; null also for whoever may not see the programme. */
    programme: WorkoutProgrammeSchema.nullable().optional(),
    /** At the gym, and only on the workout itself: lists leave them out. */
    exercises: z.array(WorkoutExerciseSchema).optional(),
    /** Forms that have them, and only on the workout itself: lists leave them out. */
    splits: z.array(WorkoutSplitSchema).optional(),
  })
  .openapi("Workout");
export type Workout = z.infer<typeof WorkoutSchema>;

export const WorkoutPageSchema = z
  .object({ items: z.array(WorkoutSchema), nextCursor: z.uuid().nullable() })
  .openapi("WorkoutPage");
export type WorkoutPage = z.infer<typeof WorkoutPageSchema>;

export const WorkoutParamsSchema = z.object({ workoutId: z.uuid() });

export const WorkoutListQuerySchema = z.object({
  personId: z.uuid().optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type WorkoutListQuery = z.infer<typeof WorkoutListQuerySchema>;

export const TrainingQuerySchema = z
  .object({ personId: z.uuid().optional(), from: at, to: at })
  .refine(
    (q) => {
      const length = new Date(q.to).getTime() - new Date(q.from).getTime();
      return length > 0 && length <= TRAINING_RANGE_DAYS * DAY_MS;
    },
    { message: `at most ${TRAINING_RANGE_DAYS} days`, path: ["to"] },
  );
export type TrainingQuery = z.infer<typeof TrainingQuerySchema>;

/** A training or match of a club, read from the club's own calendar. */
export const TrainingSessionSchema = z
  .object({
    activityId: z.uuid(),
    clubId: z.uuid(),
    clubName: z.string(),
    kind: z.string(),
    kindLabel: z.string().nullable(),
    title: z.string(),
    startsAt: at,
    endsAt: at,
    allDay: z.boolean(),
    place: z.string().nullable(),
    /** `attended` (marked present), `said_yes` (no mark was taken) or `coming`. */
    state: z.string(),
  })
  .openapi("TrainingSession");
export type TrainingSession = z.infer<typeof TrainingSessionSchema>;

export const TrainingPersonSchema = z
  .object({
    person: PersonSummarySchema,
    self: z.boolean(),
    consentedAt: at.nullable(),
    /** May say yes for them, or take it back (which deletes everything). */
    canConsent: z.boolean(),
    /** No yes is taken until the birth date is filled in: it decides who gives it. */
    birthDateMissing: z.boolean(),
    /** May add and change workouts. */
    canManage: z.boolean(),
    audience: z.string(),
  })
  .openapi("TrainingPerson");
export type TrainingPerson = z.infer<typeof TrainingPersonSchema>;

export const TrainingSumsSchema = z
  .object({
    /** One's own workouts per form, most first. */
    forms: z.array(
      z.object({
        form: z.string(),
        count: z.number().int(),
        durationS: z.number().int(),
        distanceM: z.number().int(),
        climbM: z.number().int(),
      }),
    ),
    /** The clubs' sessions that have been: counted on their own, so nothing counts twice. */
    sessions: z.object({ count: z.number().int(), durationS: z.number().int() }),
  })
  .openapi("TrainingSums");
export type TrainingSums = z.infer<typeof TrainingSumsSchema>;

export const MyTrainingSchema = z
  .object({
    /** Oneself, and the children whose training one may see. */
    people: z.array(TrainingPersonSchema),
    /** Whose the rest is. Empty lists until a consent has been given. */
    personId: z.uuid(),
    workouts: z.array(WorkoutSchema),
    /** There are more workouts in the range than are shown. */
    more: z.boolean(),
    sessions: z.array(TrainingSessionSchema),
    sums: TrainingSumsSchema,
    /**
     * Whether the caller sees their own figures over time ("Min utveckling över
     * tid", from 16). Null on anybody else's page and for whoever cannot turn it
     * on: nobody is told about another person.
     */
    development: z.object({ on: z.boolean() }).nullable().optional(),
  })
  .openapi("MyTraining");
export type MyTraining = z.infer<typeof MyTrainingSchema>;

export const GiveTrainingConsentSchema = z
  .object({
    personId: z.uuid().optional(),
    /** The version of the text that was shown. */
    textVersion: z.number().int().positive(),
  })
  .strict()
  .openapi("GiveTrainingConsentRequest");
export type GiveTrainingConsentInput = z.infer<typeof GiveTrainingConsentSchema>;

export const TrainingSubjectQuerySchema = z.object({ personId: z.uuid().optional() });
export type TrainingSubjectQuery = z.infer<typeof TrainingSubjectQuerySchema>;

// --- Exercises (part C) ----------------------------------------------------------------

/** One time an exercise was done. */
const ExerciseTimeSchema = z.object({
  workoutId: z.uuid(),
  startedAt: at,
  sets: z.array(ExerciseSetSchema),
});

export const MyExerciseSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    fromLibrary: z.boolean(),
    /** "Last time": the latest it was done. */
    last: ExerciseTimeSchema,
  })
  .openapi("MyExercise");
export type MyExercise = z.infer<typeof MyExerciseSchema>;

export const MyExercisesSchema = z
  .object({
    personId: z.uuid(),
    /** Every exercise the person has done, the latest first. */
    items: z.array(MyExerciseSchema),
  })
  .openapi("MyExercises");
export type MyExercises = z.infer<typeof MyExercisesSchema>;

export const ExerciseParamsSchema = z.object({ exerciseId: z.uuid() });

export const ExerciseProgressSchema = z
  .object({
    exercise: MyExerciseSchema.pick({ id: true, name: true, fromLibrary: true }),
    personId: z.uuid(),
    /** The times it was done, newest first. */
    items: z.array(ExerciseTimeSchema.extend({ id: z.uuid() })),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("ExerciseProgress");
export type ExerciseProgress = z.infer<typeof ExerciseProgressSchema>;
