// SPDX-License-Identifier: AGPL-3.0-only
// The forum about the product (P3.42 part B, ADR 0104): the list, a search and
// a thread with its answers, kept on the phone like the rest. What one writes
// is a draft on the phone until the server has it, with an ID made here: sent
// again after an answer that never came, it is still one post. Always one's
// own: nobody writes or reads for a child.

import { type ApiClient, ApiError } from "@laganda/api-client";
import {
  type Forum,
  FORUM_RULES_VERSION,
  type ForumGround,
  type ForumPost,
  type ForumThread,
  type ForumThreadSummary,
} from "@laganda/shared";
import {
  type InfiniteData,
  infiniteQueryOptions,
  onlineManager,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import { useCallback, useEffect, useRef, useState } from "react";

import { dropForumDraft, keepForumDraft, keptForumDraft } from "../cache/account-cache.ts";
import { useSession } from "../state/session.tsx";
import { NOW } from "./public-posts.ts";
import { data } from "./queries.ts";

export type { Forum, ForumPost, ForumThread, ForumThreadSummary };
export type ForumKind = ForumThreadSummary["kind"];

const FORUM = "forum";
const threadKey = (me: string | null, threadId: string) => [FORUM, "thread", me, threadId] as const;

/** Whether there is one for the person (docs/dpia-forum.md): never while looking as a child. */
export function useHasForum(): boolean {
  const { viewingAs } = useSession();
  const forum = useForum();
  // What the phone has stands until the server says that there is none for one.
  const none = forum.error instanceof ApiError && forum.error.status === 404;
  return Boolean(forum.data) && !none && viewingAs === null;
}

export function useForum() {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: [FORUM, "own", personId],
    queryFn: async () => data(await api.GET("/api/v1/me/forums")),
    select: (answer) => answer.items[0] ?? null,
    enabled: personId !== null,
  });
}

/** The wishes with the most votes first, the others by the latest post. */
export function useForumThreads(forumId: string | undefined, kind: ForumKind | null) {
  const { api, personId } = useSession();
  return useInfiniteQuery({
    queryKey: [FORUM, "threads", personId, forumId, kind],
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/forums/{forumId}/threads", {
          params: {
            path: { forumId: forumId! },
            query: {
              ...(kind ? { kind } : {}),
              ...(kind === "wish" ? { sort: "votes" as const } : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: personId !== null && forumId !== undefined,
  });
}

/** Threads with the words, or like the question that is being written (`alike`). */
export function useForumSearch(forumId: string | undefined, words: string, alike = false) {
  const { api, personId } = useSession();
  const q = words.trim();
  return useQuery({
    queryKey: [FORUM, "search", personId, forumId, alike, q],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/forums/{forumId}/search", {
          params: {
            path: { forumId: forumId! },
            query: { q, ...(alike ? { alike: "1" as const, limit: 5 } : {}) },
          },
        }),
      ),
    gcTime: 5 * 60_000,
    enabled: personId !== null && forumId !== undefined && q.length > 1,
  });
}

const threadQuery = (api: ApiClient, me: string | null, threadId: string) =>
  infiniteQueryOptions({
    queryKey: threadKey(me, threadId),
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/forum-threads/{threadId}", {
          params: { path: { threadId }, query: pageParam ? { cursor: pageParam } : {} },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
export function useForumThread(threadId: string) {
  const { api, personId } = useSession();
  return useInfiniteQuery({
    ...threadQuery(api, personId, threadId),
    enabled: personId !== null,
  });
}

const PREFETCH_THREADS = 3;
/** The first of the list are what one opens next: there at the tap, and without coverage. */
export function usePrefetchThreads(threads: readonly ForumThreadSummary[]): void {
  const client = useQueryClient();
  const { api, personId } = useSession();
  const ids = threads
    .slice(0, PREFETCH_THREADS)
    .map((t) => t.id)
    .join(",");
  useEffect(() => {
    if (!ids || !personId || !onlineManager.isOnline()) return;
    for (const id of ids.split(",")) {
      void client.prefetchInfiniteQuery({
        ...threadQuery(api, personId, id),
        staleTime: 10 * 60_000,
      });
    }
  }, [api, client, ids, personId]);
}

const readAgain = (client: QueryClient) => client.invalidateQueries({ queryKey: [FORUM] });

/** The number changes at the tap; the server's answer follows. */
export function useForumVote(threadId: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  const key = threadKey(personId, threadId);
  return useMutation({
    ...NOW,
    mutationFn: async (voted: boolean) => {
      const params = { params: { path: { threadId } } };
      if (voted) await api.PUT("/api/v1/forum-threads/{threadId}/vote", params);
      else await api.DELETE("/api/v1/forum-threads/{threadId}/vote", params);
    },
    onMutate: async (voted) => {
      await client.cancelQueries({ queryKey: key });
      const before = client.getQueryData<InfiniteData<ForumThread>>(key);
      client.setQueryData<InfiniteData<ForumThread>>(
        key,
        (old) =>
          old && {
            ...old,
            pages: old.pages.map((p) => ({
              ...p,
              voted,
              votes: p.votes + (p.voted === voted ? 0 : voted ? 1 : -1),
            })),
          },
      );
      return before;
    },
    onError: (_error, _voted, before) => client.setQueryData(key, before),
    onSettled: () => readAgain(client),
  });
}

export type PostAction =
  | { kind: "helped"; postId: string | null }
  | { kind: "report"; postId: string; ground: ForumGround }
  | { kind: "hideAuthor"; postId: string };

/** What the reader does with a post in the thread. */
export function useForumPostAction(threadId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...NOW,
    mutationFn: async (action: PostAction) => {
      if (action.kind === "helped") {
        await api.PUT("/api/v1/forum-threads/{threadId}/helped", {
          params: { path: { threadId } },
          body: { postId: action.postId },
        });
        return;
      }
      const params = { path: { postId: action.postId } };
      if (action.kind === "report") {
        await api.POST("/api/v1/forum-posts/{postId}/reports", {
          params,
          body: { ground: action.ground, body: null },
        });
      } else await api.PUT("/api/v1/forum-posts/{postId}/hidden-author", { params });
    },
    onSuccess: () => readAgain(client),
  });
}

