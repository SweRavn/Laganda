// SPDX-License-Identifier: AGPL-3.0-only
// Sharing one's workouts with the leaders of a team (P3.25 part D, ADR 0082;
// docs/dpia-my-training.md, section 13): the choice, what a leader gets, the
// comments, the tips and the club's switch. A leader's answer never says that
// something is held back, nor who has not shared.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { WithoutAssessmentSchema } from "../privacy/assessments.ts";
import { z } from "../zod.ts";
import type { GroupKind } from "./core.ts";
import { ExerciseSetSchema, WorkoutSplitSchema } from "./my-training.ts";
import { PageQuerySchema } from "./responses.ts";
import { CHAT_REPORT_REASONS } from "./safeguarding.ts";
import { TrainingVersionSchema } from "./training.ts";
import { TRAINING_FORM_KEYS } from "./training-forms.ts";

/** The text one agrees to when sharing with a team (`consentTexts.training_share`). */
export const TRAINING_SHARE_TEXT_VERSION = 1;

/**
 * What a leader may get of a workout: a closed list. The note, the workout's
 * name, the club session it belongs to and one's own programmes are never in
 * it. A new kind needs an assessment, a line here and one in
 * app.workout_as_shared().
 */
export const SHARE_KINDS = [
  /** Form, day, distance and time (and so pace): always. */
  "basic",
  /** Climb, and splits when there are any. */
  "splits",
  "sets",
  /** The names of exercises the person wrote; without it they are "Egen övning". */
  "exercise_names",
  "pulse",
  "feeling",
] as const;
export type ShareKind = (typeof SHARE_KINDS)[number];
/** What is on from the start when a team is chosen. */
export const DEFAULT_SHARE_KINDS: readonly ShareKind[] = ["basic", "sets"];
/** Health data in plain sight: a switch each, and asked once more (`confirmHealth`). */
export const HEALTH_SHARE_KINDS: readonly ShareKind[] = ["pulse", "feeling"];

export const SHARE_SCOPES = ["none", "chosen", "all"] as const;
export type ShareScope = (typeof SHARE_SCOPES)[number];

/** The kinds of groups workouts can be shared with: not a section, a board or a committee. */
export const SHARING_GROUP_KINDS: readonly GroupKind[] = [
  "team",
  "training_group",
  "age_group",
  "other",
];

export interface ShareFacts {
  /** The team's share, or null. */
  share: {
    scope: "chosen" | "all";
    kinds: readonly ShareKind[];
    /** With "all": the workouts from then on; null for the older ones too. */
    since: Date | null;
    byGuardian: boolean;
  } | null;
  /** The choice made for this workout, if any. */
  choice: {
    shared: boolean;
    kinds: readonly ShareKind[] | null;
    byGuardian: boolean;
  } | null;
  /** Under 13: a guardian decides. */
  guardianDecides: boolean;
  startedAt: Date;
  /** It is the result of a session with another club than the team's. */
  otherClub: boolean;
}

/**
 * The kinds a team gets of a workout, or null when it does not get it: the
 * same rule as app.workout_share_kinds() (a test compares them). A guardian's
 * choices count until the child decides; but what was left out stays left out.
 * Another club's session is never shared, whatever was chosen.
 */
export function sharedKinds(facts: ShareFacts): readonly ShareKind[] | null {
  const { share, choice, guardianDecides } = facts;
  if (facts.otherClub) return null;
  if (!share || share.byGuardian !== guardianDecides) return null;
  if (choice && !choice.shared) return null;
  if (choice && choice.byGuardian === guardianDecides) return choice.kinds ?? share.kinds;
  const covered = share.since === null || facts.startedAt >= share.since;
  return share.scope === "all" && covered ? share.kinds : null;
}

const at = z.iso.datetime({ offset: true });
const day = z.iso.date();

const KindsSchema = z
  .array(z.enum(SHARE_KINDS))
  .max(SHARE_KINDS.length)
  .transform((kinds) => SHARE_KINDS.filter((k) => k === "basic" || kinds.includes(k)));

// --- The person's choices ----------------------------------------------------------------

