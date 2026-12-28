// SPDX-License-Identifier: AGPL-3.0-only
// Match reports, posts, the queue and the team's page in the app (P3.11 part
// C, ADR 0077). What one writes shows at once from the phone
// (public-posts-outbox.ts); deciding about somebody else's post, and what
// the team shows, needs coverage, since it is about what is there now.

import type { ApiClient } from "@laganda/api-client";
import type { Post, PostList, PublicAppearanceList } from "@laganda/shared";
import {
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { useEffect, useMemo } from "react";

import { dropPicture, keepPicture } from "../cache/account-cache.ts";
import { useSession } from "../state/session.tsx";
import { receiptSize } from "./cash-desk-receipts.ts";
import { messageId } from "./chat-ids.ts";
import {
  EMPTY_POSTS,
  flushPosts,
  groupPostsKey,
  type LocalPosts,
  localPostsKey,
  postKey,
  postState,
  storePost,
  type UnsentPicture,
  type UnsentPost,
  updatePosts,
} from "./public-posts-outbox.ts";
import { data, type Schemas, useEntitlements } from "./queries.ts";

export type { UnsentPicture, UnsentPost } from "./public-posts-outbox.ts";
export { postState } from "./public-posts-outbox.ts";

/** The worker publishes, or says why somebody must look, within a minute: look again soon. */
export const awaitsWorker = (post: Post): boolean =>
  postState(post) === "submitted" ||
  // More are to read it (ADR 0094): the check for them has not been made yet.
  (post.wantedReach != null && post.waitingReason === null) ||
  post.pictures.some((p) => p.status === "processing");
const POLL_MS = 5_000;
const poll = (posts: readonly Post[] | undefined) =>
  posts?.some(awaitsWorker) ? POLL_MS : (false as const);

const nextCursor = (page: PostList) => page.nextCursor;

export const groupPostsQuery = (api: ApiClient, personId: string, groupId: string) => ({
  queryKey: groupPostsKey(personId, groupId),
  queryFn: async ({ pageParam }: { pageParam: string | null }): Promise<PostList> =>
    data(
      await api.GET("/api/v1/groups/{groupId}/public-posts", {
        params: {
          path: { groupId },
          query: { limit: 20, ...(pageParam ? { cursor: pageParam } : {}) },
        },
      }),
    ),
  initialPageParam: null as string | null,
  getNextPageParam: nextCursor,
});

/** Whether the club has public pages: asked before anything else about them. */
export function usePublicPages(clubId: string | undefined): boolean {
  const entitlements = useEntitlements(clubId ?? "", clubId !== undefined);
  return entitlements.data?.features.public_pages === true;
}

/** The team's posts (one's own; all for those who publish), and what one may write there. */
export function useGroupPosts(groupId: string | undefined, enabled = true) {
  const { api, personId, viewingAs } = useSession();
  const me = personId ?? "";
  return useInfiniteQuery({
    ...groupPostsQuery(api, me, groupId ?? ""),
    // One's own, never while the app shows a ward's view.
    enabled: enabled && groupId !== undefined && personId !== null && viewingAs === null,
    refetchInterval: (query) => poll(query.state.data?.pages.flatMap((p) => p.items)),
  });
}

export type PostScope = { groupId: string } | { clubId: string };
const waitingKey = (personId: string, scope: PostScope) =>
  ["publicPosts", "waiting", "groupId" in scope ? scope.groupId : scope.clubId, personId] as const;

/** What waits for somebody who may publish, the oldest first; kept to be read without coverage. */
export function useWaitingPosts(scope: PostScope, enabled = true) {
  const { api, personId, viewingAs } = useSession();
  return useInfiniteQuery({
    queryKey: waitingKey(personId ?? "", scope),
    queryFn: async ({ pageParam }): Promise<PostList> => {
      const query = {
        status: "waiting" as const,
        limit: 20,
        ...(pageParam ? { cursor: pageParam } : {}),
      };
      return "groupId" in scope
        ? data(
            await api.GET("/api/v1/groups/{groupId}/public-posts", {
              params: { path: { groupId: scope.groupId }, query },
            }),
          )
        : data(
            await api.GET("/api/v1/clubs/{clubId}/public-posts", {
              params: { path: { clubId: scope.clubId }, query },
            }),
          );
    },
    initialPageParam: null as string | null,
    getNextPageParam: nextCursor,
    enabled: enabled && personId !== null && viewingAs === null,
  });
}

/** A post as a list on this phone has it: shown before the answer, and without coverage. */
function knownPost(client: QueryClient, postId: string): Post | undefined {
  for (const [, list] of client.getQueriesData<InfiniteData<PostList>>({
    queryKey: ["publicPosts"],
  })) {
    for (const page of list?.pages ?? []) {
      const found = page.items.find((p) => p.id === postId);
      if (found) return found;
    }
  }
  return undefined;
}

export function usePost(postId: string, enabled = true) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  return useQuery({
    queryKey: postKey(personId ?? "", postId),
    queryFn: async (): Promise<Post> =>
      data(await api.GET("/api/v1/public-posts/{postId}", { params: { path: { postId } } })),
    placeholderData: () => knownPost(client, postId),
    enabled: enabled && personId !== null,
    refetchInterval: (query) => poll(query.state.data ? [query.state.data] : undefined),
  });
}

