// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes between friends (P3.38 part C, ADR 0100;
// docs/dpia-my-training.md, section 12, K1 to K7). A gift: the friend keeps
// their copy, and nothing here tells the giver what became of it.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";
import { PageQuerySchema } from "./responses.ts";
import {
  CloseFriendCommentReportSchema,
  ReportFriendCommentSchema,
  TrainingFriendPersonSchema,
} from "./training-friends.ts";
import { ProgrammeContentSchema, TrainingMediaSchema } from "./training-programmes.ts";

/** All together, also those that were taken back; the newest version counts as one. */
export const FRIEND_PROGRAMMES_A_DAY = 10;
/** To the same friend, given in the last FRIEND_PROGRAMME_DAYS and not taken back. */
export const FRIEND_PROGRAMMES_AT_A_TIME = 10;
/** So long it can be added. Then its text is deleted, whether it was added or not. */
export const FRIEND_PROGRAMME_DAYS = 30;
/** `added` is never told to the giver, nor any other of these. */
export const FRIEND_PROGRAMME_STATES = ["new", "put_aside", "added"] as const;
export type FriendProgrammeState = (typeof FRIEND_PROGRAMME_STATES)[number];
export const FRIEND_PROGRAMME_REPORT_OUTCOMES = [
  "no_action",
  "programme_removed",
  "referred",
] as const;
export type FriendProgrammeReportOutcome = (typeof FRIEND_PROGRAMME_REPORT_OUTCOMES)[number];

const at = z.iso.datetime({ offset: true });

// --- The giver's -------------------------------------------------------------------------------

export const GiveToFriendsSchema = z
  .object({
    /** Made by the client: sent again, nobody gets it twice. */
    clientId: z.uuid(),
    /** Friends, each once. One of them who is not a friend now refuses the whole. */
    personIds: z
      .array(z.uuid())
      .min(1)
      .max(FRIEND_PROGRAMMES_A_DAY)
      .refine((ids) => new Set(ids).size === ids.length, { message: "the same person twice" }),
  })
  .strict()
  .openapi("GiveToFriendsRequest");
export type GiveToFriendsInput = z.infer<typeof GiveToFriendsSchema>;

/** One programme given to one friend, as the giver and their guardians see it. */
export const GivenToFriendSchema = z
  .object({
    /** For the addresses under `/friend-programmes`. */
    id: z.uuid(),
    /** To whom. */
    person: TrainingFriendPersonSchema,
    title: z.string(),
    sessions: z.number().int(),
    givenAt: at,
    /** When the newest version was given after that. */
    changedAt: at.nullable(),
    /** Its pictures and films, or some of them, stayed with the giver (always under 18). */
    mediaLeftOut: z.boolean(),
    /** The giver's own programme, while it is there; null for a guardian. */
    programmeId: z.uuid().nullable(),
    /** That one has been changed since: `POST …/newest` gives it as it is now. */
    newer: z.boolean(),
  })
  .openapi("GivenToFriend");
export type GivenToFriend = z.infer<typeof GivenToFriendSchema>;

export const GivenToFriendsSchema = z
  .object({
    items: z.array(GivenToFriendSchema),
    /** Say so: its pictures and films, or some of them, were not given. */
    mediaLeftOut: z.boolean(),
  })
  .openapi("GivenToFriends");
export type GivenToFriends = z.infer<typeof GivenToFriendsSchema>;

