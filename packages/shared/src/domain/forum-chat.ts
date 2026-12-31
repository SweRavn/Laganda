// SPDX-License-Identifier: AGPL-3.0-only
// A chat for a forum's members (P3.42 part C2, ADR 0104, docs/dpia-forum.md
// section 10). Only in forums by approval or by invitation, when a moderator
// has turned it on. Each member joins it for themselves; who is in it, who has
// read and who is there is told to nobody. A message is reported, hidden,
// changed and deleted as a post in the forum, by its ID (/forum-posts/:postId).
import { z } from "../zod.ts";
import { FORUM_GROUNDS, FORUM_STOPS, ForumAuthorSchema } from "./forum.ts";

export const FORUM_CHAT_MESSAGE_MAX = 2000;
/** `chat_off`: no moderator has turned it on. `not_in_chat`: the caller has not joined it. */
export const FORUM_CHAT_STOPS = [...FORUM_STOPS, "chat_off", "not_in_chat"] as const;
export type ForumChatStop = (typeof FORUM_CHAT_STOPS)[number];

/** A forum's chat to one of its members; for whoever is no member there is none. */
export const ForumChatSchema = z
  .object({
    /** A moderator has turned it on. */
    on: z.boolean(),
    /** The caller has joined it. */
    joined: z.boolean(),
    /** Something is written that the caller has not read. */
    unread: z.boolean(),
    /** The caller is told when something is written: once, until they read it. */
    notices: z.boolean(),
    /** What stops the caller from writing; null: nothing. `rulesAccepted` is the forum's. */
    stop: z.enum(FORUM_CHAT_STOPS).nullable(),
  })
  .openapi("ForumChat");
export type ForumChat = z.infer<typeof ForumChatSchema>;

export const TurnForumChatSchema = z.object({ on: z.boolean() }).strict().openapi("TurnForumChat");
export const ForumChatNoticesSchema = z
  .object({ on: z.boolean() })
  .strict()
  .openapi("ForumChatNotices");
export const ForumChatReadSchema = z
  .object({ messageId: z.uuid() })
  .strict()
  .openapi("ForumChatRead");

export const SendForumChatMessageSchema = z
  .object({
    /** Made by the client: the same message sent twice is one. */
    clientId: z.uuid(),
    body: z.string().trim().min(1).max(FORUM_CHAT_MESSAGE_MAX),
    /** The version of the rules, when they are accepted with the message. */
    acceptRules: z.int().positive().optional(),
  })
  .strict()
  .openapi("SendForumChatMessage");
export type SendForumChatMessageInput = z.input<typeof SendForumChatMessageSchema>;

/** The latest without either; `cursor`: those before it; `after`: those after it (to catch up). */
export const ForumChatMessagesQuerySchema = z
  .object({
    cursor: z.uuid().optional(),
    after: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine((q) => !(q.cursor && q.after), { message: "cursor and after exclude each other" });
export type ForumChatMessagesQuery = z.output<typeof ForumChatMessagesQuerySchema>;

const at = z.iso.datetime();
export const ForumChatMessageSchema = z
  .object({
    id: z.uuid(),
    at,
    editedAt: at.nullable(),
    /** As a post's: `hidden` by a moderator, `muted` when the reader hides its author. */
    state: z.enum(["shown", "deleted", "hidden", "muted"]),
    hiddenGround: z.enum(FORUM_GROUNDS).nullable(),
    /** Null when deleted or muted, and when hidden for all but its author and the moderators. */
    body: z.string().nullable(),
    /** A name and a club; null when the name is not shown. */
    author: ForumAuthorSchema.nullable(),
    mine: z.boolean(),
  })
  .openapi("ForumChatMessage");
export type ForumChatMessage = z.infer<typeof ForumChatMessageSchema>;
export const ForumChatMessagePageSchema = z
  .object({
    /** In the order they were written, the newest last. */
    items: z.array(ForumChatMessageSchema),
    /** For the ones before (`cursor`), or after (`after`) when the page was asked for so. */
    nextCursor: z.uuid().nullable(),
  })
  .openapi("ForumChatMessagePage");
export type ForumChatMessagePage = z.infer<typeof ForumChatMessagePageSchema>;
