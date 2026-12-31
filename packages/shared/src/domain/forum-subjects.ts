// SPDX-License-Identifier: AGPL-3.0-only
// Forums on any subject (P3.42 part C1, ADR 0104, docs/dpia-forum.md): started
// by leaders, looked after by at least two of their own, and written in by
// their members. Somebody is a name and a club here too: members, requests and
// those who are asked to moderate are meant by the ID of the row, never by
// that of a person.
import { PersonSummarySchema } from "../auth/schemas.ts";
import { OperatorReasonSchema } from "../ops/note.ts";
import { shippedProfile } from "../profiles/profile.ts";
import { z } from "../zod.ts";
import {
  FORUM_GROUNDS,
  FORUM_REASON_MAX,
  FORUM_STOPS,
  ForumAuthorSchema,
  ForumDecisionSchema,
} from "./forum.ts";
import { ForumChatSchema } from "./forum-chat.ts";

/** `open`: every adult whose club has the forums reads. The other two: members only. */
export const FORUM_ENTRIES = ["open", "approval", "invitation"] as const;
export type ForumEntry = (typeof FORUM_ENTRIES)[number];
/** `waiting`: nobody else has said yes to moderate it. `unmoderated`: closed for new posts. */
export const FORUM_STATES = [
  "waiting",
  "open",
  "unmoderated",
  "closed",
  "closed_by_operator",
] as const;
export type ForumState = (typeof FORUM_STATES)[number];
/** Where a forum is in the list, in this order. */
export const FORUM_PLACES = ["own", "invited", "activity", "other"] as const;

export const FORUM_NAME_MIN = 3;
export const FORUM_NAME_MAX = 80;
export const FORUM_DESCRIPTION_MAX = 1000;
export const FORUM_DISTRICT_MAX = 80;
/** The limits are in the database too (migration 0227). */
export const FORUM_LIMITS = {
  /** Forums that a person moderates and that are not closed. */
  perPerson: 5,
  invitationsPerDay: 20,
  /** Days until a yes to moderate, and until an unanswered request or invitation is gone. */
  namingDays: 30,
  requestDays: 90,
  /** Days until an operator gets what has waited for the forum's own moderators. */
  operatorAfterDays: 3,
} as const;

const words = (max: number) => z.string().trim().min(1).max(max);
const at = z.iso.datetime();
const page = {
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
};
const club = z.object({ id: z.uuid(), name: z.string() });

// --- What is sent ---------------------------------------------------------------------------

const about = {
  name: z.string().trim().min(FORUM_NAME_MIN).max(FORUM_NAME_MAX),
  description: words(FORUM_DESCRIPTION_MAX),
  /** The key of an activity profile (ADR 0073); null: none. */
  activity: z
    .string()
    .max(60)
    .refine((key) => shippedProfile(key) !== undefined, { message: "unknown activity" })
    .nullable(),
  /** In words; null: none. */
  district: words(FORUM_DISTRICT_MAX).nullable(),
  entry: z.enum(FORUM_ENTRIES),
};
export const StartForumSchema = z
  .object({
    ...about,
    activity: about.activity.default(null),
    district: about.district.default(null),
    /** Somebody in the club to ask at once (GET /clubs/:clubId/forum-moderators). */
    moderatorPersonId: z.uuid().optional(),
  })
  .strict()
  .openapi("StartForum");
export type StartForumInput = z.input<typeof StartForumSchema>;
export const ChangeForumSchema = z
  .object({
    name: about.name.optional(),
    description: about.description.optional(),
    activity: about.activity.optional(),
    district: about.district.optional(),
    /** Never to `open` once somebody has written: they wrote for the members. */
    entry: about.entry.optional(),
  })
  .strict()
  .openapi("ChangeForum");
export type ChangeForumInput = z.input<typeof ChangeForumSchema>;

/** Somebody in one of my clubs, or a member of the forum. */
export const NameForumModeratorSchema = z
  .union([
    z.object({ clubId: z.uuid(), personId: z.uuid() }).strict(),
    z.object({ memberId: z.uuid() }).strict(),
  ])
  .openapi("NameForumModerator");
export type NameForumModeratorInput = z.infer<typeof NameForumModeratorSchema>;
export const AnswerForumNamingSchema = z
  .object({ accept: z.boolean() })
  .strict()
  .openapi("AnswerForumNaming");
/** The club one is there from. */
export const JoinForumSchema = z.object({ clubId: z.uuid() }).strict().openapi("JoinForum");
export const AnswerForumRequestSchema = z
  .object({ letIn: z.boolean() })
  .strict()
  .openapi("AnswerForumRequest");
