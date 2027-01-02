// SPDX-License-Identifier: AGPL-3.0-only
// "Min utveckling över tid" in "Min träning" (P3.38 part D, ADR 0100 decision 8;
// docs/dpia-my-training.md, section 15): the choice, and the figures one sees
// about oneself from 16. Worked out from one's own workouts when they are asked
// for. No address here takes another person's ID, and no answer says what
// was best when, that something was beaten, or better or worse.

import { z } from "../zod.ts";
import { ExerciseSetSchema } from "./my-training.ts";
import { DEVELOPMENT_FORMS, type TrainingFormKey } from "./training-forms.ts";

/** The text one agrees to when it is turned on (`consentTexts.training_detail`). */
export const TRAINING_DETAIL_TEXT_VERSION = 1;

export const TrainingDevelopmentSchema = z
  .object({
    on: z.boolean(),
    /** When it was turned on, and which text was agreed to; null while it is off. */
    chosenAt: z.iso.datetime({ offset: true }).nullable(),
    textVersion: z.number().int().nullable(),
    /** The forms with something to show (`/me/training/development/{form}`); empty while it is off. */
    forms: z.array(z.string()),
    /** There are exercises from the gym (`/me/exercises/{exerciseId}/development`). */
    exercises: z.boolean(),
  })
  .openapi("TrainingDevelopment");
export type TrainingDevelopment = z.infer<typeof TrainingDevelopmentSchema>;

export const PutTrainingDevelopmentSchema = z
  .object({
    /** The version of the text that was shown. */
    textVersion: z.number().int().positive(),
  })
  .strict()
  .openapi("PutTrainingDevelopmentRequest");
export type PutTrainingDevelopmentInput = z.infer<typeof PutTrainingDevelopmentSchema>;

export const DevelopmentFormParamsSchema = z.object({
  form: z.enum(DEVELOPMENT_FORMS as [TrainingFormKey, ...TrainingFormKey[]]),
});

export const DevelopmentMonthSchema = z
  .object({
    /** YYYY-MM, where each workout was done. */
    month: z.string(),
    distanceM: z.number().int().nullable(),
    /**
     * As the form's figure: seconds per km or per 100 m, or metres per hour; over
     * the month's workouts that have both a distance and a time.
     */
    value: z.number().int().nullable(),
    climbM: z.number().int().nullable(),
  })
  .openapi("DevelopmentMonth");
export type DevelopmentMonth = z.infer<typeof DevelopmentMonthSchema>;

export const FormDevelopmentSchema = z
  .object({
    form: z.string(),
    /** `pace` (s/km), `speed` (m/h) or `pace_100` (s/100 m): what `value` is. */
    figure: z.string(),
    longest: z.object({ distanceM: z.number().int(), workoutId: z.uuid() }).nullable(),
    /** The form's fixed distances that have a time, shortest distance first. */
    shortest: z.array(
      z.object({
        distanceM: z.number().int(),
        durationS: z.number().int(),
        workoutId: z.uuid(),
        /** A split or an interval of the workout, not all of it. */
        split: z.boolean(),
      }),
    ),
    /**
     * Two years at the most, oldest first, from the first month with anything in
     * it. Null is "nothing written": shown as a gap, never as a zero.
     */
    months: z.array(DevelopmentMonthSchema),
  })
  .openapi("FormDevelopment");
export type FormDevelopment = z.infer<typeof FormDevelopmentSchema>;

export const ExerciseDevelopmentSchema = z
  .object({
    exerciseId: z.uuid(),
    /** The heaviest set; of several, the one with the most times. Null without weights. */
    heaviest: z.object({ set: ExerciseSetSchema, workoutId: z.uuid() }).nullable(),
    /** The most times in one set with each weight, the heaviest weight first. */
    mostTimes: z.array(
      z.object({ weightG: z.number().int(), reps: z.number().int(), workoutId: z.uuid() }),
    ),
  })
  .openapi("ExerciseDevelopment");
export type ExerciseDevelopment = z.infer<typeof ExerciseDevelopmentSchema>;
