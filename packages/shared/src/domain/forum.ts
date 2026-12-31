// SPDX-License-Identifier: AGPL-3.0-only
// The forum (P3.42 part B, ADR 0104, docs/dpia-forum.md): questions, wishes
// and news, read by adults of different clubs. An author is a name and the
// club they wrote from, and nothing else: no ID of a person leaves the API.

import { operatorNoteFields, OperatorReasonSchema } from "../ops/note.ts";
import { z } from "../zod.ts";

/** Raised when the rules (`forum.rules` in the catalogues) change: they are accepted again. */
export const FORUM_RULES_VERSION = 2;
/** From this age (F2); the database has the same in `app.forum_age()`. */
export const FORUM_AGE = 18;
/** Open for everyone only with this many who moderate (F7). */
export const FORUM_MODERATORS_MIN = 2;

/** In the forum about the product: what its list can be narrowed to. */
export const FORUM_THREAD_KINDS = ["question", "wish", "news"] as const;
/** In a forum on another subject (part C1). */
export const FORUM_SUBJECT_THREAD_KINDS = ["question", "conversation"] as const;
const THREAD_KINDS = [...FORUM_THREAD_KINDS, "conversation"] as const;
export type ForumThreadKind = (typeof THREAD_KINDS)[number];
export const FORUM_REACHES = ["nobody", "clubs", "everyone"] as const;
export type ForumReach = (typeof FORUM_REACHES)[number];
/** What is wrong with a post; a child at risk goes first in the queue (R1). */
export const FORUM_GROUNDS = ["child", "person", "hate", "illegal", "spam", "other"] as const;
export type ForumGround = (typeof FORUM_GROUNDS)[number];
/** What stops somebody from writing where they read. */
export const FORUM_STOPS = ["protected", "shut_out", "no_club", "closed", "not_member"] as const;
export type ForumStop = (typeof FORUM_STOPS)[number];
export const FORUM_SORTS = ["latest", "votes"] as const;
/** For how long somebody is shut out, in days; null: until further notice. */
export const FORUM_SHUT_OUT_DAYS = [7, 30, 90] as const;

export const FORUM_TITLE_MAX = 150;
export const FORUM_BODY_MAX = 10_000;
export const FORUM_PICTURES_MAX = 4;
export const FORUM_REPORT_TEXT_MAX = 1000;
export const FORUM_OBJECTION_MAX = 2000;
export const FORUM_REASON_MAX = 1000;
/** So much a person can write in a day. */
export const FORUM_DAILY = {
  threads: 5,
  posts: 40,
  reports: 20,
  pictures: 20,
  /** In the chats of forums on other subjects, all of them together (part C2). */
  messages: 500,
} as const;

export const FORUM_PICTURE_SIZES = { small: 480, large: 1600 } as const;
export type ForumPictureSize = keyof typeof FORUM_PICTURE_SIZES;
export const forumPictureObjectKey = (pictureId: string, size: ForumPictureSize): string =>
  `forum-pictures/${pictureId}/${FORUM_PICTURE_SIZES[size]}.webp`;
export const forumPictureUploadKey = (pictureId: string): string =>
  `uploads/forum-pictures/${pictureId}`;

const text = (max: number) => z.string().trim().min(1).max(max);
const at = z.iso.datetime();

// --- What is sent ---------------------------------------------------------------------------

const pictures = z
  .array(
    z.object({ id: z.uuid(), alt: z.string().trim().max(200).nullable().default(null) }).strict(),
  )
  .max(FORUM_PICTURES_MAX)
  .refine((all) => new Set(all.map((p) => p.id)).size === all.length, { message: "twice" })
  .default([]);

/** The club one writes from, and the rules when they are accepted with the post. */
const written = {
  /** Made by the client: the same post sent twice is one. */
  clientId: z.uuid(),
  clubId: z.uuid(),
  body: text(FORUM_BODY_MAX),
  pictures,
  acceptRules: z.int().positive().optional(),
};

export const CreateForumThreadSchema = z
  .object({
    ...written,
    kind: z.enum(["question", "wish", "conversation"]),
    title: text(FORUM_TITLE_MAX),
  })
  .strict()
  .openapi("CreateForumThread");
