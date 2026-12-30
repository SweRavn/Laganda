// SPDX-License-Identifier: AGPL-3.0-only
// A plan for one person's development (P3.41 part A, ADR 0103;
// docs/dpia-development-plan.md): the switches, the offer, who must say yes,
// goals, follow-ups and who reads. No answer, count or error says that
// somebody has no plan, has said no, or that something is held back.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { WithoutAssessmentSchema } from "../privacy/assessments.ts";
import { z } from "../zod.ts";
import { PageQuerySchema } from "./responses.ts";
import { CHAT_REPORT_NOTE_MAX_LENGTH, CHAT_REPORT_REASONS } from "./safeguarding.ts";

/** The text one says yes to when a plan starts (`consentTexts.development_plan`). */
export const DEVELOPMENT_PLAN_TEXT_VERSION = 1;

/**
 * Who says yes (DPIA, U1): under `own` a guardian; under `alone` the person and
 * a guardian; from then on the person. Under `adult` the guardians read. The
 * same numbers are in app.development_plan_agreed(); a test compares them.
 */
export const DEVELOPMENT_PLAN_AGES = { own: 13, alone: 16, adult: 18 } as const;

export const DEVELOPMENT_PLAN_LIMITS = {
  activeGoals: 3,
  /** Proposals that wait for an answer. */
  proposedGoals: 10,
  /** Of every status, in one plan. */
  goals: 100,
  goalText: 500,
  practice: 2000,
  exercisesPerGoal: 5,
  programmesPerGoal: 5,
  worksPerGoal: 5,
  badgesPerGoal: 5,
  followup: 4000,
  /** In one plan. */
  followups: 1000,
  /** How far ahead the next follow-up may be. */
  nextDays: 366,
  /** The club's own templates for a follow-up, and what is in one. */
  templates: 20,
  templateName: 80,
  templateQuestions: 10,
  templateQuestion: 150,
  /** A message in the conversation. */
  message: 4000,
  /** How long the one who wrote something may change it. */
  changeHours: 24,
  draftDays: 14,
  offerDays: 30,
  /** After the person has ended it: time to download or change one's mind. */
  endedDays: 30,
  /** After the club or the team has turned the function off. */
  offDays: 90,
  /** From the day something was written. */
  writtenYears: 3,
  /** After the person has left the club. */
  leftMonths: 12,
} as const;

export const DEVELOPMENT_ROLES = ["person", "guardian", "leader"] as const;
export type DevelopmentRole = (typeof DEVELOPMENT_ROLES)[number];

export const DEVELOPMENT_GOAL_STATUSES = ["proposed", "active", "reached", "closed"] as const;
export type DevelopmentGoalStatus = (typeof DEVELOPMENT_GOAL_STATUSES)[number];

/** Who has said yes to a plan. */
export interface DevelopmentYes {
  person: boolean;
  guardian: boolean;
}

/** Whose yes is missing, or first of all the birth date that says whose is needed. */
export type DevelopmentWaitsFor = "person" | "guardian" | "birth_date";

/**
 * What a plan still waits for: nothing, and it is open. Without a birth date it
 * is never open: the person may be a child whose guardians have not been asked.
 * The same rule as app.development_plan_agreed().
 */
export function developmentPlanWaitsFor(
  age: number | null,
  yes: DevelopmentYes,
): DevelopmentWaitsFor[] {
  if (age === null) return ["birth_date"];
  return [
    ...(age >= DEVELOPMENT_PLAN_AGES.own && !yes.person ? (["person"] as const) : []),
    ...(age < DEVELOPMENT_PLAN_AGES.alone && !yes.guardian ? (["guardian"] as const) : []),
  ];
}

/** What decides whether the conversation of a plan can be written in (part B). */
export interface DevelopmentConversationFacts {
  age: number | null;
  yes: DevelopmentYes;
  /** Ended, or turned off by the club or by every team it is with. */
  closed: boolean;
  /** Parents and legal guardians now. */
  guardians: number;
  /** Teams it is with that use plans now and where the person takes part. */
  teams: number;
}
/**
 * Why nobody can write in it: `closed`; `waiting` for somebody's yes, or for the
 * birth date; `no_guardian`: a person under 18 is never alone there with an
 * adult; `no_team`: nobody at the club reads it. Null: it is open.
 */
