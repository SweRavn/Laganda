// SPDX-License-Identifier: AGPL-3.0-only
// The chat for a forum's members (P3.42 part C2, ADR 0104, docs/dpia-forum.md
// section 10). What was read is on the phone, encrypted, and goes when one
// leaves the chat or the forum, no longer reads it or signs out
// (forum-cache.ts). While the chat is on the screen its messages come live:
// events carry IDs, and what they are about is asked for. Always one's own:
// nobody reads or writes for a child. Nothing here says who is in it.
import { type ApiClient, ApiError } from "@laganda/api-client";
import type { ForumChatMessagePage, RealtimeServerEvent, SubjectForum } from "@laganda/shared";
import {
  onlineManager,
  type QueryClient,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import { useSession } from "../state/session.tsx";
import { forgetChat, forumKeys, type KeptForumChat, readsChat } from "./forum-cache.ts";
import { changeKeptChat, type RefusedChatMessage, withMessages } from "./forum-chat-outbox.ts";
import { NOW } from "./public-posts.ts";
import { data } from "./queries.ts";
import { useRealtime } from "./realtime.ts";

const PAGE = 50;
const PAGE_MAX = 100;
/** So many are left on the phone when the chat is closed. */
const KEPT = 200;

type Place = { cursor: string } | { after: string } | Record<string, never>;

/** Null: one does not read the chat (any more), and nothing of it is left. */
async function ask(
  api: ApiClient,
  client: QueryClient,
  me: string,
  forumId: string,
  place: Place,
  limit = PAGE,
): Promise<ForumChatMessagePage | null> {
  try {
    return data(
      await api.GET("/api/v1/forums/{forumId}/chat/messages", {
        params: { path: { forumId }, query: { ...place, limit } },
      }),
    );
  } catch (error) {
    if (!(error instanceof ApiError) || (error.status !== 403 && error.status !== 404)) throw error;
    forgetChat(client, me, forumId);
    // The forum says why.
    void client.invalidateQueries({ queryKey: forumKeys.subject(me, forumId) });
    return null;
  }
}

/**
 * The latest, and as far back as the phone has: what has been changed, hidden
 * or taken back since is so here too, and there is never a gap.
 */
const chatQuery = (api: ApiClient, client: QueryClient, me: string, forumId: string) =>
  queryOptions({
    queryKey: forumKeys.chat(me, forumId),
    queryFn: async (): Promise<KeptForumChat | null> => {
      const kept = () => client.getQueryData<KeptForumChat | null>(forumKeys.chat(me, forumId));
      const before = kept()?.items ?? [];
      let items: KeptForumChat["items"] = [];
      let older: string | null = null;
      do {
        const page = await ask(
          api,
          client,
          me,
          forumId,
          older ? { cursor: older } : {},
          before.length > PAGE ? PAGE_MAX : PAGE,
        );
        if (!page) return null;
        items = [...page.items, ...items];
        older = page.nextCursor;
      } while (older && items.length < before.length);
      // What came live while this was asked for.
      const newest = items.at(-1)?.id ?? "";
      const known = new Set(before.map((m) => m.id));
      const since = (kept()?.items ?? []).filter((m) => m.id > newest && !known.has(m.id));
      return { items: [...items, ...since], older };
    },
  });

/** On the screen, and the app in the foreground. */
function useShown(): boolean {
  const [focused, setFocused] = useState(false);
  const [away, setAway] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  useEffect(() => {
    const app = AppState.addEventListener("change", (state) => setAway(state !== "active"));
    return () => app.remove();
  }, []);
  return focused && !away;
}

/** The messages, live while they are on the screen. `onClosed`: one reads them no longer. */
export function useForumChat(forumId: string, onClosed: () => void) {
  const { api, personId } = useSession();
  const me = personId ?? "";
  const client = useQueryClient();
  const shown = useShown();
  const query = useQuery({ ...chatQuery(api, client, me, forumId), enabled: personId !== null });
  const again = query.refetch;

  /** Those after this message, in the place of what the phone has after it. */
  const since = useCallback(
    async (after: string, limit = PAGE_MAX) => {
      const page = await ask(api, client, me, forumId, { after }, limit);
      if (!page) return null;
      const last = page.items.at(-1)?.id ?? after;
      changeKeptChat(client, me, forumId, (chat) => ({
        ...chat,
        items: withMessages(
          chat.items.filter((m) => m.id <= after || m.id > last),
          page.items,
        ),
      }));
      return { last, more: page.nextCursor !== null };
    },
    [api, client, forumId, me],
  );
  const items = useCallback(
    () => client.getQueryData<KeptForumChat | null>(forumKeys.chat(me, forumId))?.items ?? [],
    [client, forumId, me],
  );
  /** This new message, or what was written since the phone last read; `anew`: after a gap. */
  const catchUp = useCallback(
    async ({ messageId, anew = false }: { messageId?: string; anew?: boolean }) => {
      // The first answer is waited for: it may be from before.
      if (client.getQueryData(forumKeys.chat(me, forumId)) === undefined) await again();
      const have = items();
      if (messageId && have.some((m) => m.id === messageId)) return;
      const from = messageId
        ? have.findLast((m) => m.id < messageId)
        : // The latest are read again too: they may have been changed in the gap.
          have.at(anew ? -PAGE : -1);
      const got = from && (await since(from.id));
      if (got === null) return;
      // Many more than a page: from the latest and backwards instead.
      const newest = have.at(-1)?.id ?? "";
      if (!got || (got.more && got.last >= newest)) await again();
    },
    [again, client, forumId, items, me, since],
  );
  /** One that has been changed, hidden or taken back; there is no address for one message. */
  const readOne = useCallback(
    async (messageId: string) => {
      const have = items();
      const at = have.findIndex((m) => m.id === messageId);
      if (at < 0) return;
      const before = have[at - 1];
      const got = before && (await since(before.id, 1));
      if (got === undefined || (got && got.last !== messageId)) await again();
    },
    [again, items, since],
  );

  // One thing at a time, so that an older answer never comes last.
  const queue = useRef(Promise.resolve());
  const next = useCallback(
    (act: () => Promise<unknown>) => {
      queue.current = queue.current.then(act).then(
        () => undefined,
        // Without coverage: read again when there is.
        () => client.invalidateQueries({ queryKey: forumKeys.chat(me, forumId) }),
      );
    },
    [client, forumId, me],
  );
  const opened = useRef(false);
  const { connected, send } = useRealtime((event: RealtimeServerEvent) => {
    if (!("forumId" in event) || event.forumId !== forumId) return;
    if (event.type === "forum_chat.opened") {
      const anew = opened.current;
      opened.current = true;
      next(() => catchUp({ anew }));
    }
    if (event.type === "forum_chat.message.created")
      next(() => catchUp({ messageId: event.messageId }));
    if (event.type === "forum_chat.message.updated") next(() => readOne(event.messageId));
    if (event.type === "forum_chat.closed") {
      forgetChat(client, me, forumId);
      onClosed();
    }
  });
  useEffect(() => {
    if (!connected || !shown) return;
    send({ type: "forum_chat.open", forumId });
    return () => send({ type: "forum_chat.close" });
  }, [connected, forumId, send, shown]);

  // Not all that somebody has scrolled through.
  useEffect(
    () => () =>
      changeKeptChat(client, me, forumId, (chat) => {
        const kept = chat.items.slice(-KEPT);
        return kept.length === chat.items.length
          ? chat
          : { items: kept, older: kept[0]?.id ?? null };
      }),
    [client, forumId, me],
  );

  const older = useMutation({
    ...NOW,
    mutationFn: async (cursor: string) => {
      const page = await ask(api, client, me, forumId, { cursor });
      if (!page) return;
      changeKeptChat(client, me, forumId, (chat) =>
        chat.older === cursor
          ? { items: withMessages(page.items, chat.items), older: page.nextCursor }
          : chat,
      );
    },
  });
  const cursor = query.data?.older ?? null;
  return {
    query,
    connected,
    shown,
    /** Reads this message again after one's own change. */
    readOne: (messageId: string) => next(() => readOne(messageId)),
    readingOlder: older.isPending,
    readOlder: () => {
      if (cursor && !older.isPending && onlineManager.isOnline()) older.mutate(cursor);
    },
  };
}

/** There at the tap, and without coverage. */
export function usePrefetchForumChat(forum: SubjectForum | null | undefined): void {
  const { api, personId } = useSession();
  const client = useQueryClient();
  const forumId = readsChat(forum) ? forum?.id : undefined;
  useEffect(() => {
    if (!forumId || !personId || !onlineManager.isOnline()) return;
    void client.prefetchQuery({ ...chatQuery(api, client, personId, forumId), staleTime: 60_000 });
  }, [api, client, forumId, personId]);
}

type Chat = NonNullable<SubjectForum["chat"]>;
const changeChat = (
  client: QueryClient,
  me: string | null,
  forumId: string,
  to: (chat: Chat, forum: SubjectForum) => Partial<Chat>,
): void => {
  const queryKey = forumKeys.subject(me, forumId);
  // The rest of the forum is as old as it was.
  const updatedAt = client.getQueryState(queryKey)?.dataUpdatedAt;
  client.setQueryData<SubjectForum | null>(
    queryKey,
    (forum) =>
      forum?.chat ? { ...forum, chat: { ...forum.chat, ...to(forum.chat, forum) } } : forum,
    updatedAt ? { updatedAt } : {},
  );
};

/** Tells the server how far one has read, and nobody else is told. */
export function useReadForumChat(
  forumId: string,
  newest: { id: string; mine: boolean } | undefined,
  active: boolean,
): void {
  const { api, personId } = useSession();
  const client = useQueryClient();
  const marked = useRef<string | null>(null);
  const id = newest?.id;
  const mine = newest?.mine;
  useEffect(() => {
    if (!active || !id || marked.current === id) return;
    marked.current = id;
    const read = () => changeChat(client, personId, forumId, () => ({ unread: false }));
    // Whoever writes has read what was there.
    if (mine) return read();
    api
      .PUT("/api/v1/forums/{forumId}/chat/read", {
        params: { path: { forumId } },
        body: { messageId: id },
      })
      .then(read, () => {
        marked.current = null;
      });
  }, [active, api, client, forumId, id, mine, personId]);
}

export type ForumChatStep = { kind: "join" } | { kind: "leave" } | { kind: "notices"; on: boolean };

/** One's own place in the chat. Nobody is told. */
export function useForumChatStep(forumId: string) {
  const { api, personId: me } = useSession();
  const client = useQueryClient();
  const queryKey = forumKeys.subject(me, forumId);
  const params = { path: { forumId } };
  return useMutation({
    ...NOW,
    mutationFn: async (step: ForumChatStep) => {
      if (step.kind === "join")
        await api.PUT("/api/v1/forums/{forumId}/chat/membership", { params });
      else if (step.kind === "leave")
        await api.DELETE("/api/v1/forums/{forumId}/chat/membership", { params });
      else
        await api.PUT("/api/v1/forums/{forumId}/chat/notices", { params, body: { on: step.on } });
      // An answer that is on its way says how it was before.
      await client.cancelQueries({ queryKey });
      changeChat(client, me, forumId, (_chat, forum) =>
        step.kind === "join"
          ? { joined: true, unread: false, notices: false, stop: forum.stop }
          : step.kind === "leave"
            ? { joined: false, unread: false, notices: false, stop: "not_in_chat" }
            : { notices: step.on },
      );
      if (step.kind === "leave") forgetChat(client, me, forumId);
    },
    // Not waited for: it is done.
    onSettled: () => void client.invalidateQueries({ queryKey }),
  });
}

export type ForumChatMessageAction =
  { kind: "change"; messageId: string; body: string } | { kind: "remove"; messageId: string };

/** One's own message is changed or taken back, at any time; needs a connection. */
export function useOwnForumChatMessage() {
  const { api } = useSession();
  return useMutation({
    ...NOW,
    mutationFn: async (action: ForumChatMessageAction) => {
      const params = { path: { postId: action.messageId } };
      if (action.kind === "remove") await api.DELETE("/api/v1/forum-posts/{postId}", { params });
      else
        await api.PATCH("/api/v1/forum-posts/{postId}", {
          params,
          body: { body: action.body, pictures: [] },
        });
    },
  });
}

/** One's own words that the server refused. */
export function useRefusedChatMessages(forumId: string) {
  const { personId } = useSession();
  const client = useQueryClient();
  const queryKey = forumKeys.chatRefused(personId, forumId);
  const { data: refused } = useQuery<RefusedChatMessage[]>({
    queryKey,
    // Nothing to fetch, as the outbox's own list of what was refused.
    enabled: false,
    staleTime: Number.POSITIVE_INFINITY,
    initialData: [],
    initialDataUpdatedAt: 0,
  });
  const forget = (clientId: string) =>
    client.setQueryData<RefusedChatMessage[]>(queryKey, (list = []) =>
      list.filter((m) => m.clientId !== clientId),
    );
  return { refused, forget };
}
