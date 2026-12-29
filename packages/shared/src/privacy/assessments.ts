// SPDX-License-Identifier: AGPL-3.0-only
// Assessments before a sensitive function is turned on (P3.31 part B, ADR
// 0091): what it is for, who sees it, the risks and what was decided. The
// data protection contact advises, the board or a club manager decides.
// Nothing is locked: a club may go against the advice, or go on without an
// assessment, and says why. The texts are about the function, not about people.

import { PersonSummarySchema } from "../auth/schemas.ts";
import type { PublicSquads } from "../public-pages/items.ts";
import { z } from "../zod.ts";

/**
 * The functions that ask for an assessment, by a stable key (never renamed:
 * the rows hold it). A new one (video, positions) is a line here, its texts
 * (`dataProtection.assessments.functions.<key>`), how to see whether it is on
 * (the API's ASSESSED_FUNCTION_STATE) and a call to turnOnInTx where it is
 * turned on; no migration.
 */
export const ASSESSED_FUNCTIONS = {
  /** The club's page for everyone on the internet (P3.11). */
  public_page: { settings: "public-site" },
  /** Names of adult players on it. */
  public_squads: { settings: "public-site" },
  /** Names of players under the adult age too. */
  public_squads_children: { settings: "public-site" },
  /** Film for the teams' own learning (P4.1). */
  film_learning: { settings: "film" },
  /** Members may share their workouts with their teams' leaders (P3.25 part D). */
  workout_sharing: { settings: "workout-sharing" },
  /** Chosen leaders may write a training programme for one person (P3.38 part B). */
  person_programmes: { settings: "workout-sharing" },
  /** Plans for one person's development, with the teams' leaders (P3.41). */
  development_plans: { settings: "development-plans" },
} as const satisfies Record<string, { settings: string }>;
export type AssessedFunction = keyof typeof ASSESSED_FUNCTIONS;
export const ASSESSED_FUNCTION_KEYS = Object.keys(ASSESSED_FUNCTIONS) as [
  AssessedFunction,
  ...AssessedFunction[],
];

/** An assessment of the wider function covers the narrower one. */
export const ASSESSMENT_COVERED_BY: Partial<Record<AssessedFunction, AssessedFunction>> = {
  public_squads: "public_squads_children",
};

/** What a choice of squads turns on; null: nobody's names. */
export const squadsFunction = (squads: PublicSquads): AssessedFunction | null =>
  squads === "all" ? "public_squads_children" : squads === "adults" ? "public_squads" : null;

const SQUADS_WIDTH: Readonly<Record<PublicSquads, number>> = { none: 0, adults: 1, all: 2 };
/** Whether a choice shows more people than before: only that asks for an assessment. */
export const widensSquads = (from: PublicSquads, to: PublicSquads): boolean =>
  SQUADS_WIDTH[to] > SQUADS_WIDTH[from];

/** `asked`: the club had the function on already and is asked to write. */
export const ASSESSMENT_STATES = ["asked", "waiting", "decided"] as const;
export type AssessmentState = (typeof ASSESSMENT_STATES)[number];
export const ASSESSMENT_ADVICE = ["go_ahead", "with_changes", "advise_against"] as const;
export type AssessmentAdvice = (typeof ASSESSMENT_ADVICE)[number];
export const ASSESSMENT_DECISIONS = ["on", "off"] as const;
export type AssessmentDecision = (typeof ASSESSMENT_DECISIONS)[number];

export const ASSESSMENT_TEXT_MAX = 4000;
export const ASSESSMENT_REASON_MAX = 1000;
/** Kept this long after a newer decision has replaced it; the latest stays with the club. */
export const ASSESSMENT_RETENTION_YEARS = 5;

const text = z.string().trim().min(1).max(ASSESSMENT_TEXT_MAX);
const reason = z.string().trim().min(1).max(ASSESSMENT_REASON_MAX);
const time = z.iso.datetime({ offset: true });

export const AssessmentParamsSchema = z.object({
  clubId: z.uuid(),
  function: z.enum(ASSESSED_FUNCTION_KEYS),
});
export type AssessmentParams = z.infer<typeof AssessmentParamsSchema>;