// --- What is being written ------------------------------------------------------------------

export interface ForumDraft {
  clientId: string;
  kind: "question" | "wish";
  title: string;
  body: string;
  clubId: string | null;
  accepts: boolean;
  /** The text that may have arrived although no answer came. */
  tried: { title: string; body: string } | null;
}
const empty = (): ForumDraft => ({
  ...{ clientId: randomUUID(), kind: "question", title: "", body: "" },
  ...{ clubId: null, accepts: false, tried: null },
});

/** Of a new thread (`new`), or of an answer in the thread with this ID. */
export function useForumDraft(key: string) {
  const [draft, setDraft] = useState(() => (keptForumDraft(key) as ForumDraft | null) ?? empty());
  // Written at once, not when the screen is next drawn: it may be closed by then.
  const latest = useRef(draft);
  const change = useCallback(
    (to: Partial<ForumDraft>) => {
      latest.current = { ...latest.current, ...to };
      keepForumDraft(key, latest.current);
      setDraft(latest.current);
    },
    [key],
  );
  const clear = useCallback(() => {
    dropForumDraft(key);
    latest.current = empty();
    setDraft(latest.current);
  }, [key]);
  return { draft, change, clear };
}

/** A refusal is an answer: the text did not arrive. */
const refused = (error: unknown) =>
  error instanceof ApiError && error.status >= 400 && error.status < 500;

/** Sends the draft: a new thread in the forum, or an answer in the thread. */
export function useSendForumDraft(
  forum: Forum,
  { draft, change, clear }: ReturnType<typeof useForumDraft>,
  threadId?: string,
) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...NOW,
    mutationFn: async (): Promise<{ threadId: string }> => {
      const { clientId, kind, tried } = draft;
      const [title, text] = [draft.title.trim(), draft.body.trim()];
      const written = {
        clientId,
        clubId: draft.clubId ?? forum.clubs[0]!.id,
        body: text,
        pictures: [],
        ...(forum.rulesAccepted ? {} : { acceptRules: FORUM_RULES_VERSION }),
      };
      change({ tried: tried ?? { title, body: text } });
      const sent = data(
        threadId
          ? await api.POST("/api/v1/forum-threads/{threadId}/posts", {
              params: { path: { threadId } },
              body: written,
            })
          : await api.POST("/api/v1/forums/{forumId}/threads", {
              params: { path: { forumId: forum.id } },
              body: { ...written, kind, title },
            }),
      );
      // The first try may have arrived, and the text been changed since.
      if (tried && (tried.body !== text || (!threadId && tried.title !== title))) {
        await api.PATCH("/api/v1/forum-posts/{postId}", {
          params: { path: { postId: sent.id } },
          body: { body: text, pictures: [], ...(threadId ? {} : { title }) },
        });
      }
      return sent;
    },
    onSuccess: () => {
      clear();
      return readAgain(client);
    },
    onError: (error) => {
      // Unless an earlier try may have.
      if (refused(error) && draft.tried === null) change({ tried: null });
      // The rules may be new, or the forum closed.
      void client.invalidateQueries({ queryKey: [FORUM, "own"] });
    },
  });
}
