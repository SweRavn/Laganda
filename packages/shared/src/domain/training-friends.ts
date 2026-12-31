// SPDX-License-Identifier: AGPL-3.0-only
// Friends in "Min träning" (P3.25 part E, ADR 0082; docs/dpia-my-training.md,
// section 14): who may be friends, what a friend gets, "Heja!", the comments
// and their reports. No answer to a friend says that something is held back,
// and no answer says why somebody cannot be asked.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";
import { ExerciseSetSchema, TimeZoneSchema } from "./my-training.ts";
import { PageQuerySchema } from "./responses.ts";
import { CHAT_REPORT_REASONS } from "./safeguarding.ts";
import { WORKOUT_COMMENT_MAX, WORKOUT_COMMENT_REPORT_OUTCOMES } from "./workout-sharing.ts";

/** The text one agrees to before the first friend (`consentTexts.training_friends`). */
export const TRAINING_FRIENDS_TEXT_VERSION = 1;

/** From this age one may have friends here, and decides about them oneself. */
export const FRIENDS_MIN_AGE = 13;
export const FRIENDS_ADULT_AGE = 18;
/** A code works once and this long. */
export const FRIEND_CODE_HOURS = 24;
/** An unanswered question is deleted after this long. */
export const FRIEND_QUESTION_DAYS = 14;
/** After a no, or an ended friendship. */
export const FRIEND_REFUSAL_DAYS = 90;
/** Without a team in common, somebody under 18 has this long to get one again. */
export const FRIEND_REST_DAYS = 30;
export const FRIEND_QUESTIONS_A_DAY = 10;
export const FRIENDS_MAX = 200;
/** By the two together, about one workout. */
export const FRIEND_COMMENTS_MAX = 200;
export const FRIEND_COMMENT_REPORT_MONTHS = 12;

export type FriendshipKind = "adult" | "young";

export interface FriendshipFacts {
  /** Null: no birth date. */
  ages: readonly [number | null, number | null];
  /** Either has protected identity, with the authorities or in a club. */
  protectedIdentity: boolean;
  /** Made by a code, which somebody with protected identity may show or use. */
  byCode: boolean;
  /** Both take part, now, in a team, training group or the like. */
  teamInCommon: boolean;
  /** Both have agreed to the text about friends. */
  bothAgreed: boolean;
}

const ageKind = ([a, b]: FriendshipFacts["ages"]): FriendshipKind | null => {
  if (a === null || b === null) return null;
  if (a >= FRIENDS_ADULT_AGE && b >= FRIENDS_ADULT_AGE) return "adult";
  const young = (age: number) => age >= FRIENDS_MIN_AGE && age < FRIENDS_ADULT_AGE;
  return young(a) && young(b) ? "young" : null;
};

/**
 * What two people may be to each other now, or null: the same rule as
 * app.friendship_kind() (a test compares them over every combination). A
 * friendship counts only while the kind is the one it was made as, so one
 * between two under 18 ends when either has that birthday.
 */
export function friendshipKind(facts: FriendshipFacts): FriendshipKind | null {
  if (!facts.bothAgreed) return null;
  if (facts.protectedIdentity && !facts.byCode) return null;
  const kind = ageKind(facts.ages);
  return kind === "young" && !facts.teamInCommon ? null : kind;
}

export const FRIEND_SHARE_SCOPES = ["none", "chosen", "all"] as const;
export type FriendShareScope = (typeof FRIEND_SHARE_SCOPES)[number];
export const FRIEND_CHOICES = ["shared", "left_out"] as const;
export type FriendChoice = (typeof FRIEND_CHOICES)[number];

export interface FriendShareFacts {
  scope: FriendShareScope;
  /** With "all": the workouts from then on. */
  since: Date | null;
  /** The choice made for this workout, if any. */
  choice: FriendChoice | null;
  startedAt: Date;
  /** It is the result of a session with a club: never shown to friends. */
  clubSession: boolean;
}

/** Whether friends get a workout: the same rule as app.shown_to_friends(). */
export function shownToFriends(facts: FriendShareFacts): boolean {
  if (facts.clubSession || facts.scope === "none" || facts.choice === "left_out") return false;
  if (facts.choice === "shared") return true;
  return facts.scope === "all" && facts.since !== null && facts.startedAt >= facts.since;
}

const at = z.iso.datetime({ offset: true });

/** A friend, or somebody a question is open with: the name, and nothing more. */
export const TrainingFriendPersonSchema = z
  .object({ personId: z.uuid(), name: z.string() })
  .openapi("TrainingFriendPerson");