export const GivenToFriendPageSchema = z
  .object({
    personId: z.uuid(),
    /** The person's own: may give the newest version and take back. A guardian reads. */
    canChange: z.boolean(),
    /** Newest first. Whether a friend added one is not here, and nowhere else either. */
    items: z.array(GivenToFriendSchema),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("GivenToFriendPage");
export type GivenToFriendPage = z.infer<typeof GivenToFriendPageSchema>;
export const GivenToFriendsQuerySchema = PageQuerySchema.extend({
  /** A guardian reads what the child has given. */
  personId: z.uuid().optional(),
});
export type GivenToFriendsQuery = z.infer<typeof GivenToFriendsQuerySchema>;

// --- The friend's ------------------------------------------------------------------------------

export const FriendProgrammeOfferSchema = z
  .object({
    id: z.uuid(),
    /** Who gave it. */
    person: TrainingFriendPersonSchema,
    title: z.string(),
    sessions: z.number().int(),
    givenAt: at,
    /** One of FRIEND_PROGRAMME_STATES; in the list `new` or `put_aside`. */
    state: z.string(),
  })
  .openapi("FriendProgrammeOffer");
export type FriendProgrammeOffer = z.infer<typeof FriendProgrammeOfferSchema>;

export const FriendProgrammeOffersSchema = z
  .object({
    personId: z.uuid(),
    /** The person's own: may add and put aside. A guardian of 13–17 reads and reports. */
    canAnswer: z.boolean(),
    /** Not added, newest first. */
    items: z.array(FriendProgrammeOfferSchema),
  })
  .openapi("FriendProgrammeOffers");
export type FriendProgrammeOffers = z.infer<typeof FriendProgrammeOffersSchema>;

export const FriendProgrammeSchema = z
  .object({
    id: z.uuid(),
    /** Whose it is here: the caller, or a child of theirs. */
    personId: z.uuid(),
    /** That person gave it; else they got it. */
    given: z.boolean(),
    /** The other one of the two. */
    friend: TrainingFriendPersonSchema,
    title: z.string(),
    sessions: z.number().int(),
    /** For `add`: the version that was read. */
    revision: z.number().int(),
    givenAt: at,
    /** Null for the giver when FRIEND_PROGRAMME_DAYS have passed: the text is deleted. */
    content: ProgrammeContentSchema.nullable(),
    media: z.array(TrainingMediaSchema),
    /** One of FRIEND_PROGRAMME_STATES; null when it was given: nothing is told of it. */
    state: z.string().nullable(),
    /** The person's copy, and whether this is newer than it. */
    programmeId: z.uuid().nullable(),
    newer: z.boolean(),
    canAnswer: z.boolean(),
    canReport: z.boolean(),
    /** May give the newest version and take it back. */
    canChange: z.boolean(),
  })
  .openapi("FriendProgramme");
export type FriendProgramme = z.infer<typeof FriendProgrammeSchema>;

export const FriendProgrammeParamsSchema = z.object({ friendProgrammeId: z.uuid() });

export const AddFriendProgrammeSchema = z
  .object({
    /** The version that was read: another since then answers `friend_programme_changed`. */
    revision: z.number().int().positive(),
  })
  .strict()
  .openapi("AddFriendProgrammeRequest");
export type AddFriendProgrammeInput = z.infer<typeof AddFriendProgrammeSchema>;

// --- Reports -------------------------------------------------------------------------------------

export const ReportFriendProgrammeSchema = ReportFriendCommentSchema.extend({
  /** What was read: the copy that was added, which may be older than what is offered. */
  copy: z.boolean().default(false),
})
  .strict()
  .openapi("ReportFriendProgrammeRequest");
export type ReportFriendProgrammeInput = z.input<typeof ReportFriendProgrammeSchema>;

const ReportFields = z.object({
  id: z.uuid(),
  /** One of CHAT_REPORT_REASONS. */
  reason: z.string(),
  note: z.string().nullable(),
  /** When what was reported was given. */
  writtenAt: at,
  status: z.string(),
  /** One of FRIEND_PROGRAMME_REPORT_OUTCOMES. */
  outcome: z.string().nullable(),
  outcomeNote: z.string().nullable(),
  createdAt: at,
  closedAt: at.nullable(),
});
const ReportWhole = {
  /** The programme as it was when it was reported: it cannot be judged otherwise. */
  content: ProgrammeContentSchema,
  /** While the report keeps them. */
  media: z.array(TrainingMediaSchema),
};

/** To the club's safeguarding officers: somebody under 18 gave it to another. */
export const FriendProgrammeReportSchema = ReportFields.extend({
  /** Who got it, or the guardian; null when the officer may not see the name. */
  reporter: PersonSummarySchema.nullable(),
  reported: PersonSummarySchema.nullable(),
}).openapi("FriendProgrammeReport");
export type FriendProgrammeReport = z.infer<typeof FriendProgrammeReportSchema>;
export const FriendProgrammeReportDetailSchema = FriendProgrammeReportSchema.extend(
  ReportWhole,
).openapi("FriendProgrammeReportDetail");
export type FriendProgrammeReportDetail = z.infer<typeof FriendProgrammeReportDetailSchema>;
export const FriendProgrammeReportPageSchema = z
  .object({ items: z.array(FriendProgrammeReportSchema), nextCursor: z.uuid().nullable() })
  .openapi("FriendProgrammeReportPage");
export type FriendProgrammeReportPage = z.infer<typeof FriendProgrammeReportPageSchema>;

/** To those who moderate for whoever runs the server. Never who reported. */
export const OpsFriendProgrammeReportSchema = ReportFields.extend({
  giver: TrainingFriendPersonSchema.nullable(),
}).openapi("OpsFriendProgrammeReport");
export type OpsFriendProgrammeReport = z.infer<typeof OpsFriendProgrammeReportSchema>;
export const OpsFriendProgrammeReportDetailSchema = OpsFriendProgrammeReportSchema.extend(
  ReportWhole,
).openapi("OpsFriendProgrammeReportDetail");
export type OpsFriendProgrammeReportDetail = z.infer<typeof OpsFriendProgrammeReportDetailSchema>;
export const OpsFriendProgrammeReportPageSchema = z
  .object({ items: z.array(OpsFriendProgrammeReportSchema), nextCursor: z.uuid().nullable() })
  .openapi("OpsFriendProgrammeReportPage");
export type OpsFriendProgrammeReportPage = z.infer<typeof OpsFriendProgrammeReportPageSchema>;

export const CloseFriendProgrammeReportSchema = CloseFriendCommentReportSchema.extend({
  /**
   * `no_action` shows it again, `programme_removed` takes it from the friend,
   * the copy too, and `referred` keeps it hidden. The giver is not told.
   */
  outcome: z.enum(FRIEND_PROGRAMME_REPORT_OUTCOMES),
})
  .strict()
  .openapi("CloseFriendProgrammeReportRequest");
export type CloseFriendProgrammeReportInput = z.infer<typeof CloseFriendProgrammeReportSchema>;