export const TakeAwayForumMemberSchema = z
  .object({ ground: z.enum(FORUM_GROUNDS), reason: words(FORUM_REASON_MAX) })
  .strict()
  .openapi("TakeAwayForumMember");
export type TakeAwayForumMemberInput = z.infer<typeof TakeAwayForumMemberSchema>;
export const InviteClubToForumSchema = z
  .object({ clubId: z.uuid() })
  .strict()
  .openapi("InviteClubToForum");

export const ForumMemberParamsSchema = z.object({ forumId: z.uuid(), memberId: z.uuid() });
export const ForumRequestParamsSchema = z.object({ forumId: z.uuid(), forumRequestId: z.uuid() });
export const ForumNamingParamsSchema = z.object({ forumId: z.uuid(), namingId: z.uuid() });
export const ForumInvitationParamsSchema = z.object({ clubId: z.uuid(), invitationId: z.uuid() });
export const ForumOwnPostParamsSchema = z.object({ forumId: z.uuid(), postId: z.uuid() });
export const ForumOwnReportParamsSchema = z.object({ forumId: z.uuid(), reportId: z.uuid() });
export const ForumOwnDecisionParamsSchema = z.object({ forumId: z.uuid(), decisionId: z.uuid() });

export const ForumPageQuerySchema = z.object(page);
export type ForumPageQuery = z.output<typeof ForumPageQuerySchema>;
export const FindForumsQuerySchema = z.object({
  /** A part of the name. */
  q: z.string().trim().min(2).max(FORUM_NAME_MAX).optional(),
  /** Names like `q`, the most alike first: before a new one is started. */
  alike: z.enum(["1"]).optional(),
  ...page,
});
export type FindForumsQuery = z.output<typeof FindForumsQuerySchema>;
export const ForumNameQuerySchema = z.object({ q: z.string().trim().min(2).max(80) });
export const ForumModeratorsQuerySchema = z.object({
  q: z.string().trim().min(2).max(80).optional(),
});

// --- What is answered -------------------------------------------------------------------------

const shown = {
  id: z.uuid(),
  name: z.string(),
  description: z.string(),
  activity: z.string().nullable(),
  district: z.string().nullable(),
  entry: z.enum(FORUM_ENTRIES),
};
export const ForumSummarySchema = z
  .object({
    ...shown,
    place: z.enum(FORUM_PLACES),
    member: z.boolean(),
    moderates: z.boolean(),
    /** Asked to moderate it, and has not answered. */
    askedToModerate: z.boolean(),
    /** Has asked to be let in. */
    requested: z.boolean(),
    /** Nobody else has said yes to moderate it yet. */
    waiting: z.boolean(),
    closed: z.boolean(),
  })
  .openapi("ForumSummary");
export type ForumSummary = z.infer<typeof ForumSummarySchema>;
export const ForumListSchema = z
  .object({
    items: z.array(ForumSummarySchema),
    nextCursor: z.uuid().nullable(),
    /** The clubs that the caller can start a forum from. */
    startFrom: z.array(club),
  })
  .openapi("ForumList");
export type ForumList = z.infer<typeof ForumListSchema>;

export const SubjectForumSchema = z
  .object({
    ...shown,
    kind: z.literal("subject"),
    state: z.enum(FORUM_STATES),
    /** The caller reads what is written there; false: the name and the description only. */
    reads: z.boolean(),
    /** What stops the caller from writing; null: nothing, when they read it. */
    stop: z.enum(FORUM_STOPS).nullable(),
    // A union, not .nullable(): this is the first the API's description meets of
    // ForumDecision, and the component itself would be described as nullable.
    shutOut: z.union([ForumDecisionSchema, z.null()]),
    rulesVersion: z.number().int(),
    rulesAccepted: z.boolean(),
    member: z.boolean(),
    moderates: z.boolean(),
    askedToModerate: z.boolean(),
    /** Whether the caller has asked to be let in. */
    request: z.enum(["waiting", "refused"]).nullable(),
    /** How many members, for members only. */
    members: z.number().int().nullable(),
    moderators: z.array(ForumAuthorSchema),
    /** The club the caller writes from. */
    clubs: z.array(club),
    /** The caller's clubs to join or ask from. */
    joinFrom: z.array(club),
    /** Invitations to clubs whose answer the caller can give. */
    invitations: z.array(z.object({ id: z.uuid(), club })),
    /** Why an operator closed it, for its moderators only. */
    closedReason: z.string().nullable(),
    /** The chat for its members (part C2); null for whoever is no member. */
    chat: z.union([ForumChatSchema, z.null()]).optional(),
  })
  .openapi("SubjectForum");