export const TrainingShareSchema = z
  .object({
    groupId: z.uuid(),
    groupName: z.string(),
    clubId: z.uuid(),
    clubName: z.string(),
    /** The club has the function on: only then is anything shown, whatever is chosen. */
    open: z.boolean(),
    /** One of SHARE_SCOPES. */
    scope: z.string(),
    /** Of SHARE_KINDS; empty with "none". */
    kinds: z.array(z.string()),
    /** With "all": from when; null when the older ones are shared too. */
    since: at.nullable(),
    chosenAt: at.nullable(),
    /** A guardian chose, and the child has turned 13 since: choose anew. */
    endedAtThirteen: z.boolean(),
    /** Who leads the team now. */
    leaders: z.array(PersonSummarySchema),
    /** Leaders whose names the reader may not see. */
    leadersHidden: z.number().int(),
  })
  .openapi("TrainingShare");
export type TrainingShare = z.infer<typeof TrainingShareSchema>;

export const TrainingSharesSchema = z
  .object({
    personId: z.uuid(),
    /** The person from 13, a guardian below; a guardian of an older child only reads. */
    canChoose: z.boolean(),
    items: z.array(TrainingShareSchema),
  })
  .openapi("TrainingShares");
export type TrainingShares = z.infer<typeof TrainingSharesSchema>;

export const ShareGroupParamsSchema = z.object({ groupId: z.uuid() });

export const PutTrainingShareSchema = z
  .object({
    personId: z.uuid().optional(),
    scope: z.enum(SHARE_SCOPES),
    /** Left out: DEFAULT_SHARE_KINDS. `basic` is always there. */
    kinds: KindsSchema.optional(),
    /** With "all": the workouts from before today too. */
    includeOlder: z.boolean().default(false),
    /** The version of the text that was shown; not needed for "none". */
    textVersion: z.number().int().positive().optional(),
    /** The extra question about pulse and how it felt has been answered with yes. */
    confirmHealth: z.boolean().default(false),
  })
  .strict()
  .openapi("PutTrainingShareRequest");
export type PutTrainingShareInput = z.input<typeof PutTrainingShareSchema>;

export const SHARE_CHOICES = ["team", "shared", "left_out"] as const;
export type ShareChoice = (typeof SHARE_CHOICES)[number];

export const WorkoutSharingSchema = z
  .object({
    workoutId: z.uuid(),
    canChoose: z.boolean(),
    /** The teams the person shares with. */
    items: z.array(
      z.object({
        groupId: z.uuid(),
        groupName: z.string(),
        clubId: z.uuid(),
        clubName: z.string(),
        open: z.boolean(),
        /** The team's: `chosen` or `all`. */
        scope: z.string(),
        teamKinds: z.array(z.string()),
        /** For this workout: as the `team`, `shared` or `left_out`. */
        choice: z.string(),
        /** What the leaders get of it now; null: they do not get it. */
        kinds: z.array(z.string()).nullable(),
        /** A session with another club than the team's: never shared, and cannot be chosen. */
        otherClub: z.boolean(),
      }),
    ),
  })
  .openapi("WorkoutSharing");
export type WorkoutSharing = z.infer<typeof WorkoutSharingSchema>;

export const WorkoutGroupParamsSchema = z.object({ workoutId: z.uuid(), groupId: z.uuid() });

export const PutWorkoutSharingSchema = z
  .object({
    choice: z.enum(SHARE_CHOICES),
    /** With "shared": other kinds than the team's. */
    kinds: KindsSchema.optional(),
    confirmHealth: z.boolean().default(false),
  })
  .strict()
  .openapi("PutWorkoutSharingRequest");
export type PutWorkoutSharingInput = z.input<typeof PutWorkoutSharingSchema>;

/** `?kinds=basic,sets`: "Så här ser tränaren det" for these. */
export const SharePreviewQuerySchema = z.object({
  kinds: z
    .string()
    .max(100)
    .default(DEFAULT_SHARE_KINDS.join(","))
    .transform((value) => value.split(",").filter((k) => k !== ""))
    .pipe(KindsSchema),
});
export type SharePreviewQuery = z.output<typeof SharePreviewQuerySchema>;

// --- What a leader gets --------------------------------------------------------------------