/** Going on without a decided assessment: the reason, which is recorded. */
export const WithoutAssessmentSchema = z.object({ reason }).strict().openapi("WithoutAssessment");
export type WithoutAssessment = z.infer<typeof WithoutAssessmentSchema>;
export const TurnOnPublicSiteSchema = z
  .object({ withoutAssessment: WithoutAssessmentSchema.optional() })
  .strict()
  .openapi("TurnOnPublicSite");
export type TurnOnPublicSiteInput = z.infer<typeof TurnOnPublicSiteSchema>;

export const WriteAssessmentSchema = z
  .object({
    purpose: text,
    audience: text,
    risks: text,
    /** What the club does about the risks. */
    measures: z.string().trim().max(ASSESSMENT_TEXT_MAX).nullable().default(null),
  })
  .strict()
  .openapi("WriteAssessment");
export type WriteAssessmentInput = z.input<typeof WriteAssessmentSchema>;

/** `writtenAt` is the text the reader had on the screen: refused when it has changed. */
export const AdviseAssessmentSchema = z
  .object({
    advice: z.enum(ASSESSMENT_ADVICE),
    text: reason.nullable().default(null),
    writtenAt: time,
  })
  .strict()
  .refine((a) => a.advice === "go_ahead" || a.text !== null, {
    path: ["text"],
    message: "required",
  })
  .openapi("AdviseAssessment");
export type AdviseAssessmentInput = z.input<typeof AdviseAssessmentSchema>;

export const DecideAssessmentSchema = z
  .object({
    decision: z.enum(ASSESSMENT_DECISIONS),
    /** Required when the decision goes against the advice. */
    reason: reason.nullable().default(null),
    writtenAt: time,
  })
  .strict()
  .openapi("DecideAssessment");
export type DecideAssessmentInput = z.input<typeof DecideAssessmentSchema>;

export const AssessmentSchema = z
  .object({
    id: z.uuid(),
    version: z.number().int(),
    state: z.enum(ASSESSMENT_STATES),
    /** Null: the function was turned on without an assessment, or one is asked for. */
    written: z
      .object({
        purpose: z.string(),
        audience: z.string(),
        risks: z.string(),
        measures: z.string().nullable(),
        by: PersonSummarySchema.nullable(),
        at: time,
      })
      .nullable(),
    advice: z
      .object({
        advice: z.enum(ASSESSMENT_ADVICE),
        text: z.string().nullable(),
        by: PersonSummarySchema.nullable(),
        at: time,
      })
      .nullable(),
    decision: z
      .object({
        decision: z.enum(ASSESSMENT_DECISIONS),
        reason: z.string().nullable(),
        by: PersonSummarySchema.nullable(),
        at: time,
      })
      .nullable(),
  })
  .openapi("PrivacyAssessment");
export type PrivacyAssessment = z.infer<typeof AssessmentSchema>;

const status = {
  function: z.enum(ASSESSED_FUNCTION_KEYS),
  on: z.boolean(),
  /** It can be turned on without giving a reason: the latest decision was yes to a written assessment. */
  cleared: z.boolean(),
  /** It is on and nobody has written: the club is asked to. */
  asked: z.boolean(),
  /** Written and waiting for a decision. */
  waiting: z.boolean(),
};
export const AssessmentStatusSchema = z.object(status).openapi("PrivacyAssessmentStatus");
export type AssessmentStatus = z.infer<typeof AssessmentStatusSchema>;
export const AssessmentListSchema = z
  .object({ items: z.array(AssessmentStatusSchema) })
  .openapi("PrivacyAssessmentList");
export type AssessmentList = z.infer<typeof AssessmentListSchema>;

/** One function: its state and its assessments, the latest first. */
export const AssessmentPageSchema = z
  .object({
    ...status,
    items: z.array(AssessmentSchema),
    nextCursor: z.uuid().nullable(),
    /** Whether somebody has the task of advising. */
    hasAdviser: z.boolean(),
    mayAdvise: z.boolean(),
    mayDecide: z.boolean(),
  })
  .openapi("PrivacyAssessmentPage");
export type AssessmentPage = z.infer<typeof AssessmentPageSchema>;