export type TrainingFriendPerson = z.infer<typeof TrainingFriendPersonSchema>;

// --- The friends, and the questions ----------------------------------------------------------

/** What one shares with all one's friends together. */
export const FriendSharingSchema = z
  .object({
    /** One of FRIEND_SHARE_SCOPES. Being friends shares nothing until this is chosen. */
    scope: z.string(),
    /** With "all": from when. */
    since: at.nullable(),
    textVersion: z.number().int(),
    agreedAt: at,
  })
  .openapi("FriendSharing");
export type FriendSharing = z.infer<typeof FriendSharingSchema>;

const Question = z.object({
  /** For `POST …/questions/{questionId}/answer`. */
  id: z.uuid(),
  person: TrainingFriendPersonSchema,
  askedAt: at,
});

export const TrainingFriendsSchema = z
  .object({
    personId: z.uuid(),
    /** The person's own. A guardian of somebody aged 13–17 reads and changes nothing. */
    canChange: z.boolean(),
    /** Guardians read what the two write to each other: said where one writes. */
    guardiansRead: z.boolean(),
    /**
     * Whether the person may have friends here: `yes`, `no_birth_date` or
     * `too_young`. An unknown value is from a newer server.
     */
    allowed: z.string(),
    /** Null: the text about friends has not been agreed to. */
    sharing: FriendSharingSchema.nullable(),
    friends: z.array(TrainingFriendPersonSchema.extend({ since: at })),
    /** Questions to answer. */
    received: z.array(Question),
    /** Asked and not answered with yes. That somebody has said no is not told. */
    sent: z.array(Question),
    /** A code that has not been used, until when it works. The code itself is shown once. */
    codeUntil: at.nullable(),
  })
  .openapi("TrainingFriends");
export type TrainingFriends = z.infer<typeof TrainingFriendsSchema>;

export const PutFriendSharingSchema = z
  .object({
    scope: z.enum(FRIEND_SHARE_SCOPES),
    /** The version of the text that was shown: needed the first time. */
    textVersion: z.number().int().positive().optional(),
    /** Where the person is: "all from today" begins when that day did. */
    timeZone: TimeZoneSchema.optional(),
  })
  .strict()
  .openapi("PutFriendSharingRequest");
export type PutFriendSharingInput = z.input<typeof PutFriendSharingSchema>;

export const AskTrainingFriendSchema = z
  .object({ personId: z.uuid() })
  .strict()
  .openapi("AskTrainingFriendRequest");
export type AskTrainingFriendInput = z.infer<typeof AskTrainingFriendSchema>;

export const AskedTrainingFriendSchema = z
  .object({
    /** `asked`; `friends` when the other had asked already. */
    status: z.string(),
  })
  .openapi("AskedTrainingFriend");
export type AskedTrainingFriend = z.infer<typeof AskedTrainingFriendSchema>;

export const FriendQuestionParamsSchema = z.object({ questionId: z.uuid() });
export const AnswerTrainingFriendSchema = z
  .object({ accept: z.boolean() })
  .strict()
  .openapi("AnswerTrainingFriendRequest");
export type AnswerTrainingFriendInput = z.infer<typeof AnswerTrainingFriendSchema>;

export const TrainingFriendCodeSchema = z
  .object({
    /** For a link or a picture to scan. Never kept, and shown once. */
    code: z.string(),
    expiresAt: at,
  })
  .openapi("TrainingFriendCode");
export type TrainingFriendCode = z.infer<typeof TrainingFriendCodeSchema>;

export const UseTrainingFriendCodeSchema = z
  .object({ code: z.string().trim().min(1).max(200) })
  .strict()
  .openapi("UseTrainingFriendCodeRequest");
export type UseTrainingFriendCodeInput = z.infer<typeof UseTrainingFriendCodeSchema>;

export const TrainingFriendParamsSchema = z.object({ personId: z.uuid() });