export const SharedExerciseSchema = z
  .object({
    /** Null: a name the person wrote ("Egen övning"). */
    name: z.string().nullable(),
    sets: z.array(ExerciseSetSchema),
  })
  .openapi("SharedExercise");

export const SharedWorkoutSchema = z
  .object({
    id: z.uuid(),
    person: PersonSummarySchema,
    /** A key of TRAINING_FORMS; an unknown one is from a newer server. */
    form: z.string(),
    /** The day it was done, where it was done. Never the time of day. */
    day,
    durationS: z.number().int().nullable(),
    distanceM: z.number().int().nullable(),
    climbM: z.number().int().nullable(),
    measures: z.record(z.string(), z.unknown()),
    pulse: z.number().int().nullable(),
    feeling: z.string().nullable(),
  })
  .openapi("SharedWorkout");
export type SharedWorkout = z.infer<typeof SharedWorkoutSchema>;

export const WORKOUT_COMMENT_MAX = 2000;
/** In one team about one workout. */
export const WORKOUT_COMMENTS_MAX = 200;
export const WORKOUT_COMMENT_AUTHORS = ["leader", "person", "guardian"] as const;
export type WorkoutCommentAuthor = (typeof WORKOUT_COMMENT_AUTHORS)[number];

export const WorkoutCommentSchema = z
  .object({
    id: z.uuid(),
    /** Null when the reader may not see the name, or the account is deleted. */
    author: PersonSummarySchema.nullable(),
    /** `leader`, `person` or `guardian`, when it was written. */
    writtenAs: z.string(),
    mine: z.boolean(),
    text: z.string(),
    createdAt: at,
  })
  .openapi("WorkoutComment");
export type WorkoutComment = z.infer<typeof WorkoutCommentSchema>;

export const SharedWorkoutDetailSchema = SharedWorkoutSchema.extend({
  exercises: z.array(SharedExerciseSchema),
  /** In order; empty when there are none. */
  splits: z.array(WorkoutSplitSchema),
}).openapi("SharedWorkoutDetail");
export type SharedWorkoutDetail = z.infer<typeof SharedWorkoutDetailSchema>;

export const SharedWorkoutViewSchema = SharedWorkoutDetailSchema.extend({
  comments: z.array(WorkoutCommentSchema),
}).openapi("SharedWorkoutView");
export type SharedWorkoutView = z.infer<typeof SharedWorkoutViewSchema>;

export const SharedWorkoutQuerySchema = PageQuerySchema.extend({ personId: z.uuid().optional() });
export type SharedWorkoutQuery = z.infer<typeof SharedWorkoutQuerySchema>;