export type CreateForumThreadInput = z.input<typeof CreateForumThreadSchema>;
export const CreateForumPostSchema = z.object(written).strict().openapi("CreateForumPost");
export type CreateForumPostInput = z.input<typeof CreateForumPostSchema>;

/** `title` for the post that begins a thread, and only there. `pictures`: all it shall have. */
export const UpdateForumPostSchema = z
  .object({ title: text(FORUM_TITLE_MAX).optional(), body: text(FORUM_BODY_MAX), pictures })
  .strict()
  .openapi("UpdateForumPost");
export type UpdateForumPostInput = z.input<typeof UpdateForumPostSchema>;

export const ReportForumPostSchema = z
  .object({
    ground: z.enum(FORUM_GROUNDS),
    body: z.string().trim().max(FORUM_REPORT_TEXT_MAX).nullable().default(null),
  })
  .strict()
  .openapi("ReportForumPost");
export type ReportForumPostInput = z.input<typeof ReportForumPostSchema>;

export const MarkForumAnswerSchema = z
  .object({ postId: z.uuid().nullable() })
  .strict()
  .openapi("MarkForumAnswer");
export const ForumObjectionSchema = z
  .object({ body: text(FORUM_OBJECTION_MAX) })
  .strict()
  .openapi("ForumObjection");

export const StartForumPictureSchema = z
  .object({
    contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
    size: z
      .int()
      .min(1)
      .max(10 * 1024 * 1024),
  })
  .strict()
  .openapi("StartForumPicture");
export type StartForumPictureInput = z.infer<typeof StartForumPictureSchema>;

export const ForumParamsSchema = z.object({ forumId: z.uuid() });
export const ForumThreadParamsSchema = z.object({ threadId: z.uuid() });
export const ForumPostParamsSchema = z.object({ postId: z.uuid() });
export const ForumPictureParamsSchema = z.object({ forumPictureId: z.uuid() });
export const ForumDecisionParamsSchema = z.object({ decisionId: z.uuid() });
export const ForumReportParamsSchema = z.object({ reportId: z.uuid() });
export const ForumHiddenAuthorParamsSchema = z.object({ hiddenAuthorId: z.uuid() });

export const ForumThreadsQuerySchema = z.object({
  kind: z.enum(THREAD_KINDS).optional(),
  /** `votes`: the wishes with the most votes first. */
  sort: z.enum(FORUM_SORTS).default("latest"),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});
export type ForumThreadsQuery = z.output<typeof ForumThreadsQuerySchema>;
export const ForumSearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(FORUM_TITLE_MAX),
  /** Threads like a question that is being written: any of its words. */
  alike: z.enum(["1"]).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ForumSearchQuery = z.output<typeof ForumSearchQuerySchema>;
export const ForumPostsQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
});
export type ForumPostsQuery = z.output<typeof ForumPostsQuerySchema>;
export const OwnForumPostsQuerySchema = ForumPostsQuerySchema.extend({
  /** Only this one, to change it. */
  postId: z.uuid().optional(),
});
export type OwnForumPostsQuery = z.output<typeof OwnForumPostsQuerySchema>;

/** The words of a search, as many as the index is asked for. */
export const forumSearchWords = (q: string): string[] => [
  ...new Set(
    q
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length >= 2),
  ),
];
/** Words that say nothing about what a question is about (sv, en, nb). */
const SMALL_WORDS = new Set(
  (
    "och att det från får två varför den som för med hur kan man jag ett en på av till är inte vad när var vi om har ska " +
    "the and how can what when where with for not does this that our you " +
    "hvordan jeg ikke hva når hvor og til er et skal"
  ).split(" "),
);
/** The words that a question like this one would share. */
export const forumAlikeWords = (title: string): string[] =>
  forumSearchWords(title).filter((w) => w.length >= 3 && !SMALL_WORDS.has(w));

// --- What is answered -------------------------------------------------------------------------

/** Who wrote: a name and a club (F1). Null: a name that is not shown. */
export const ForumAuthorSchema = z
  .object({
    name: z.string(),
    /** The club it was written from; null once the author no longer belongs to it. */
    club: z.string().nullable(),
  })
  .openapi("ForumAuthor");
export type ForumAuthor = z.infer<typeof ForumAuthorSchema>;