export type DevelopmentConversationClosed = "closed" | "waiting" | "no_guardian" | "no_team";
export function developmentConversationClosed(
  plan: DevelopmentConversationFacts,
): DevelopmentConversationClosed | null {
  if (plan.closed) return "closed";
  if (plan.age === null || developmentPlanWaitsFor(plan.age, plan.yes).length > 0) return "waiting";
  if (plan.age < DEVELOPMENT_PLAN_AGES.adult && plan.guardians === 0) return "no_guardian";
  return plan.teams === 0 ? "no_team" : null;
}

const at = z.iso.datetime({ offset: true });
const day = z.iso.date();
const line = (max: number) => z.string().trim().min(1).max(max);

// --- The switches -------------------------------------------------------------------------

export const ClubDevelopmentSettingsSchema = z
  .object({
    /** Off, there are no plans in the club for anybody but those who have one. */
    plansOn: z.boolean(),
  })
  .openapi("ClubDevelopmentPlanSettings");
export type ClubDevelopmentSettings = z.infer<typeof ClubDevelopmentSettingsSchema>;

export const UpdateClubDevelopmentSettingsSchema = z
  .object({
    plansOn: z.boolean(),
    /** Why it is turned on without an assessment of the club's own. */
    withoutAssessment: WithoutAssessmentSchema.optional(),
  })
  .strict()
  .openapi("UpdateClubDevelopmentPlanSettingsRequest");
export type UpdateClubDevelopmentSettingsInput = z.input<
  typeof UpdateClubDevelopmentSettingsSchema
>;

export const TeamDevelopmentSettingsSchema = z
  .object({ plansOn: z.boolean() })
  .openapi("TeamDevelopmentPlanSettings");
export type TeamDevelopmentSettings = z.infer<typeof TeamDevelopmentSettingsSchema>;

export const UpdateTeamDevelopmentSettingsSchema = z
  .object({ plansOn: z.boolean() })
  .strict()
  .openapi("UpdateTeamDevelopmentPlanSettingsRequest");
export type UpdateTeamDevelopmentSettingsInput = z.input<
  typeof UpdateTeamDevelopmentSettingsSchema
>;

// --- One's own: offers and plans, by club ----------------------------------------------------

export const DevelopmentSubjectQuerySchema = z.object({
  /** One's child under 18; left out: oneself. */
  personId: z.uuid().optional(),
});
export type DevelopmentSubjectQuery = z.output<typeof DevelopmentSubjectQuerySchema>;

export const DevelopmentOfferSchema = z
  .object({
    id: z.uuid(),
    groupId: z.uuid(),
    /** The leader; null when the reader may not see the name. */
    offeredBy: PersonSummarySchema.nullable(),
    createdAt: at,
    /** It is gone after this. */
    expiresAt: at,
  })
  .openapi("DevelopmentPlanOffer");

export const DevelopmentPlanStateSchema = z
  .object({
    clubId: z.uuid(),
    clubName: z.string(),
    /** `none`, `waiting` (for somebody's yes), `open` or `ended`. */
    state: z.string(),
    planId: z.uuid().nullable(),
    /**
     * `person`, `guardian`: whose yes it waits for; `birth_date`: it has to be
     * filled in first, and nobody can say yes before.
     */
    waitingFor: z.array(z.string()),
    /** Nothing can be written: ended, or turned off by the club or the team. */
    readOnly: z.boolean(),
    /** An ended or turned off plan is deleted then. */
    deletedOn: day.nullable(),
    /** The person's teams that use plans: one to start with, or to add. */
    teams: z.array(z.object({ groupId: z.uuid(), groupName: z.string(), chosen: z.boolean() })),
    offers: z.array(DevelopmentOfferSchema),
  })
  .openapi("DevelopmentPlanState");
export type DevelopmentPlanState = z.infer<typeof DevelopmentPlanStateSchema>;

export const MyDevelopmentPlansSchema = z
  .object({
    personId: z.uuid(),
    /** Who the caller is to the plan: `person` or `guardian`. */
    as: z.string(),
    /** May say yes: the person from 13, a guardian until 16. Nobody without a birth date. */
    canConsent: z.boolean(),
    /** The person has no birth date: it has to be filled in before a plan can be started. */
    birthDateMissing: z.boolean(),
    /** Under 13: the guardian says that the child has been asked. */
    askChild: z.boolean(),
    /** The clubs where there is something to show. */
    items: z.array(DevelopmentPlanStateSchema),
  })
  .openapi("MyDevelopmentPlans");
export type MyDevelopmentPlans = z.infer<typeof MyDevelopmentPlansSchema>;