export const SharedWorkoutPageSchema = z
  .object({
    /** The club has the function on. */
    open: z.boolean(),
    /** Newest first. That somebody is not here says nothing, and the page does not either. */
    items: z.array(SharedWorkoutSchema),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("SharedWorkoutPage");
export type SharedWorkoutPage = z.infer<typeof SharedWorkoutPageSchema>;

export const SharedWorkoutParamsSchema = z.object({ groupId: z.uuid(), workoutId: z.uuid() });
export const SharedWorkoutCommentParamsSchema = SharedWorkoutParamsSchema.extend({
  commentId: z.uuid(),
});

// --- Comments ----------------------------------------------------------------------------------

const commentText = z.string().trim().min(1).max(WORKOUT_COMMENT_MAX);

export const WriteWorkoutCommentSchema = z
  .object({ text: commentText })
  .strict()
  .openapi("WriteWorkoutCommentRequest");
export type WriteWorkoutCommentInput = z.infer<typeof WriteWorkoutCommentSchema>;

/** The person answers a team: its leaders read it. */
export const AnswerWorkoutCommentSchema = z
  .object({ groupId: z.uuid(), text: commentText })
  .strict()
  .openapi("AnswerWorkoutCommentRequest");
export type AnswerWorkoutCommentInput = z.infer<typeof AnswerWorkoutCommentSchema>;

export const WorkoutCommentCreatedSchema = z
  .object({ id: z.uuid() })
  .openapi("WorkoutCommentCreated");

export const WorkoutCommentsSchema = z
  .object({
    /** May write and take away: the person, and a guardian while the child is under 13. */
    canWrite: z.boolean(),
    /** By team, oldest first in each. A guardian of a child from 13 gets those by adults. */
    teams: z.array(
      z.object({
        groupId: z.uuid(),
        groupName: z.string(),
        /** The team gets the workout now: only then can it be answered. */
        shown: z.boolean(),
        comments: z.array(WorkoutCommentSchema),
      }),
    ),
  })
  .openapi("WorkoutComments");
export type WorkoutComments = z.infer<typeof WorkoutCommentsSchema>;

export const WorkoutCommentParamsSchema = z.object({ workoutId: z.uuid(), commentId: z.uuid() });

const REPORT_NOTE_MAX = 1000;
export const ReportWorkoutCommentSchema = z
  .object({
    reason: z.enum(CHAT_REPORT_REASONS),
    note: z.string().trim().max(REPORT_NOTE_MAX).nullish(),
  })
  .strict()
  .openapi("ReportWorkoutCommentRequest");
export type ReportWorkoutCommentInput = z.infer<typeof ReportWorkoutCommentSchema>;

export const WORKOUT_COMMENT_REPORT_OUTCOMES = [
  "no_action",
  "comment_removed",
  "referred",
] as const;
export type WorkoutCommentReportOutcome = (typeof WORKOUT_COMMENT_REPORT_OUTCOMES)[number];
/** Kept this long after it was closed. */
export const WORKOUT_COMMENT_REPORT_MONTHS = 12;

export const WorkoutCommentReportSchema = z
  .object({
    id: z.uuid(),
    groupId: z.uuid(),
    reporter: PersonSummarySchema.nullable(),
    reported: PersonSummarySchema.nullable(),
    /** One of CHAT_REPORT_REASONS. */
    reason: z.string(),
    note: z.string().nullable(),
    /** What was written, as it was when it was reported. */
    text: z.string(),
    writtenAt: at,
    /** The comment is still there. */
    commentRemains: z.boolean(),
    status: z.string(),
    outcome: z.string().nullable(),
    outcomeNote: z.string().nullable(),
    createdAt: at,
    closedAt: at.nullable(),
  })
  .openapi("WorkoutCommentReport");
export type WorkoutCommentReport = z.infer<typeof WorkoutCommentReportSchema>;

export const WorkoutCommentReportsQuerySchema = PageQuerySchema.extend({
  status: z.enum(["open", "closed"]).optional(),
});
export type WorkoutCommentReportsQuery = z.infer<typeof WorkoutCommentReportsQuerySchema>;
export const WorkoutCommentReportPageSchema = z
  .object({ items: z.array(WorkoutCommentReportSchema), nextCursor: z.uuid().nullable() })
  .openapi("WorkoutCommentReportPage");
export type WorkoutCommentReportPage = z.infer<typeof WorkoutCommentReportPageSchema>;
export const WorkoutCommentReportParamsSchema = z.object({
  clubId: z.uuid(),
  reportId: z.uuid(),
});
export const CloseWorkoutCommentReportSchema = z
  .object({
    /** `comment_removed` takes the comment away. */
    outcome: z.enum(WORKOUT_COMMENT_REPORT_OUTCOMES),
    note: z.string().trim().max(REPORT_NOTE_MAX).nullish(),
  })
  .strict()
  .openapi("CloseWorkoutCommentReportRequest");
export type CloseWorkoutCommentReportInput = z.infer<typeof CloseWorkoutCommentReportSchema>;

// --- Tips --------------------------------------------------------------------------------------

/** The leader sees how many did it from this many people. */
export const TIP_DONE_MIN = 5;
/** Without a last day a tip is shown for this many days. */
export const TIP_DEFAULT_DAYS = 28;
export const TIP_MAX_DAYS = 366;
/** Kept this long after its last day. */
export const TIP_KEPT_MONTHS = 12;
export const TIP_PEOPLE_MAX = 200;

export const SendTrainingTipSchema = z
  .object({
    form: z.enum(TRAINING_FORM_KEYS),
    /** Not needed with a version of the library: then it is that one's title. */
    title: z.string().trim().min(1).max(120).optional(),
    text: z.string().trim().max(4000).nullish(),
    durationS: z.number().int().min(1).max(604_800).nullish(),
    distanceM: z.number().int().min(1).max(2_000_000).nullish(),
    /** From the training library: the club's own, or a shared one. */
    trainingVersionId: z.uuid().nullish(),
    /** Some of the team; left out: all of it. */
    personIds: z.array(z.uuid()).min(1).max(TIP_PEOPLE_MAX).optional(),
    fromDay: day.optional(),
    untilDay: day.optional(),
  })
  .strict()
  .refine((t) => t.title !== undefined || t.trainingVersionId, {
    message: "a title, or something from the library",
    path: ["title"],
  })
  .openapi("SendTrainingTipRequest");
export type SendTrainingTipInput = z.infer<typeof SendTrainingTipSchema>;

const TipFields = z.object({
  id: z.uuid(),
  form: z.string(),
  title: z.string(),
  text: z.string().nullable(),
  durationS: z.number().int().nullable(),
  distanceM: z.number().int().nullable(),
  trainingVersionId: z.uuid().nullable(),
  /** From when it is meant; it is shown at once. */
  fromDay: day,
  /** The last day it is shown. Not a deadline. */
  untilDay: day,
  /** Who wrote it; null when the reader may not see the name. */
  author: PersonSummarySchema.nullable(),
});

export const TrainingTipSchema = TipFields.extend({
  everyone: z.boolean(),
  /** To whom, when not to everyone (those whose names the reader sees). */
  people: z.array(PersonSummarySchema),
  /** How many have done it; null while they are fewer than TIP_DONE_MIN. Never who. */
  done: z.number().int().nullable(),
  createdAt: at,
}).openapi("TrainingTip");
export type TrainingTip = z.infer<typeof TrainingTipSchema>;

export const TrainingTipPageSchema = z
  .object({
    open: z.boolean(),
    items: z.array(TrainingTipSchema),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("TrainingTipPage");
export type TrainingTipPage = z.infer<typeof TrainingTipPageSchema>;
export const TrainingTipCreatedSchema = z.object({ id: z.uuid() }).openapi("TrainingTipCreated");
export const GroupTipParamsSchema = z.object({ groupId: z.uuid(), tipId: z.uuid() });

export const MyTrainingTipSchema = TipFields.extend({
  groupId: z.uuid(),
  groupName: z.string(),
  clubId: z.uuid(),
  /** The person has a workout done from it. */
  done: z.boolean(),
}).openapi("MyTrainingTip");
export type MyTrainingTip = z.infer<typeof MyTrainingTipSchema>;
export const MyTrainingTipsSchema = z
  .object({ personId: z.uuid(), items: z.array(MyTrainingTipSchema) })
  .openapi("MyTrainingTips");
export type MyTrainingTips = z.infer<typeof MyTrainingTipsSchema>;
export const MyTrainingTipDetailSchema = MyTrainingTipSchema.extend({
  /** What was taken from the library, whole; null for a tip written by hand, or when it is gone. */
  version: TrainingVersionSchema.nullable(),
}).openapi("MyTrainingTipDetail");
export type MyTrainingTipDetail = z.infer<typeof MyTrainingTipDetailSchema>;
export const TipParamsSchema = z.object({ tipId: z.uuid() });

// --- The club's switch -------------------------------------------------------------------------

export const ClubTrainingSettingsSchema = z
  .object({
    /** Members may share their workouts with their teams' leaders. Off from the start. */
    sharingOn: z.boolean(),
    /** Leaders with a role that says so may write a programme for one person (P3.38 part B). Off from the start. */
    personProgrammesOn: z.boolean(),
  })
  .openapi("ClubTrainingSettings");
export type ClubTrainingSettings = z.infer<typeof ClubTrainingSettingsSchema>;
export const UpdateClubTrainingSettingsSchema = z
  .object({
    /** One of the two at a time; what is left out stays as it is. */
    sharingOn: z.boolean().optional(),
    personProgrammesOn: z.boolean().optional(),
    withoutAssessment: WithoutAssessmentSchema.optional(),
  })
  .strict()
  .refine((s) => (s.sharingOn === undefined) !== (s.personProgrammesOn === undefined), {
    message: "one switch at a time",
  })
  .openapi("UpdateClubTrainingSettingsRequest");
export type UpdateClubTrainingSettingsInput = z.infer<typeof UpdateClubTrainingSettingsSchema>;