export type SubjectForum = z.infer<typeof SubjectForumSchema>;

/** Adults in one's own club, as one sees them there. */
export const ForumModeratorsToAskSchema = z
  .object({ items: z.array(PersonSummarySchema) })
  .openapi("ForumModeratorsToAsk");
export type ForumModeratorsToAsk = z.infer<typeof ForumModeratorsToAskSchema>;
export const ForumStartedSchema = z.object({ id: z.uuid() }).openapi("ForumStarted");
export const ForumJoinedSchema = z
  .object({ result: z.enum(["member", "asked"]) })
  .openapi("ForumJoined");
export type ForumJoined = z.infer<typeof ForumJoinedSchema>;

/** What waits, each counted to 100 at most, and who is asked. */
export const ForumModerationSchema = z
  .object({
    reports: z.number().int(),
    urgentReports: z.number().int(),
    objections: z.number().int(),
    requests: z.number().int(),
    members: z.number().int(),
    moderators: z.number().int(),
    /** Asked to moderate, without an answer yet. */
    asked: z.array(z.object({ id: z.uuid(), person: ForumAuthorSchema.nullable(), at })),
    /** Only the caller has written in it. */
    canDelete: z.boolean(),
  })
  .openapi("ForumModeration");
export type ForumModeration = z.infer<typeof ForumModerationSchema>;

export const ForumMemberPageSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.uuid(),
        /** Null: no longer in the club they were a member from. */
        person: ForumAuthorSchema.nullable(),
        moderator: z.boolean(),
        since: at,
      }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("ForumMemberPage");
export type ForumMemberPage = z.infer<typeof ForumMemberPageSchema>;
export const ForumRequestPageSchema = z
  .object({
    items: z.array(z.object({ id: z.uuid(), person: ForumAuthorSchema.nullable(), at })),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("ForumRequestPage");
export type ForumRequestPage = z.infer<typeof ForumRequestPageSchema>;

export const ForumInvitedClubPageSchema = z
  .object({
    items: z.array(z.object({ id: z.uuid(), name: z.string(), at, declined: z.boolean() })),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("ForumInvitedClubPage");
export type ForumInvitedClubPage = z.infer<typeof ForumInvitedClubPageSchema>;
export const ForumClubsToInviteSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        town: z.string().nullable(),
        /** Asked before; null: not asked. */
        state: z.enum(["invited", "declined"]).nullable(),
      }),
    ),
  })
  .openapi("ForumClubsToInvite");
export type ForumClubsToInvite = z.infer<typeof ForumClubsToInviteSchema>;
/** The invitations a club has got: nobody is told who in the club has seen them. */
export const ClubForumInvitationPageSchema = z
  .object({
    items: z.array(z.object({ id: z.uuid(), at, forum: z.object(shown) })),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("ClubForumInvitationPage");
export type ClubForumInvitationPage = z.infer<typeof ClubForumInvitationPageSchema>;

// --- Whoever runs the service (/ops) -------------------------------------------------------------

export const OpsForumSubjectsChangeSchema = z
  .object({ on: z.boolean(), reason: OperatorReasonSchema })
  .strict()
  .openapi("OpsForumSubjectsChange");
export const OpsSubjectForumsQuerySchema = z.object({
  /** Only those with nobody left who moderates. */
  unmoderated: z.enum(["1"]).optional(),
  q: z.string().trim().min(2).max(FORUM_NAME_MAX).optional(),
  ...page,
});
export type OpsSubjectForumsQuery = z.output<typeof OpsSubjectForumsQuerySchema>;
export const OpsSubjectForumPageSchema = z
  .object({
    items: z.array(
      z.object({
        ...shown,
        state: z.enum(FORUM_STATES),
        members: z.number().int(),
        moderators: z.number().int(),
        createdAt: at,
        /** What an operator wrote to the moderators when it was closed. */
        closedReason: z.string().nullable(),
      }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("OpsSubjectForumPage");
export type OpsSubjectForumPage = z.infer<typeof OpsSubjectForumPageSchema>;
/** The moderators of the forum read the reason. */
export const OpsCloseForumSchema = z
  .object({ reason: words(FORUM_REASON_MAX) })
  .strict()
  .openapi("OpsCloseForum");
export const OpsNameForumModeratorSchema = z
  .object({ memberId: z.uuid() })
  .strict()
  .openapi("OpsNameForumModerator");