const yes = {
  /** The version of the text that was shown. */
  textVersion: z.number().int().positive(),
  /** Needed for a child under 13: it has been asked, and wants this. */
  childAsked: z.boolean().default(false),
};

export const StartDevelopmentPlanSchema = z
  .object({
    personId: z.uuid().optional(),
    clubId: z.uuid(),
    /** The team whose leaders will read it. */
    groupId: z.uuid(),
    ...yes,
  })
  .strict()
  .openapi("StartDevelopmentPlanRequest");
export type StartDevelopmentPlanInput = z.input<typeof StartDevelopmentPlanSchema>;

export const DevelopmentPlanCreatedSchema = z
  .object({ id: z.uuid() })
  .openapi("DevelopmentPlanCreated");
export type DevelopmentPlanCreated = z.infer<typeof DevelopmentPlanCreatedSchema>;

export const DevelopmentOfferParamsSchema = z.object({ offerId: z.uuid() });

export const ConsentToDevelopmentPlanSchema = z
  .object(yes)
  .strict()
  .openapi("ConsentToDevelopmentPlanRequest");
export type ConsentToDevelopmentPlanInput = z.input<typeof ConsentToDevelopmentPlanSchema>;

// --- One plan ------------------------------------------------------------------------------

export const DevelopmentPlanParamsSchema = z.object({ planId: z.uuid() });
export const DevelopmentPlanTeamParamsSchema = z.object({ planId: z.uuid(), groupId: z.uuid() });
export const DevelopmentGoalParamsSchema = z.object({ planId: z.uuid(), goalId: z.uuid() });
export const DevelopmentGoalExerciseParamsSchema = z.object({
  planId: z.uuid(),
  goalId: z.uuid(),
  versionId: z.uuid(),
});
export const DevelopmentFollowupParamsSchema = z.object({ planId: z.uuid(), followupId: z.uuid() });

export const DevelopmentWorkSchema = z
  .object({ id: z.uuid(), title: z.string(), composer: z.string().nullable() })
  .openapi("DevelopmentGoalWork");
export type DevelopmentWork = z.infer<typeof DevelopmentWorkSchema>;
export const DevelopmentBadgeSchema = z
  .object({ id: z.uuid(), name: z.string(), description: z.string().nullable() })
  .openapi("DevelopmentGoalBadge");
export type DevelopmentBadge = z.infer<typeof DevelopmentBadgeSchema>;

export const DevelopmentGoalSchema = z
  .object({
    id: z.uuid(),
    /** One of DEVELOPMENT_GOAL_STATUSES. */
    status: z.string(),
    text: z.string(),
    /** What one practises, in words. */
    practice: z.string(),
    /** From the training library, as they were when they were put here. */
    exercises: z.array(z.object({ versionId: z.uuid(), itemId: z.uuid(), title: z.string() })),
    /**
     * The person's own programmes. `title` is null for a guardian who may only
     * know that it is there. A leader gets none, and is not told.
     */
    programmes: z.array(z.object({ id: z.uuid(), title: z.string().nullable() })),
    /**
     * Works of the repertoire and badges of the club, those that the person
     * may see now. Nothing says that one is left out.
     */
    works: z.array(DevelopmentWorkSchema),
    badges: z.array(DevelopmentBadgeSchema),
    /** `person`, `guardian` or `leader`. */
    proposedAs: z.string(),
    /** Null when the reader may not see the name. */
    proposedBy: PersonSummarySchema.nullable(),
    /** Somebody else has changed the words since: they are not all the proposer's. */
    reworded: z.boolean(),
    mine: z.boolean(),
    /** The caller may change its words now. */
    canChange: z.boolean(),
    createdAt: at,
    agreedAt: at.nullable(),
    closedAt: at.nullable(),
  })
  .openapi("DevelopmentGoal");
export type DevelopmentGoal = z.infer<typeof DevelopmentGoalSchema>;

export const DevelopmentReaderSchema = z.object({
  person: PersonSummarySchema,
  /** `person`, `guardian` or `leader`. */
  as: z.string(),
  /** A leader's team. */
  groupId: z.uuid().nullable(),
});