// --- What is written on this phone ------------------------------------------------------

/** A picture as it is sent: a new JPEG of at most 2048 px, without what the camera wrote in it. */
export async function preparePicture(
  uri: string,
  width: number,
  height: number,
): Promise<Pick<UnsentPicture, "id" | "width" | "height" | "size"> | null> {
  const context = ImageManipulator.manipulate(uri);
  const size = receiptSize(width, height);
  if (size.width !== width || size.height !== height) context.resize(size);
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
  const file = new File(saved.uri);
  try {
    const bytes = await file.arrayBuffer();
    const id = messageId();
    return keepPicture(id, bytes) ? { id, ...size, size: bytes.byteLength } : null;
  } finally {
    // Only the encrypted copy is kept: not this one, nor the picker's.
    for (const left of [file, new File(uri)]) {
      if (left.uri.startsWith(Paths.cache.uri) && left.exists) left.delete();
    }
  }
}

/** What a new post is about. */
export type NewPost = Pick<UnsentPost, "id" | "kind" | "activityId"> &
  Partial<Pick<UnsentPost, "title" | "text" | "base">>;

export function useLocalPosts(groupId: string | undefined) {
  const { personId } = useSession();
  const client = useQueryClient();
  const me = personId ?? "";
  const team = groupId ?? "";
  const local =
    useQuery<LocalPosts>({
      queryKey: localPostsKey(me, team),
      queryFn: () => EMPTY_POSTS,
      enabled: false,
    }).data ?? EMPTY_POSTS;
  const vars = useMemo(() => ({ groupId: team, personId: me }), [team, me]);
  useEffect(() => flushPosts(client, vars), [client, vars]);

  /** Written at once, as it is typed; the first change makes the draft. */
  const write = (post: NewPost, change: Partial<UnsentPost>): void =>
    void updatePosts(client, vars, (l) => {
      const old = l.unsent.find((p) => p.id === post.id);
      const next: UnsentPost = {
        title: "",
        text: "",
        body: "",
        pictures: [],
        base: null,
        ready: false,
        tried: false,
        refused: null,
        startedAt: Date.now(),
        ...post,
        ...old,
        ...change,
      };
      return {
        unsent: old ? l.unsent.map((p) => (p === old ? next : p)) : [...l.unsent, next],
      };
    });
  /** Sent in, now or when there is coverage: once. */
  const send = (post: NewPost, as: Pick<UnsentPost, "title" | "text" | "body" | "reach">): void => {
    write(post, { ...as, ready: true, refused: null });
    flushPosts(client, vars);
  };
  /** Back to writing: before anything of it was sent, or when it was refused. */
  const takeBack = (id: string): void =>
    void updatePosts(client, vars, (l) => ({
      unsent: l.unsent.map((p) =>
        p.id === id && (!p.tried || p.refused !== null) ? { ...p, ready: false, refused: null } : p,
      ),
    }));
  /** Beside what is there now: the picture took a while to make. */
  const addPicture = (post: NewPost, picture: UnsentPicture): void => {
    const now = client.getQueryData<LocalPosts>(localPostsKey(me, team));
    const pictures = now?.unsent.find((p) => p.id === post.id)?.pictures ?? [];
    write(post, { pictures: [...pictures, picture] });
  };
  const removePicture = (post: UnsentPost, pictureId: string): void => {
    write(post, { pictures: post.pictures.filter((p) => p.id !== pictureId) });
    dropPicture(pictureId);
  };
  /** Off the phone; what had arrived of a new one is taken away there too. */
  const remove = (post: UnsentPost): void => {
    updatePosts(client, vars, (l) => ({
      unsent: l.unsent.filter((p) => p.id !== post.id),
      deleted: post.tried && post.base === null ? [...l.deleted, post.id] : l.deleted,
    }));
    for (const picture of post.pictures) dropPicture(picture.id);
    flushPosts(client, vars);
  };
  return { posts: local.unsent, write, send, takeBack, addPicture, removePicture, remove };
}
export type LocalPostsStore = ReturnType<typeof useLocalPosts>;

