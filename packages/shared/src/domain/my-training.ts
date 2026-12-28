// SPDX-License-Identifier: AGPL-3.0-only
// "Min träning" (P3.25 part A, ADR 0082): what is sent and answered. A workout
// belongs to a person; nobody at a club reads it.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";
import {
  FEELINGS,
  SWIM_STROKES,
  TRAINING_FORM_KEYS,
  TRAINING_RANGE_DAYS,
  type TrainingFormKey,
  WORKOUT_NOTE_MAX,
  WORKOUT_TITLE_MAX,
} from "./training-forms.ts";

const DAY_MS = 86_400_000;

export const TRAINING_CONSENT_TEXT_VERSION = 1;

/** What only one form has (`workouts.measures`). A new form's go here. */
export const WORKOUT_MEASURES = {
  run: z.object({}).strict(),
  walk: z.object({}).strict(),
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
const TimeZoneSchema = z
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

const WorkoutFields = z.object({
  form: z.enum(TRAINING_FORM_KEYS),
  startedAt: at,
  timeZone: TimeZoneSchema,
  durationS: z.number().int().min(1).max(604_800).nullable().default(null),
  distanceM: z.number().int().min(1).max(2_000_000).nullable().default(null),
  climbM: z.number().int().min(0).max(30_000).nullable().default(null),
  /** What only this form has; for `swim`: poolLengthM, lengths and stroke. */
  measures: z.record(z.string(), z.unknown()).default({}),
  title: z.string().trim().max(WORKOUT_TITLE_MAX).nullable().default(null),
  /** Written for oneself: a guardian of a child from 13 does not get it. */
  note: z.string().trim().max(WORKOUT_NOTE_MAX).nullable().default(null),
  feeling: z.enum(FEELINGS).nullable().default(null),
  /** Average pulse, beats a minute. */
  pulse: z.number().int().min(25).max(250).nullable().default(null),
});

type Fields = z.output<typeof WorkoutFields>;

function checkFields(value: Fields, ctx: z.RefinementCtx): void {
  const measures = WORKOUT_MEASURES[value.form].safeParse(value.measures);
  if (!measures.success) {
    ctx.addIssue({ code: "custom", path: ["measures"], message: "not measures of this form" });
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
})
  .strict()
  .superRefine(checkFields)
  .openapi("AddWorkoutRequest");
export type AddWorkoutInput = z.input<typeof AddWorkoutSchema>;
export type AddWorkoutData = z.output<typeof AddWorkoutSchema>;

/** The whole workout as it is to be: what is left out is removed. */
export const UpdateWorkoutSchema = WorkoutFields.strict()
  .superRefine(checkFields)
  .openapi("UpdateWorkoutRequest");
export type UpdateWorkoutInput = z.input<typeof UpdateWorkoutSchema>;
export type UpdateWorkoutData = z.output<typeof UpdateWorkoutSchema>;

/**
 * Who can see a workout, for the sentence beside it: the person alone, or a
 * child's guardians too, from the consent age without the note.
 */
export const WORKOUT_AUDIENCES = ["self", "guardians", "guardians_without_note"] as const;
export type WorkoutAudience = (typeof WORKOUT_AUDIENCES)[number];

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