export const DevelopmentPlanSchema = z
  .object({
    id: z.uuid(),
    clubId: z.uuid(),
    person: PersonSummarySchema,
    /** Who the caller is to it: `person`, `guardian` or `leader`. */
    as: z.string(),
    /** `waiting`, `open` or `ended`; a leader only ever has an open one. */
    state: z.string(),
    /** `person`, `guardian` or `birth_date`, as in DevelopmentPlanState. */
    waitingFor: z.array(z.string()),
    readOnly: z.boolean(),
    deletedOn: day.nullable(),
    /** What the caller may do now. */
    can: z.object({
      consent: z.boolean(),
      /** Say yes to a goal, reach or close one. */
      decide: z.boolean(),
      /** Choose which teams' leaders read it. */
      teams: z.boolean(),
      propose: z.boolean(),
      writeFollowup: z.boolean(),
      end: z.boolean(),
      download: z.boolean(),
    }),
    /** The teams it is with. A leader gets those that they lead. */
    teams: z.array(z.object({ groupId: z.uuid(), groupName: z.string() })),
    /** Who can read it now: said on the page, to everybody who can. */
    readers: z.array(DevelopmentReaderSchema),
    /** Readers whose names the caller may not see. */
    readersHidden: z.number().int(),
    goals: z.array(DevelopmentGoalSchema),
    /**
     * The day somebody has chosen for the next follow-up. Null when there is
     * none, and once it has passed: no plan is late.
     */
    nextFollowupOn: day.nullable(),
    createdAt: at,
  })
  .openapi("DevelopmentPlan");
export type DevelopmentPlan = z.infer<typeof DevelopmentPlanSchema>;

const GoalContentShape = {
  text: line(DEVELOPMENT_PLAN_LIMITS.goalText),
  practice: z.string().trim().max(DEVELOPMENT_PLAN_LIMITS.practice).default(""),
  /** Versions of exercises in the training library. */
  exercises: z.array(z.uuid()).max(DEVELOPMENT_PLAN_LIMITS.exercisesPerGoal).default([]),
  /**
   * The person's own programmes. Left out: as they are; a leader cannot
   * change them.
   */
  programmes: z.array(z.uuid()).max(DEVELOPMENT_PLAN_LIMITS.programmesPerGoal).optional(),
  /** From DevelopmentGoalChoices, or there already. Left out: as they are. */
  works: z.array(z.uuid()).max(DEVELOPMENT_PLAN_LIMITS.worksPerGoal).optional(),
  badges: z.array(z.uuid()).max(DEVELOPMENT_PLAN_LIMITS.badgesPerGoal).optional(),
};

/** What the caller may put under a goal besides exercises and programmes (part C). */
export const DevelopmentGoalChoicesSchema = z
  .object({
    /** Works of the person's groups, the newest first. */
    works: z.array(DevelopmentWorkSchema),
    /** The club's badges by name, on the first page. */
    badges: z.array(DevelopmentBadgeSchema),
    /** Of the works. */
    nextCursor: z.string().nullable(),
  })
  .openapi("DevelopmentGoalChoices");
export type DevelopmentGoalChoices = z.infer<typeof DevelopmentGoalChoicesSchema>;

export const WriteDevelopmentGoalSchema = z
  .object(GoalContentShape)
  .strict()
  .openapi("WriteDevelopmentGoalRequest");
export type WriteDevelopmentGoalInput = z.input<typeof WriteDevelopmentGoalSchema>;

export const PutDevelopmentGoalStatusSchema = z
  .object({ status: z.enum(["active", "reached", "closed"]) })
  .strict()
  .openapi("PutDevelopmentGoalStatusRequest");
export type PutDevelopmentGoalStatusInput = z.input<typeof PutDevelopmentGoalStatusSchema>;

export const DevelopmentIdSchema = z.object({ id: z.uuid() }).openapi("DevelopmentPlanItemCreated");
export type DevelopmentId = z.infer<typeof DevelopmentIdSchema>;

export const DevelopmentFollowupSchema = z
  .object({
    id: z.uuid(),
    /** The day it is about. */
    day,
    goalId: z.uuid().nullable(),
    text: z.string(),
    /** `person`, `guardian` or `leader`, when it was written. */
    writtenAs: z.string(),
    /** Null when the reader may not see the name. */
    author: PersonSummarySchema.nullable(),
    mine: z.boolean(),
    /** The caller wrote it, less than a day ago. */
    canChange: z.boolean(),
    createdAt: at,
  })
  .openapi("DevelopmentFollowup");
export type DevelopmentFollowup = z.infer<typeof DevelopmentFollowupSchema>;

export const DevelopmentFollowupQuerySchema = PageQuerySchema;
export type DevelopmentFollowupQuery = z.output<typeof DevelopmentFollowupQuerySchema>;
export const DevelopmentFollowupPageSchema = z
  .object({ items: z.array(DevelopmentFollowupSchema), nextCursor: z.string().nullable() })
  .openapi("DevelopmentFollowupPage");