// --- Deciding, with coverage ---------------------------------------------------------------

/** Never kept for later: it is a decision about what the screen shows now. */
export const NOW = { networkMode: "always", retry: false } as const;

export function useStored() {
  const { personId } = useSession();
  const client = useQueryClient();
  return async (post: Post) => {
    await storePost(client, personId ?? "", post);
    await client.invalidateQueries({ queryKey: ["publicPosts"] });
    await client.invalidateQueries({ queryKey: ["blog"] });
  };
}

/** Published, or sent back with what needs to change. The revisions say what was looked at. */
export function useDecidePost(post: Post) {
  const { api } = useSession();
  const client = useQueryClient();
  const stored = useStored();
  return useMutation({
    ...NOW,
    mutationFn: async (
      decision:
        { publish: true; confirmedPictureIds: string[] } | { publish: false; message: string },
    ): Promise<Post> => {
      const params = { path: { postId: post.id } };
      if (!decision.publish) {
        return data(
          await api.POST("/api/v1/public-posts/{postId}/return", {
            params,
            body: { message: decision.message },
          }),
        );
      }
      return data(
        await api.POST("/api/v1/public-posts/{postId}/approve", {
          params,
          body: {
            revision: post.revision,
            pictures: post.pictures.flatMap((p) =>
              p.revision === null ? [] : [{ id: p.id, revision: p.revision }],
            ),
            confirmedPictureIds: decision.confirmedPictureIds,
          },
        }),
      );
    },
    onSuccess: stored,
    // Changed or decided meanwhile: show how it is now.
    onError: () => client.invalidateQueries({ queryKey: ["publicPost"] }),
  });
}

export function useWithdrawPost(postId: string) {
  const { api } = useSession();
  const stored = useStored();
  return useMutation({
    ...NOW,
    mutationFn: async (): Promise<Post> =>
      data(
        await api.POST("/api/v1/public-posts/{postId}/withdraw", { params: { path: { postId } } }),
      ),
    onSuccess: stored,
  });
}

