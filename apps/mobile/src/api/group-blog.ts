// SPDX-License-Identifier: AGPL-3.0-only
// The blog in the app (P3.29 part D, ADR 0094): a group's and the club's
// posts, and one of them, as those they are for read them. Shown from the
// phone at once. The server decides at every reading whom a post is for, so
// an answer of "not found" is shown instead of what the phone still has.
// Who reads a post is changed with coverage only: it is about what is there now.
import { type ApiClient, ApiError } from "@laganda/api-client";
import {
  type ClubPostList,
  type GroupPostList,
  type Post,
  type PostReach,
  type PublicReportReason,
  type ReadPost,
  type ReadPostSummary,
} from "@laganda/shared";
import {
  type InfiniteData,
  onlineManager,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";

import { hasFeature } from "../state/client-info.ts";
import { useSession } from "../state/session.tsx";
import { NOW, useStored } from "./public-posts.ts";
import { data, useClientInfo, useScope } from "./queries.ts";

type Scope = readonly [string | null, string];

const groupBlogKey = (groupId: string, scope: Scope) =>
  ["blog", "group", groupId, ...scope] as const;

/** A server from before the blog has nothing to ask for. */
export const useHasBlog = (): boolean => hasFeature(useClientInfo().data, "posts.reach");

/** Not for the caller (any more): what the phone has of it is not shown either. */
export const isGone = (error: unknown): boolean =>
  error instanceof ApiError && (error.status === 403 || error.status === 404);

/** The group's posts that are for the caller, newest first. */
export function useGroupBlog(groupId: string) {
  const { api, personId } = useSession();
  const enabled = useHasBlog();
  return useInfiniteQuery({
    queryKey: groupBlogKey(groupId, useScope()),
    queryFn: async ({ pageParam }): Promise<GroupPostList> =>
      data(
        await api.GET("/api/v1/groups/{groupId}/posts", {
          params: {
            path: { groupId },
            query: { limit: 20, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: enabled && personId !== null,
  });
}

export function useClubBlog(clubId: string) {
  const { api, personId } = useSession();
  const enabled = useHasBlog();
  return useInfiniteQuery({
    queryKey: ["blog", "club", clubId, ...useScope()],
    queryFn: async ({ pageParam }): Promise<ClubPostList> =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/posts", {
          params: {
            path: { clubId },
            query: { limit: 20, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: enabled && personId !== null,
  });
}

const readPostQuery = (api: ApiClient, scope: Scope, postId: string) => ({
  queryKey: ["blogPost", postId, ...scope] as const,
  queryFn: async (): Promise<ReadPost> =>
    data(await api.GET("/api/v1/posts/{postId}", { params: { path: { postId } } })),
});

/** A post's row in a list on this phone: its title stands there before the answer. */
export function knownRow(client: QueryClient, postId: string): ReadPostSummary | undefined {
  return client
    .getQueriesData<InfiniteData<ClubPostList>>({ queryKey: ["blog"] })
    .flatMap(([, list]) => list?.pages ?? [])
    .flatMap((page) => page.items)
    .find((p) => p.id === postId);
}

export function useReadPost(postId: string) {
  const { api, personId } = useSession();
  return useQuery({ ...readPostQuery(api, useScope(), postId), enabled: personId !== null });
}

const PREFETCH_POSTS = 3;
/** The newest are what one opens next: they are there at the tap, and without coverage. */
export function usePrefetchPosts(posts: readonly ReadPostSummary[]): void {
  const client = useQueryClient();
  const { api } = useSession();
  const [personId, viewing] = useScope();
  const ids = posts
    .slice(0, PREFETCH_POSTS)
    .map((p) => p.id)
    .join(",");
  useEffect(() => {
    if (!ids || !personId || !onlineManager.isOnline()) return;
    for (const id of ids.split(",")) {
      void client.prefetchQuery({
        ...readPostQuery(api, [personId, viewing], id),
        staleTime: 10 * 60_000,
      });
    }
  }, [api, client, ids, personId, viewing]);
}

/** Something the caller has not looked at yet, as the group's tab on the web says it. */
export function hasNew(list: GroupPostList | undefined, me: string | null): boolean {
  const newest = list?.items[0];
  if (!newest || newest.author?.id === me) return false;
  return !list.lastSeenAt || Date.parse(list.lastSeenAt) < Date.parse(newest.publishedAt);
}

function useChangeList(groupId: string) {
  const client = useQueryClient();
  const key = groupBlogKey(groupId, useScope());
  return async (change: Partial<GroupPostList>) => {
    await client.cancelQueries({ queryKey: key });
    const before = client.getQueryData<InfiniteData<GroupPostList>>(key);
    client.setQueryData<InfiniteData<GroupPostList>>(
      key,
      (old) => old && { ...old, pages: old.pages.map((page) => ({ ...page, ...change })) },
    );
    return () => client.setQueryData(key, before);
  };
}

/** Looked at: nothing there is new now. Never while the app shows a ward's view. */
export function useMarkPostsSeen(groupId: string) {
  const { api } = useSession();
  const changeList = useChangeList(groupId);
  return useMutation({
    mutationFn: () =>
      api.POST("/api/v1/groups/{groupId}/posts/seen", { params: { path: { groupId } } }),
    onSuccess: () => changeList({ lastSeenAt: new Date().toISOString() }),
  });
}

/** To be told about new posts: shown at once, and back when the server refuses. */
export function useSetPostNotices(groupId: string) {
  const { api } = useSession();
  const changeList = useChangeList(groupId);
  return useMutation({
    ...NOW,
    mutationFn: (notify: boolean) =>
      api.PUT("/api/v1/groups/{groupId}/posts/notices", {
        params: { path: { groupId } },
        body: { notify },
      }),
    onMutate: async (notify) => ({ back: await changeList({ notify }) }),
    onError: (_error, _notify, context) => context?.back(),
  });
}

export function useReportPost(postId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...NOW,
    mutationFn: async (report: {
      reason: PublicReportReason;
      pictureId: string | null;
      message: string | null;
    }) =>
      data(
        await api.POST("/api/v1/posts/{postId}/reports", {
          params: { path: { postId } },
          body: report,
        }),
      ),
    // A picture may be hidden now.
    onSuccess: () => client.invalidateQueries({ queryKey: ["blogPost", postId] }),
  });
}

/** Who reads a published post from now on; what the screen shows goes with it. */
export function useChangeReach(post: Post) {
  const { api } = useSession();
  const client = useQueryClient();
  const stored = useStored();
  return useMutation({
    ...NOW,
    mutationFn: async (reach: PostReach): Promise<Post> =>
      data(
        await api.PUT("/api/v1/posts/{postId}/reach", {
          params: { path: { postId: post.id } },
          body: {
            reach,
            revision: post.revision,
            pictures: post.pictures.flatMap((p) =>
              p.revision === null ? [] : [{ id: p.id, revision: p.revision }],
            ),
          },
        }),
      ),
    onSuccess: async (changed) => {
      await stored(changed);
      await client.invalidateQueries({ queryKey: ["blogPost", post.id] });
    },
    // Changed meanwhile: show how it is now.
    onError: () => client.invalidateQueries({ queryKey: ["publicPost"] }),
  });
}