export type DevelopmentFollowupPage = z.infer<typeof DevelopmentFollowupPageSchema>;

export const WriteDevelopmentFollowupSchema = z
  .object({
    /** Made by the client: the same again is the one that is there. */
    clientId: z.uuid().optional(),
    text: line(DEVELOPMENT_PLAN_LIMITS.followup),
    /** The day it is about; left out: today. Never a day to come. */
    day: day.optional(),
    goalId: z.uuid().nullable().default(null),
  })
  .strict()
  .openapi("WriteDevelopmentFollowupRequest");
export type WriteDevelopmentFollowupInput = z.input<typeof WriteDevelopmentFollowupSchema>;

export const ChangeDevelopmentFollowupSchema = z
  .object({ text: line(DEVELOPMENT_PLAN_LIMITS.followup) })
  .strict()
  .openapi("ChangeDevelopmentFollowupRequest");
export type ChangeDevelopmentFollowupInput = z.input<typeof ChangeDevelopmentFollowupSchema>;

/** A leader's draft of a follow-up: for the writer alone, and gone when it is given. */
export const DevelopmentDraftSchema = z
  .object({
    draft: z
      .object({ text: z.string(), goalId: z.uuid().nullable(), savedAt: at, expiresAt: at })
      .nullable(),
  })
  .openapi("DevelopmentFollowupDraft");
export type DevelopmentDraft = z.infer<typeof DevelopmentDraftSchema>;
export const PutDevelopmentDraftSchema = z
  .object({
    text: line(DEVELOPMENT_PLAN_LIMITS.followup),
    goalId: z.uuid().nullable().default(null),
  })
  .strict()
  .openapi("PutDevelopmentFollowupDraftRequest");
export type PutDevelopmentDraftInput = z.input<typeof PutDevelopmentDraftSchema>;

// --- Follow-ups on time (part C) --------------------------------------------------------------

export const PutNextDevelopmentFollowupSchema = z
  .object({
    /** From tomorrow, at the club, to a year ahead. Null: no day. */
    day: day.nullable(),
  })
  .strict()
  .openapi("PutNextDevelopmentFollowupRequest");
export type PutNextDevelopmentFollowupInput = z.input<typeof PutNextDevelopmentFollowupSchema>;

/** Headings and questions that the club writes, to begin a follow-up with. */
export const DevelopmentTemplateSchema = z
  .object({ id: z.uuid(), name: z.string(), questions: z.array(z.string()) })
  .openapi("DevelopmentFollowupTemplate");
export type DevelopmentTemplate = z.infer<typeof DevelopmentTemplateSchema>;
/** All of them: at most DEVELOPMENT_PLAN_LIMITS.templates. */
export const DevelopmentTemplatesSchema = z
  .object({ items: z.array(DevelopmentTemplateSchema) })
  .openapi("DevelopmentFollowupTemplates");
export type DevelopmentTemplates = z.infer<typeof DevelopmentTemplatesSchema>;
export const WriteDevelopmentTemplateSchema = z
  .object({
    name: line(DEVELOPMENT_PLAN_LIMITS.templateName),
    questions: z
      .array(line(DEVELOPMENT_PLAN_LIMITS.templateQuestion))
      .min(1)
      .max(DEVELOPMENT_PLAN_LIMITS.templateQuestions),
  })
  .strict()
  .openapi("WriteDevelopmentFollowupTemplateRequest");
export type WriteDevelopmentTemplateInput = z.input<typeof WriteDevelopmentTemplateSchema>;
export const DevelopmentTemplateParamsSchema = z.object({
  clubId: z.uuid(),
  templateId: z.uuid(),
});

/**
 * The text with the template after it: a copy, which is the writer's own from
 * then on. What the club changes in the template later changes nothing here.
 */
export function withDevelopmentTemplate(
  text: string,
  { questions }: Pick<DevelopmentTemplate, "questions">,
): string {
  const copied = questions.map((question) => `${question}\n`).join("\n");
  return text.trim() === "" ? copied : `${text.trimEnd()}\n\n${copied}`;
}

// --- The conversation (part B) ------------------------------------------------------------------

export const DevelopmentMessageParamsSchema = z.object({ planId: z.uuid(), messageId: z.uuid() });