/** Other answers about a picture that is there, faces to hide in it, or without it. */
export function useChangePicture(postId: string) {
  const { api } = useSession();
  const stored = useStored();
  return useMutation({
    ...NOW,
    mutationFn: async ({
      pictureId,
      answers,
    }: {
      pictureId: string;
      answers: Omit<Schemas["PutPostPicture"], "contentType" | "size"> | null;
    }): Promise<Post> => {
      const params = { path: { postId, pictureId } };
      if (!answers) {
        return data(
          await api.DELETE("/api/v1/public-posts/{postId}/pictures/{pictureId}", { params }),
        );
      }
      return data(
        await api.PUT("/api/v1/public-posts/{postId}/pictures/{pictureId}", {
          params,
          body: answers,
        }),
      ).post;
    },
    onSuccess: stored,
  });
}

// --- "Lagets sida" -------------------------------------------------------------------------

export type TeamPage = Schemas["GroupPublicPage"];
const teamPageKey = (groupId: string, personId: string | null) =>
  ["publicPage", groupId, personId] as const;

export function useTeamPage(groupId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: teamPageKey(groupId, personId),
    queryFn: async () =>
      data(
        await api.GET("/api/v1/groups/{groupId}/public-page", { params: { path: { groupId } } }),
      ),
    enabled: personId !== null,
  });
}

/** One tap each: shown at once, and back when the server refuses. */
export function useChangeTeamPage(groupId: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  const key = teamPageKey(groupId, personId);
  return useMutation({
    ...NOW,
    scope: { id: `publicPage-${groupId}` },
    mutationFn: async (change: Schemas["UpdateGroupPublicPage"]) =>
      data(
        await api.PATCH("/api/v1/groups/{groupId}/public-page", {
          params: { path: { groupId } },
          body: change,
        }),
      ),
    onMutate: async (change) => {
      await client.cancelQueries({ queryKey: key });
      const before = client.getQueryData<TeamPage>(key);
      if (before) {
        const { items, ...rest } = change;
        client.setQueryData<TeamPage>(key, {
          ...before,
          ...rest,
          items: items
            ? before.items.map((i) => ({ ...i, on: items.includes(i.key) }))
            : before.items,
        });
      }
      return { before };
    },
    onSuccess: (page) => client.setQueryData(key, page),
    onError: (_error, _change, context) => {
      if (context?.before) client.setQueryData(key, context.before);
    },
  });
}

// --- "Här syns du" ----------------------------------------------------------------------------

const appearancesKey = (personId: string | null) => ["me", personId, "publicAppearances"] as const;

export function useAppearances(enabled: boolean) {
  const { api, personId } = useSession();
  return useInfiniteQuery({
    queryKey: appearancesKey(personId),
    queryFn: async ({ pageParam }): Promise<PublicAppearanceList> =>
      data(
        await api.GET("/api/v1/me/public-appearances", {
          params: { query: { limit: 20, ...(pageParam ? { cursor: pageParam } : {}) } },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: enabled && personId !== null,
  });
}

/** Off the page at once, for oneself or a ward, whatever anyone else thinks of it. */
export function useRemoveAppearance() {
  const { api, personId } = useSession();
  const client = useQueryClient();
  const key = appearancesKey(personId);
  return useMutation({
    ...NOW,
    mutationFn: async (appearanceId: string) => {
      await api.DELETE("/api/v1/me/public-appearances/{appearanceId}", {
        params: { path: { appearanceId } },
      });
    },
    onMutate: async (appearanceId) => {
      await client.cancelQueries({ queryKey: key });
      const before = client.getQueryData<InfiniteData<PublicAppearanceList>>(key);
      if (before) {
        client.setQueryData<InfiniteData<PublicAppearanceList>>(key, {
          ...before,
          pages: before.pages.map((page) => ({
            ...page,
            items: page.items.filter((a) => a.id !== appearanceId),
          })),
        });
      }
      return { before };
    },
    onError: (_error, _id, context) => {
      if (context?.before) client.setQueryData(key, context.before);
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: key });
      void client.invalidateQueries({ queryKey: ["publicPosts"] });
    },
  });
}
