// SPDX-License-Identifier: AGPL-3.0-only
// A message in the chat for a forum's members (P3.42 part C2, ADR 0104) on its
// way out of the outbox (outbox.ts). Its `clientId` is chosen here, so what was
// written without coverage can be sent twice and is there once. One that the
// server refuses keeps its words and its `clientId`, to be tried again.
import type { ApiClient } from "@laganda/api-client";
import { ApiError } from "@laganda/api-client";
import type { ForumChatMessage, SubjectForum } from "@laganda/shared";
import type { QueryClient } from "@tanstack/react-query";

import { keptWrites } from "../cache/account-cache.ts";
import { forgetChat, forumKeys, type KeptForumChat } from "./forum-cache.ts";

export interface ForumChatWrite {
  kind: "forumChatMessage";
  /** Whose phone it is, as in the keys of what is kept. */
  me: string;
  forumId: string;
  message: {
    clientId: string;
    body: string;
    /** The version of the rules, when they are accepted with it. */
    acceptRules?: number;
  };
}
type Sent = ForumChatWrite & { key: string; madeAt: string };

/** One's own words that did not arrive, until they are sent or thrown away. */
export interface RefusedChatMessage {
  /** The write's, by which the outbox tells of it too. */
  key: string;
  clientId: string;
  body: string;
  /** Why (translated with joinErrors), or "failed". */
  code: string;
}

export async function sendForumChatMessage(
  api: ApiClient,
  { forumId, message, key }: Sent,
): Promise<unknown> {
  const sent = await api.POST("/api/v1/forums/{forumId}/chat/messages", {
    params: { path: { forumId } },
    headers: { "idempotency-key": key },
    body: message,
  });
  return sent.data;
}

/** Changes what the phone has; how old it is stays as it was. Nothing when it has none. */
export function changeKeptChat(
  client: QueryClient,
  me: string,
  forumId: string,
  to: (chat: KeptForumChat) => KeptForumChat,
): void {
  const queryKey = forumKeys.chat(me, forumId);
  const updatedAt = client.getQueryState(queryKey)?.dataUpdatedAt;
  client.setQueryData<KeptForumChat | null>(
    queryKey,
    (chat) => chat && to(chat),
    updatedAt ? { updatedAt } : {},
  );
}

/** With these messages, each once and in the order they were written (their IDs are). */
export function withMessages(
  items: readonly ForumChatMessage[],
  more: readonly ForumChatMessage[],
): ForumChatMessage[] {
  const byId = new Map([...items, ...more].map((m) => [m.id, m]));
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

export function sentForumChatMessage(client: QueryClient, write: Sent, answer: unknown): void {
  const { me, forumId, message } = write;
  changeKeptChat(client, me, forumId, (chat) => ({
    ...chat,
    items: withMessages(chat.items, [answer as ForumChatMessage]),
  }));
  if (message.acceptRules === undefined) return;
  client.setQueryData<SubjectForum | null>(
    forumKeys.subject(me, forumId),
    (forum) => forum && { ...forum, rulesAccepted: true },
  );
  // The rules are one's own in every forum.
  void client.invalidateQueries({ queryKey: forumKeys.own(me) });
  void client.invalidateQueries({ queryKey: [forumKeys.own(me)[0], "subject", me] });
}

export function keepRefusedChatMessage(
  client: QueryClient,
  { me, forumId, message, key }: Sent,
  error: unknown,
  code: string,
): void {
  // The forum is not there for one any more.
  if (error instanceof ApiError && error.status === 404) forgetChat(client, me, forumId);
  // Forgotten meanwhile, with the rest of the chat.
  if (!(keptWrites() as Partial<Sent>[]).some((write) => write.key === key)) return;
  const { clientId, body } = message;
  client.setQueryData<RefusedChatMessage[]>(forumKeys.chatRefused(me, forumId), (list = []) => [
    ...list.filter((m) => m.clientId !== clientId),
    { key, clientId, body, code },
  ]);
}

export function settledForumChatMessage(
  client: QueryClient,
  { me, forumId }: Sent,
  error: unknown,
): void {
  // It may be closed, turned off or not one's own any more; the forum says.
  if (error) void client.invalidateQueries({ queryKey: forumKeys.subject(me, forumId) });
}