export const ForumPictureSchema = z
  .object({
    id: z.uuid(),
    alt: z.string().nullable(),
    status: z.enum(["processing", "ready", "failed"]),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
    /** Links that last a short while; null until the picture is ready. */
    urls: z.object({ small: z.string(), large: z.string() }).nullable(),
  })
  .openapi("ForumPicture");
export type ForumPicture = z.infer<typeof ForumPictureSchema>;

const post = z.object({
  id: z.uuid(),
  at,
  editedAt: at.nullable(),
  /** `deleted`: nothing is left of it. `hidden`: a moderator's decision. `muted`: one hides its author. */
  state: z.enum(["shown", "deleted", "hidden", "muted"]),
  /** Why it is hidden; its text is sent to its author and the moderators only. */
  hiddenGround: z.enum(FORUM_GROUNDS).nullable(),
  body: z.string().nullable(),
  pictures: z.array(ForumPictureSchema),
  author: ForumAuthorSchema.nullable(),
  /** From whoever runs the service. */
  official: z.boolean(),
  mine: z.boolean(),
});
export const ForumPostSchema = post.openapi("ForumPost");
export type ForumPost = z.infer<typeof ForumPostSchema>;

export const ForumThreadSummarySchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(THREAD_KINDS),
    /** Null when the question itself is deleted, or its author is hidden by the reader. */
    title: z.string().nullable(),
    author: ForumAuthorSchema.nullable(),
    official: z.boolean(),
    mine: z.boolean(),
    replies: z.number().int(),
    votes: z.number().int(),
    /** An answer is marked as the one that helped. */
    helped: z.boolean(),
    createdAt: at,
    lastPostAt: at,
  })
  .openapi("ForumThreadSummary");
export type ForumThreadSummary = z.infer<typeof ForumThreadSummarySchema>;

export const ForumThreadPageSchema = z
  .object({ items: z.array(ForumThreadSummarySchema), nextCursor: z.uuid().nullable() })
  .openapi("ForumThreadPage");
export type ForumThreadPage = z.infer<typeof ForumThreadPageSchema>;

export const ForumThreadSchema = ForumThreadSummarySchema.extend({
  forumId: z.uuid(),
  /** Whether the reader has voted for it; who else has is shown to nobody. */
  voted: z.boolean(),
  opening: ForumPostSchema,
  /** The answer that helped, shown first. */
  helpedPost: ForumPostSchema.nullable(),
  /** The answers in the order they were written. */
  posts: z.array(ForumPostSchema),
  nextCursor: z.uuid().nullable(),
}).openapi("ForumThread");
export type ForumThread = z.infer<typeof ForumThreadSchema>;

export const ForumDecisionSchema = z
  .object({
    id: z.uuid(),
    /** `removed`: no longer a member of a forum on another subject. */
    kind: z.enum(["hidden", "shut_out", "removed"]),
    /** The name of the forum on another subject; null: the forum about the service. */
    forumName: z.string().nullable().optional(),
    ground: z.enum(FORUM_GROUNDS),
    /** What the moderator wrote to the person. */
    reason: z.string().nullable(),
    at,
    /** Shut out until then; null: until further notice, or a hidden post. */
    until: at.nullable(),
    /** The post it is about, while it is there. */
    postId: z.uuid().nullable(),
    threadId: z.uuid().nullable(),
    /** The post is a message in this forum's chat (part C2), which has no thread to open. */
    chatForumId: z.uuid().nullable().optional(),
    objectedAt: at.nullable(),
    answeredAt: at.nullable(),
    answer: z.string().nullable(),
    /** Taken back, or over. */
    ended: z.boolean(),
  })
  .openapi("ForumDecision");
export type ForumDecision = z.infer<typeof ForumDecisionSchema>;

export const ForumSchema = z
  .object({
    id: z.uuid(),
    kind: z.string(),
    /** What stops the caller from writing; null: nothing. */
    stop: z.enum(FORUM_STOPS).nullable(),
    /** The decision that shuts the caller out, when it does. */
    shutOut: ForumDecisionSchema.nullable(),
    rulesVersion: z.number().int(),
    rulesAccepted: z.boolean(),
    /** The clubs the caller can write from. */
    clubs: z.array(z.object({ id: z.uuid(), name: z.string() })),
  })
  .openapi("Forum");
export type Forum = z.infer<typeof ForumSchema>;
export const ForumsSchema = z.object({ items: z.array(ForumSchema) }).openapi("Forums");

