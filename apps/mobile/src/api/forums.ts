// SPDX-License-Identifier: AGPL-3.0-only
// Forums on any subject (P3.42 part C1, ADR 0104): the list, one of them, and
// what one does there oneself. Threads and posts are those of forum.ts.
// Starting and moderating one is done on the web.
import type { ApiClient } from "@laganda/api-client";
import type { Forum, ForumList, ForumSummary, SubjectForum } from "@laganda/shared";
import {
  type InfiniteData,
  type QueryClient,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { useSession } from "../state/session.tsx";
import { useForum } from "./forum.ts";
import {
  forgetChat,
  forgetForum,
  forgetWhatIsNotMine,
  forgetWritten,
  forumKeys,
  orNone,
  readsChat,
} from "./forum-cache.ts";
import { NOW } from "./public-posts.ts";
import { data } from "./queries.ts";

export type { ForumSummary, SubjectForum };

/** All, or those with the words in their name. A page is null when there are none for one. */
export function useForums(words = "") {
  const { api, personId } = useSession();
  const client = useQueryClient();
  const q = words.trim().length > 1 ? words.trim() : null;
  return useInfiniteQuery({
    queryKey: q ? forumKeys.named(personId, q) : forumKeys.subjects(personId),
    queryFn: async ({ pageParam }): Promise<ForumList | null> => {
      const query = { ...(q ? { q } : {}), ...(pageParam ? { cursor: pageParam } : {}) };
      const page = await orNone(async () =>
        data(await api.GET("/api/v1/forums", { params: { query } })),
      );
      if (!q && !pageParam) forgetWhatIsNotMine(client, personId, page);
      return page;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last?.nextCursor ?? null,
    enabled: personId !== null,
  });
}

/** Whether there are any for the person; never while looking as a child. */
export function useHasForums(): boolean {
  const { viewingAs } = useSession();
  return Boolean(useForums().data?.pages[0]) && viewingAs === null;
}

const subjectQuery = (api: ApiClient, client: QueryClient, me: string | null, forumId: string) =>
  queryOptions({
    queryKey: forumKeys.subject(me, forumId),
    queryFn: async (): Promise<SubjectForum | null> => {
      const before = client.getQueryData<SubjectForum | null>(forumKeys.subject(me, forumId));
      const now = await orNone(async () =>
        data(await api.GET("/api/v1/forums/{forumId}", { params: { path: { forumId } } })),
      );
      if (!now?.reads || (before?.member && !now.member)) forgetWritten(client, me, forumId);
      // The client's types let a moderator be null, which the server never sends.
      const forum = now && { ...now, moderators: now.moderators.filter((m) => m !== null) };
      // Unless one joined the chat while this was asked.
      const joined =
        !readsChat(before) &&
        readsChat(client.getQueryData<SubjectForum | null>(forumKeys.subject(me, forumId)));
      if (!readsChat(forum) && !joined) forgetChat(client, me, forumId);
      return forum;
    },
  });

/** Null: there is no such forum for the person. */
export function useSubjectForum(forumId: string | undefined, enabled = true) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  return useQuery({
    ...subjectQuery(api, client, personId, forumId ?? ""),
    enabled: enabled && personId !== null && forumId !== undefined,
  });
}

/** The forum of a thread: the one about the product, or one on another subject. */
export function useForumOf(forumId: string | undefined): Forum | SubjectForum | undefined {
  const product = useForum().data;
  const isProduct = product?.id === forumId;
  const subject = useSubjectForum(forumId, product !== undefined && !isProduct).data;
  return (isProduct ? product : subject) ?? undefined;
}

export type ForumStep =
  | { kind: "join"; clubId: string }
  | { kind: "takeBack" | "leave" }
  | { kind: "moderate"; accept: boolean }
  | { kind: "decline"; clubId: string; invitationId: string };

/**
 * What one decides about oneself in the forum, or for one's club about its
 * invitation. The answer says whether the forum is still there to look at.
 */
export function useForumStep(forumId: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  const params = { path: { forumId } };
  return useMutation({
    ...NOW,
    mutationFn: async (step: ForumStep): Promise<{ there: boolean; asked: boolean }> => {
      let asked = false;
      if (step.kind === "join") {
        const joined = data(
          await api.PUT("/api/v1/forums/{forumId}/membership", {
            params,
            body: { clubId: step.clubId },
          }),
        );
        asked = joined.result === "asked";
      } else if (step.kind === "moderate") {
        await api.POST("/api/v1/forums/{forumId}/moderators/answer", {
          params,
          body: { accept: step.accept },
        });
      } else if (step.kind === "decline") {
        const { clubId, invitationId } = step;
        await api.POST("/api/v1/clubs/{clubId}/forum-invitations/{invitationId}/decline", {
          params: { path: { clubId, invitationId } },
        });
      } else await api.DELETE("/api/v1/forums/{forumId}/membership", { params });
      if (step.kind === "leave") {
        forgetForum(client, personId, forumId);
        client.setQueryData<InfiniteData<ForumList | null>>(
          forumKeys.subjects(personId),
          (old) =>
            old && {
              ...old,
              pages: old.pages.map(
                (p) => p && { ...p, items: p.items.filter((f) => f.id !== forumId) },
              ),
            },
        );
        return { there: false, asked };
      }
      // It is done, whether or not the forum can be read again just now.
      const now = await client
        .fetchQuery({ ...subjectQuery(api, client, personId, forumId), staleTime: 0 })
        .catch(() => undefined);
      return { there: now !== null, asked };
    },
    onSuccess: (_done, step) => {
      void client.invalidateQueries({ queryKey: forumKeys.subjects(personId) });
      if (step.kind !== "leave") {
        void client.invalidateQueries({ queryKey: forumKeys.threads(personId, forumId) });
      }
    },
    // It may have been closed, or no longer be there.
    onError: () => client.invalidateQueries({ queryKey: forumKeys.subject(personId, forumId) }),
  });
}