export const DevelopmentMessageSchema = z
  .object({
    id: z.uuid(),
    /** Empty when it is hidden. */
    text: z.string(),
    /** `person`, `guardian` or `leader`, when it was written. */
    writtenAs: z.string(),
    /** Null when the reader may not see the name. */
    author: PersonSummarySchema.nullable(),
    /** The goal it points at; null also when that goal is gone. */
    goalId: z.uuid().nullable(),
    mine: z.boolean(),
    /** `sender`: taken back by who wrote it; `moderator`: by a safeguarding officer. */
    hidden: z.string().nullable(),
    /** What it said before it was changed, oldest first. */
    earlier: z.array(z.object({ text: z.string(), writtenAt: at })),
    createdAt: at,
    editedAt: at.nullable(),
  })
  .openapi("DevelopmentMessage");
export type DevelopmentMessage = z.infer<typeof DevelopmentMessageSchema>;

export const DevelopmentConversationQuerySchema = PageQuerySchema;
export type DevelopmentConversationQuery = z.output<typeof DevelopmentConversationQuerySchema>;
export const DevelopmentConversationSchema = z
  .object({
    /** Newest first. A leader gets them from the day they began to lead the team. */
    items: z.array(DevelopmentMessageSchema),
    nextCursor: z.string().nullable(),
    /** Written by others since the caller last read; at most 99. */
    unread: z.number().int(),
    canWrite: z.boolean(),
    /**
     * Why nobody can write: `closed`, `waiting`, `no_guardian`, `no_team`, or
     * `chat`: the club does not have the chat. Null: it is open.
     */
    closed: z.string().nullable(),
    /** A leader reads from this day; null: all of it. */
    readsFrom: at.nullable(),
  })
  .openapi("DevelopmentConversation");
export type DevelopmentConversation = z.infer<typeof DevelopmentConversationSchema>;

export const WriteDevelopmentMessageSchema = z
  .object({
    /** A UUIDv7 made by the client: the same again is the one that is there. */
    clientId: z.uuid().optional(),
    text: line(DEVELOPMENT_PLAN_LIMITS.message),
    goalId: z.uuid().nullable().default(null),
  })
  .strict()
  .openapi("WriteDevelopmentMessageRequest");
export type WriteDevelopmentMessageInput = z.input<typeof WriteDevelopmentMessageSchema>;

export const ChangeDevelopmentMessageSchema = z
  .object({ text: line(DEVELOPMENT_PLAN_LIMITS.message) })
  .strict()
  .openapi("ChangeDevelopmentMessageRequest");
export type ChangeDevelopmentMessageInput = z.input<typeof ChangeDevelopmentMessageSchema>;

export const ReadDevelopmentConversationSchema = z
  .object({ messageId: z.uuid() })
  .strict()
  .openapi("ReadDevelopmentConversationRequest");

export const ReportDevelopmentMessageSchema = z
  .object({
    reason: z.enum(CHAT_REPORT_REASONS),
    note: z.string().trim().max(CHAT_REPORT_NOTE_MAX_LENGTH).nullish(),
  })
  .strict()
  .openapi("ReportDevelopmentMessageRequest");
export type ReportDevelopmentMessageInput = z.input<typeof ReportDevelopmentMessageSchema>;

// --- A team's leader ---------------------------------------------------------------------------

export const TeamDevelopmentPlansSchema = z
  .object({
    /** Those the team has a plan with. Nothing is said about others. */
    items: z.array(
      z.object({
        id: z.uuid(),
        person: PersonSummarySchema,
        /** When something in it was last written. */
        changedAt: at,
      }),
    ),
    nextCursor: z.string().nullable(),
  })
  .openapi("TeamDevelopmentPlans");
export type TeamDevelopmentPlans = z.infer<typeof TeamDevelopmentPlansSchema>;

/** The caller's own offers the last 30 days: no answer looks like a no. */
export const SentDevelopmentOffersSchema = z
  .object({
    items: z.array(
      z.object({ id: z.uuid(), person: PersonSummarySchema, createdAt: at, expiresAt: at }),
    ),
    nextCursor: z.string().nullable(),
  })
  .openapi("SentDevelopmentPlanOffers");
export type SentDevelopmentOffers = z.infer<typeof SentDevelopmentOffersSchema>;

export const OfferDevelopmentPlanSchema = z
  .object({ personId: z.uuid() })
  .strict()
  .openapi("OfferDevelopmentPlanRequest");
export type OfferDevelopmentPlanInput = z.input<typeof OfferDevelopmentPlanSchema>;