export const OwnForumPostSchema = post
  .omit({ author: true, official: true, mine: true })
  .extend({
    forumId: z.uuid().optional(),
    /** The name of the forum on another subject; null: the forum about the service. */
    forumName: z.string().nullable().optional(),
    threadId: z.uuid(),
    /** `chat`: a message in the forum's chat, which has no thread to open. */
    kind: z.enum([...THREAD_KINDS, "chat"]),
    title: z.string().nullable(),
    opening: z.boolean(),
  })
  .openapi("OwnForumPost");
export type OwnForumPost = z.infer<typeof OwnForumPostSchema>;
/** One's own, for oneself only: there is no such page of anybody else (F5). */
export const OwnForumPostPageSchema = z
  .object({ items: z.array(OwnForumPostSchema), nextCursor: z.uuid().nullable() })
  .openapi("OwnForumPostPage");
export type OwnForumPostPage = z.infer<typeof OwnForumPostPageSchema>;
export const ForumDecisionPageSchema = z
  .object({ items: z.array(ForumDecisionSchema), nextCursor: z.uuid().nullable() })
  .openapi("ForumDecisionPage");
export type ForumDecisionPage = z.infer<typeof ForumDecisionPageSchema>;

export const ForumHiddenAuthorPageSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.uuid(),
        /** As on the post it began with; null when that is gone. */
        author: ForumAuthorSchema.nullable(),
        since: at,
      }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("ForumHiddenAuthorPage");
export type ForumHiddenAuthorPage = z.infer<typeof ForumHiddenAuthorPageSchema>;

export const ForumWrittenSchema = z
  .object({ id: z.uuid(), threadId: z.uuid() })
  .openapi("ForumWritten");
export type ForumWritten = z.infer<typeof ForumWrittenSchema>;

// --- Whoever runs the service (/ops) -------------------------------------------------------------

export const OpsForumSchema = z
  .object({
    id: z.uuid(),
    reach: z.enum(FORUM_REACHES),
    moderators: z.number().int(),
    clubs: z.array(z.object({ id: z.uuid(), name: z.string() })),
    /** What waits, counted to 100 at most. */
    reports: z.number().int(),
    urgentReports: z.number().int(),
    objections: z.number().int(),
    /** Marked answers that nobody has looked through for a year. */
    answersToLookAt: z.number().int(),
    /** Whether there are forums on other subjects, for those the forum is open to. */
    subjects: z.boolean().optional(),
    /** Those with nobody left who moderates, counted to 100 at most. */
    subjectsWithoutModerator: z.number().int().optional(),
  })
  .openapi("OpsForum");
export type OpsForum = z.infer<typeof OpsForumSchema>;

export const OpsForumUpdateSchema = z
  .object({ reach: z.enum(FORUM_REACHES), reason: OperatorReasonSchema })
  .strict()
  .openapi("OpsForumUpdate");
export type OpsForumUpdate = z.infer<typeof OpsForumUpdateSchema>;
export const OpsForumClubQuerySchema = z.object({ q: z.string().trim().min(2).max(80) });
export const OpsForumClubsSchema = z
  .object({ items: z.array(z.object({ id: z.uuid(), name: z.string(), chosen: z.boolean() })) })
  .openapi("OpsForumClubs");
export type OpsForumClubs = z.infer<typeof OpsForumClubsSchema>;
/** Whether the club tries the forum: its managers read the explanation in their log. */
export const OpsForumClubChangeSchema = z
  .object({ tries: z.boolean(), ...operatorNoteFields })
  .strict()
  .openapi("OpsForumClubChange");
export type OpsForumClubChange = z.infer<typeof OpsForumClubChangeSchema>;

/** A post as the moderators read it, with the question it is under. */
const inForum = z.object({ id: z.uuid(), name: z.string().nullable() }).optional();
const moderated = ForumPostSchema.extend({
  threadId: z.uuid(),
  threadTitle: z.string().nullable(),
  /** A message in the forum's chat: it is read here, and nowhere else by whoever is not in the chat. */
  chat: z.boolean().optional(),
});
export const OpsForumReportSchema = z
  .object({
    id: z.uuid(),
    /** Where it is; without a name in the forum about the service. */
    forum: inForum,
    ground: z.enum(FORUM_GROUNDS),
    /** What the one who reported wrote; who it was is shown to nobody. */
    body: z.string().nullable(),
    at,
    urgent: z.boolean(),
    outcome: z.enum(["hidden", "kept", "gone"]).nullable(),
    closedAt: at.nullable(),
    /** Null when its author has deleted it. */
    post: moderated.nullable(),
  })
  .openapi("OpsForumReport");
