// SPDX-License-Identifier: AGPL-3.0-only
// What the phone keeps of the forums (P3.42), and how it goes: nothing about a
// forum on another subject is left when one has left it, been taken away, or
// has no such forums any more (docs/dpia-forum.md). The forum about the
// product is its own: everybody who has one reads it.
import { ApiError } from "@laganda/api-client";
import type {
  Forum,
  ForumChatMessage,
  ForumList,
  ForumThread,
  SubjectForum,
} from "@laganda/shared";
import type { InfiniteData, Query, QueryClient } from "@tanstack/react-query";

import { dropForumDraft, dropForumDrafts, dropWrite, keptWrites } from "../cache/account-cache.ts";
import { OUTBOX_KEY } from "./attendance-outbox.ts";

export const FORUM = "forum";
type Me = string | null;

export const forumKeys = {
  own: (me: Me) => [FORUM, "own", me] as const,
  thread: (me: Me, threadId: string) => [FORUM, "thread", me, threadId] as const,
  /** All forums on other subjects; those with a name are a search, and not kept. */
  subjects: (me: Me) => [FORUM, "subjects", me] as const,
  named: (me: Me, q: string) => [FORUM, "search", me, "forums", q] as const,
  subject: (me: Me, forumId: string | undefined) => [FORUM, "subject", me, forumId] as const,
  threads: (me: Me, forumId: string | undefined) => [FORUM, "threads", me, forumId] as const,
  /** The chat for its members (part C2): a KeptForumChat. */
  chat: (me: Me, forumId: string) => [FORUM, "chat", me, forumId] as const,
  /** One's own messages there that the server refused: RefusedChatMessage[]. */
  chatRefused: (me: Me, forumId: string) => [FORUM, "chatRefused", me, forumId] as const,
};

/** What the phone has of a forum's chat, without gaps, the newest last. */
export interface KeptForumChat {
  items: ForumChatMessage[];
  /** For those before; null: there are none. */
  older: string | null;
}
/** Where the message that is being written there is on the phone. */
export const chatDraftKey = (forumId: string) => `chat:${forumId}`;
export const readsChat = (forum: SubjectForum | null | undefined): boolean =>
  Boolean(forum?.chat?.on && forum.chat.joined);

/** Null where the server says that there is none for the person. */
export async function orNone<T>(ask: () => Promise<T>): Promise<T | null> {
  try {
    return await ask();
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/** What stands in the place of pages that are gone, and is not kept on the phone. */
const NO_PAGES = { pages: [null], pageParams: [null] };

/** Which forum an answer is about; undefined: none, or it has not come. */
function forumOf({ queryKey, state }: Query): string | undefined {
  const [, part, , id] = queryKey as (string | undefined)[];
  if (part === "thread") {
    return (state.data as InfiniteData<ForumThread | null> | undefined)?.pages[0]?.forumId;
  }
  return part === "subject" ||
    part === "threads" ||
    part === "chat" ||
    part === "chatRefused" ||
    (part === "search" && id !== "forums")
    ? id
    : undefined;
}

/** What a screen that shows it is left with; none of it is kept on the phone. */
const nothingOf = (part: unknown) =>
  part === "subject" || part === "chat"
    ? null
    : part === "chatRefused"
      ? []
      : part === "search"
        ? { items: [], nextCursor: null }
        : NO_PAGES;

function forgetQuery(client: QueryClient, query: Query): void {
  if (query.getObserversCount() === 0) {
    client.getQueryCache().remove(query);
    return;
  }
  // A screen shows it: it shows that it is gone, until it is opened again.
  void query.cancel({ revert: true });
  query.setData(nothingOf(query.queryKey[1]));
  query.invalidate();
}

/** Messages to the chats that wait for coverage. */
function dropWaiting(client: QueryClient, which: (forumId: string) => boolean): void {
  const isOne = (write: unknown): write is { key: string } => {
    const { kind, forumId } = (write ?? {}) as { kind?: string; forumId?: string };
    return kind === "forumChatMessage" && forumId !== undefined && which(forumId);
  };
  const mutations = client.getMutationCache();
  for (const mutation of mutations.findAll({ mutationKey: OUTBOX_KEY, status: "pending" })) {
    if (isOne(mutation.state.variables)) mutations.remove(mutation);
  }
  for (const write of keptWrites()) if (isOne(write)) dropWrite(write.key);
}

/** `whole`: what the forum is, too, and not only what is written there. */
function forget(
  client: QueryClient,
  me: Me,
  which: (forumId: string) => boolean,
  whole: boolean,
): void {
  for (const query of client.getQueryCache().findAll({ queryKey: [FORUM] })) {
    const [, part, whose] = query.queryKey;
    if (whose !== me || (part === "subject" && !whole)) continue;
    const forumId = forumOf(query);
    const looking = query.getObserversCount() > 0;
    // A thread on its way may be of this forum: it is asked for again when opened.
    const coming = part === "thread" && query.state.data === undefined && !looking;
    if (!coming && (forumId === undefined || !which(forumId))) continue;
    forgetQuery(client, query);
  }
  dropForumDrafts(which);
  dropWaiting(client, which);
}

/** One is not in the chat any more, or it is turned off: what is written there, and by oneself. */
export function forgetChat(client: QueryClient, me: Me, forumId: string): void {
  for (const queryKey of [forumKeys.chat(me, forumId), forumKeys.chatRefused(me, forumId)]) {
    const query = client.getQueryCache().find({ queryKey });
    if (query) forgetQuery(client, query);
  }
  dropForumDraft(chatDraftKey(forumId));
  dropWaiting(client, (id) => id === forumId);
}

export const forgetForum = (client: QueryClient, me: Me, forumId: string): void =>
  forget(client, me, (id) => id === forumId, true);
/** One no longer reads it, but may see what it is. */
export const forgetWritten = (client: QueryClient, me: Me, forumId: string): void =>
  forget(client, me, (id) => id === forumId, false);

/** What the list says that one is not in any more, also what happened while the phone was away. */
export function forgetWhatIsNotMine(client: QueryClient, me: Me, list: ForumList | null): void {
  if (!list) {
    const product = client.getQueryData<{ items: Forum[] }>(forumKeys.own(me))?.items[0]?.id;
    forget(client, me, (id) => id !== product, true);
    return;
  }
  // One's own come first: all of them are here when something else is, or nothing more.
  if (list.nextCursor !== null && list.items.every((f) => f.place === "own")) return;
  const mine = new Set(list.items.filter((f) => f.member).map((f) => f.id));
  for (const [, forum] of client.getQueriesData<SubjectForum | null>({
    queryKey: [FORUM, "subject", me],
  })) {
    if (forum?.member && !mine.has(forum.id)) forgetForum(client, me, forum.id);
  }
}