export const FRIEND_CANDIDATE_STATES = ["none", "friends", "asked", "asks"] as const;
export const TrainingFriendCandidatePageSchema = z
  .object({
    /** Those in the team who may be asked. Who is not here, and why, is not said. */
    items: z.array(
      z.object({
        person: PersonSummarySchema,
        /** One of FRIEND_CANDIDATE_STATES: `asked` by me, `asks` me. */
        state: z.string(),
      }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("TrainingFriendCandidatePage");
export type TrainingFriendCandidatePage = z.infer<typeof TrainingFriendCandidatePageSchema>;

// --- What a friend gets ------------------------------------------------------------------------

export const FriendExerciseSchema = z
  .object({
    /** Null: a name the person wrote ("Egen övning"). */
    name: z.string().nullable(),
    sets: z.array(ExerciseSetSchema),
  })
  .openapi("FriendExercise");

export const FriendWorkoutSchema = z
  .object({
    /** For the addresses under `/friend-workouts`; not the ID its owner has it by. */
    id: z.uuid(),
    person: TrainingFriendPersonSchema,
    /** A key of TRAINING_FORMS; an unknown one is from a newer server. */
    form: z.string(),
    /** The day it was done, where it was done. Never the time of day. */
    day: z.iso.date(),
    durationS: z.number().int().nullable(),
    distanceM: z.number().int().nullable(),
    climbM: z.number().int().nullable(),
    /** I have said "Heja!". How many others have is not said. */
    cheered: z.boolean(),
  })
  .openapi("FriendWorkout");
export type FriendWorkout = z.infer<typeof FriendWorkoutSchema>;

export const FriendCommentSchema = z
  .object({
    id: z.uuid(),
    author: TrainingFriendPersonSchema,
    /** Written by the person whose friends these are. */
    mine: z.boolean(),
    text: z.string(),
    createdAt: at,
  })
  .openapi("FriendComment");
export type FriendComment = z.infer<typeof FriendCommentSchema>;

export const FriendWorkoutViewSchema = FriendWorkoutSchema.extend({
  exercises: z.array(FriendExerciseSchema),
  /** Between the two: other friends' comments are not here. */
  comments: z.array(FriendCommentSchema),
  /** False for a guardian, who only reads. */
  canWrite: z.boolean(),
  /** Guardians of one of the two read what is written. */
  guardiansRead: z.boolean(),
}).openapi("FriendWorkoutView");
export type FriendWorkoutView = z.infer<typeof FriendWorkoutViewSchema>;

/** `personId`: a guardian reads what the child gets. */
export const FriendsQuerySchema = z.object({ personId: z.uuid().optional() });
export type FriendsQuery = z.infer<typeof FriendsQuerySchema>;
export const FriendFeedQuerySchema = PageQuerySchema.extend({
  personId: z.uuid().optional(),
  /** Only this friend's. */
  friendId: z.uuid().optional(),
});
export type FriendFeedQuery = z.infer<typeof FriendFeedQuerySchema>;
export const FriendWorkoutPageSchema = z
  .object({
    /** Newest first. That a friend is not here says nothing, and the page does not either. */
    items: z.array(FriendWorkoutSchema),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("FriendWorkoutPage");
export type FriendWorkoutPage = z.infer<typeof FriendWorkoutPageSchema>;

export const FriendWorkoutParamsSchema = z.object({ workoutId: z.uuid() });
export const FriendWorkoutCommentParamsSchema = FriendWorkoutParamsSchema.extend({
  commentId: z.uuid(),
});

const commentText = z.string().trim().min(1).max(WORKOUT_COMMENT_MAX);
export const WriteFriendCommentSchema = z
  .object({ text: commentText })
  .strict()
  .openapi("WriteFriendCommentRequest");
export type WriteFriendCommentInput = z.infer<typeof WriteFriendCommentSchema>;
export const FriendCommentCreatedSchema = z
  .object({ id: z.uuid() })
  .openapi("FriendCommentCreated");

// --- One's own workout, as the friends have it -------------------------------------------------

export const WorkoutFriendsSchema = z
  .object({
    workoutId: z.uuid(),
    /** The person's own; a guardian only reads. */
    canChange: z.boolean(),
    /** Friends get it now. */
    shown: z.boolean(),
    /** The result of a session with a club: never shown, and cannot be chosen. */
    clubSession: z.boolean(),
    /** For this workout: `default`, `shared` or `left_out`. */
    choice: z.string(),
    /** Who has said "Heja!": for the person, and a child's guardians. */
    cheers: z.array(TrainingFriendPersonSchema),
    /** By friend. Each reads only their own. */
    threads: z.array(
      z.object({
        friend: TrainingFriendPersonSchema,
        guardiansRead: z.boolean(),
        comments: z.array(FriendCommentSchema),
      }),
    ),
  })
  .openapi("WorkoutFriends");
export type WorkoutFriends = z.infer<typeof WorkoutFriendsSchema>;

export const PutWorkoutFriendsSchema = z
  .object({ choice: z.enum(["default", ...FRIEND_CHOICES]) })
  .strict()
  .openapi("PutWorkoutFriendsRequest");
export type PutWorkoutFriendsInput = z.infer<typeof PutWorkoutFriendsSchema>;

export const AnswerFriendCommentSchema = z
  .object({ friendId: z.uuid(), text: commentText })
  .strict()
  .openapi("AnswerFriendCommentRequest");
export type AnswerFriendCommentInput = z.infer<typeof AnswerFriendCommentSchema>;

/** What one has written to friends, to find and delete it at any time. */
export const MyFriendCommentPageSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.uuid(),
        /** Written about one's own workout, as an answer. */
        onOwnWorkout: z.boolean(),
        text: z.string(),
        createdAt: at,
      }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("MyFriendCommentPage");
export type MyFriendCommentPage = z.infer<typeof MyFriendCommentPageSchema>;
export const MyFriendCommentParamsSchema = z.object({ commentId: z.uuid() });

// --- Reports -----------------------------------------------------------------------------------

const REPORT_NOTE_MAX = 1000;
export const ReportFriendCommentSchema = z
  .object({
    reason: z.enum(CHAT_REPORT_REASONS),
    note: z.string().trim().max(REPORT_NOTE_MAX).nullish(),
  })
  .strict()
  .openapi("ReportFriendCommentRequest");
export type ReportFriendCommentInput = z.infer<typeof ReportFriendCommentSchema>;

const ReportFields = z.object({
  id: z.uuid(),
  /** One of CHAT_REPORT_REASONS. */
  reason: z.string(),
  note: z.string().nullable(),
  /** What was written, as it was when it was reported. */
  text: z.string(),
  writtenAt: at,
  /** The comment is still there, hidden until the report is closed. */
  commentRemains: z.boolean(),
  status: z.string(),
  outcome: z.string().nullable(),
  outcomeNote: z.string().nullable(),
  createdAt: at,
  closedAt: at.nullable(),
});

/** To the club's safeguarding officers: somebody under 18 wrote it to another. */
export const FriendCommentReportSchema = ReportFields.extend({
  /** The child who got it, or the guardian; null when the officer may not see the name. */
  reporter: PersonSummarySchema.nullable(),
  reported: PersonSummarySchema.nullable(),
}).openapi("FriendCommentReport");
export type FriendCommentReport = z.infer<typeof FriendCommentReportSchema>;
export const FriendCommentReportPageSchema = z
  .object({ items: z.array(FriendCommentReportSchema), nextCursor: z.uuid().nullable() })
  .openapi("FriendCommentReportPage");
export type FriendCommentReportPage = z.infer<typeof FriendCommentReportPageSchema>;

/** To those who moderate for whoever runs the server. Never the workout, nor who reported. */
export const OpsFriendCommentReportSchema = ReportFields.extend({
  author: TrainingFriendPersonSchema.nullable(),
}).openapi("OpsFriendCommentReport");
export type OpsFriendCommentReport = z.infer<typeof OpsFriendCommentReportSchema>;
export const OpsFriendCommentReportPageSchema = z
  .object({ items: z.array(OpsFriendCommentReportSchema), nextCursor: z.uuid().nullable() })
  .openapi("OpsFriendCommentReportPage");
export type OpsFriendCommentReportPage = z.infer<typeof OpsFriendCommentReportPageSchema>;

export const FriendCommentReportsQuerySchema = PageQuerySchema.extend({
  status: z.enum(["open", "closed"]).optional(),
});
export type FriendCommentReportsQuery = z.infer<typeof FriendCommentReportsQuerySchema>;
export const ClubFriendCommentReportParamsSchema = z.object({
  clubId: z.uuid(),
  reportId: z.uuid(),
});
export const OpsFriendCommentReportParamsSchema = z.object({ reportId: z.uuid() });
export const CloseFriendCommentReportSchema = z
  .object({
    /**
     * `no_action` shows the comment again, `comment_removed` deletes it, and
     * `referred` keeps it hidden.
     */
    outcome: z.enum(WORKOUT_COMMENT_REPORT_OUTCOMES),
    note: z.string().trim().max(REPORT_NOTE_MAX).nullish(),
  })
  .strict()
  .openapi("CloseFriendCommentReportRequest");
export type CloseFriendCommentReportInput = z.infer<typeof CloseFriendCommentReportSchema>;