export type OpsForumReport = z.infer<typeof OpsForumReportSchema>;
export const OpsForumReportsQuerySchema = z.object({
  closed: z.enum(["1"]).optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});
export type OpsForumReportsQuery = z.output<typeof OpsForumReportsQuerySchema>;
export const OpsForumReportPageSchema = z
  .object({ items: z.array(OpsForumReportSchema), nextCursor: z.uuid().nullable() })
  .openapi("OpsForumReportPage");
export type OpsForumReportPage = z.infer<typeof OpsForumReportPageSchema>;

export const HideForumPostSchema = z
  .object({ ground: z.enum(FORUM_GROUNDS), reason: text(FORUM_REASON_MAX) })
  .strict()
  .openapi("HideForumPost");
export type HideForumPostInput = z.infer<typeof HideForumPostSchema>;
export const ShutOutOfForumSchema = z
  .object({
    ground: z.enum(FORUM_GROUNDS),
    reason: text(FORUM_REASON_MAX),
    days: z.union(FORUM_SHUT_OUT_DAYS.map((d) => z.literal(d))).nullable(),
  })
  .strict()
  .openapi("ShutOutOfForum");
export type ShutOutOfForumInput = z.infer<typeof ShutOutOfForumSchema>;

export const OpsForumDecisionSchema = ForumDecisionSchema.extend({
  objection: z.string().nullable(),
  forum: inForum,
  /** Made by an operator: the moderators of the forum cannot change it. */
  byOperator: z.boolean().optional(),
  /** The caller made it: somebody else answers the objection. */
  mine: z.boolean(),
  author: ForumAuthorSchema.nullable(),
  post: moderated.nullable(),
}).openapi("OpsForumDecision");
export type OpsForumDecision = z.infer<typeof OpsForumDecisionSchema>;
export const OpsForumDecisionsQuerySchema = z.object({
  /** Only the objections that wait for an answer. */
  objections: z.enum(["1"]).optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});
export type OpsForumDecisionsQuery = z.output<typeof OpsForumDecisionsQuerySchema>;
export const OpsForumDecisionPageSchema = z
  .object({ items: z.array(OpsForumDecisionSchema), nextCursor: z.uuid().nullable() })
  .openapi("OpsForumDecisionPage");
export type OpsForumDecisionPage = z.infer<typeof OpsForumDecisionPageSchema>;
export const AnswerForumObjectionSchema = z
  .object({ outcome: z.enum(["stands", "undone"]), answer: text(FORUM_REASON_MAX) })
  .strict()
  .openapi("AnswerForumObjection");
export type AnswerForumObjectionInput = z.infer<typeof AnswerForumObjectionSchema>;

export const OpsForumAnswerPageSchema = z
  .object({
    items: z.array(
      z.object({
        threadId: z.uuid(),
        title: z.string().nullable(),
        helpedAt: at,
        lookedAt: at.nullable(),
        post: ForumPostSchema,
      }),
    ),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("OpsForumAnswerPage");
export type OpsForumAnswerPage = z.infer<typeof OpsForumAnswerPageSchema>;
/** `outdated`: the mark goes, and the thread is kept as long as the others. */
export const LookAtForumAnswerSchema = z
  .object({ outcome: z.enum(["right", "outdated"]) })
  .strict()
  .openapi("LookAtForumAnswer");

/** News, or an answer from whoever runs the service: with `threadId`, and then no title. */
export const WriteForumNewsSchema = z
  .object({
    clientId: z.uuid(),
    threadId: z.uuid().optional(),
    title: text(FORUM_TITLE_MAX).optional(),
    body: text(FORUM_BODY_MAX),
    pictures,
  })
  .strict()
  .refine((news) => (news.threadId === undefined) !== (news.title === undefined), {
    message: "a title for news, a thread for an answer",
  })
  .openapi("WriteForumNews");
export type WriteForumNewsInput = z.input<typeof WriteForumNewsSchema>;
