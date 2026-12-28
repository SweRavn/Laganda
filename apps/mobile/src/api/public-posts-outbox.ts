// SPDX-License-Identifier: AGPL-3.0-only
// Match reports and posts before the server has them (P3.11 part C, ADR 0077
// decision 12). What is written is on the phone as it is written: the text
// and the answers about the pictures in the account's encrypted store, the
// pictures beside them (account-cache.ts), never as files. One sender per
// team sends what is ready, in order, when there is coverage: the text, each
// picture and its file, and then "send in"; nothing of it is left on the
// phone afterwards. IDs are made here, so sending again is the same post.
//
// Exactly once also when the app died in the middle: a post that was tried
// before is looked up first. If it has been sent in, it is done; sending the
// text again would undo what whoever approved it has changed. Which rules
// apply (consents, who may publish) is decided when it arrives, by the
// server, never here. Apart from public-posts.ts because the session starts it.

import { type ApiClient, ApiError } from "@laganda/api-client";
import type {
  Post,
  PostList,
  PostReach,
  PublicMask,
  PublicPostKind,
  PublicRecognisable,
} from "@laganda/shared";
import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import { UploadType } from "expo-file-system";

import { dropPicture, keptPicture, keptPictures, keptUnsent } from "../cache/account-cache.ts";
import { temporaryFile } from "./match-notes-outbox.ts";
import { setUnsent } from "./match-unsent.ts";
import { retryDelay, shouldRetry } from "./query-client.ts";
import { data } from "./response.ts";

const POSTS_OUTBOX_KEY = ["publicPostsOutbox"] as const;
const PICTURE_TYPE = "image/jpeg";

/** A picture kept on this phone, with the answers about it. */
export interface UnsentPicture {
  id: string;
  width: number;
  height: number;
  size: number;
  /** "Vem går att känna igen?"; null until it is answered. */
  recognisable: PublicRecognisable | null;
  personIds: string[];
  alt: string;
  /** Faces to hide: the worker takes them out of the picture itself. */
  masks: PublicMask[];
  position: number;
}

export interface UnsentPost {
  id: string;
  kind: Exclude<PublicPostKind, "news">;
  activityId: string | null;
  /**
   * Who is to read it (P3.29, ADR 0094). Left out: as the server has it, and
   * for everyone where it has none: a match report, and what was written
   * before the app could choose.
   */
  reach?: PostReach | undefined;
  title: string;
  /** As it is written: people are `@Name`. */
  text: string;
  /** As it is sent: people are `@{person ID}`. Made when it is sent in. */
  body: string;
  pictures: UnsentPicture[];
  /** The version on the server that the change began from; null: a new post. */
  base: number | null;
  /** Sent in by its writer; until then a draft that stays here. */
  ready: boolean;
  /** Something of it may have arrived. */
  tried: boolean;
  /** Why the server would not have it (its code); it stays here until the writer decides. */
  refused: string | null;
  startedAt: number;
}
export interface LocalPosts {
  unsent: UnsentPost[];
  /** Taken away here after something of it was sent. */
  deleted: string[];
}
export const EMPTY_POSTS: LocalPosts = { unsent: [], deleted: [] };

interface Vars {
  groupId: string;
  personId: string;
}

export const localPostsKey = (personId: string, groupId: string) =>
  ["publicPostsLocal", groupId, personId] as const;
/** One's own, never a ward's view (client.ts). */
export const groupPostsKey = (personId: string, groupId: string) =>
  ["publicPosts", groupId, personId] as const;
export const postKey = (personId: string, postId: string) =>
  ["publicPost", postId, personId] as const;

export const updatePosts = (
  client: QueryClient,
  vars: Vars,
  change: (local: LocalPosts) => Partial<LocalPosts>,
) =>
  setUnsent<LocalPosts>(
    client,
    vars.personId,
    localPostsKey(vars.personId, vars.groupId),
    (old = EMPTY_POSTS) => ({ ...old, ...change(old) }),
  );

/** What waits: the change to a published post, or the post. */
export const postState = (post: Pick<Post, "status" | "pending">) =>
  post.pending?.status ?? post.status;

/** Whether what this phone sent has been sent in, seen from the post on the server. */
export function hasArrived(
  there: Pick<Post, "status" | "pending" | "revision">,
  post: Pick<UnsentPost, "base">,
): boolean {
  const state = postState(there);
  // Sent back: a new post had to arrive first; a change begins from one that was.
  if (state === "returned") return there.revision !== post.base;
  return state !== "draft";
}

/** Never published without what the writer chose to show. */
class LostPicture extends Error {}

/** What the server would refuse again. */
const isFinal = (error: unknown): error is ApiError =>
  error instanceof ApiError && [400, 402, 403, 404, 409].includes(error.status);
/** Why the post stays on the phone, or null: try again later. */
const refusalOf = (error: unknown): string | null => {
  if (error instanceof LostPicture) return "picture_upload_failed";
  if (!isFinal(error)) return null;
  // For the website, where the club does not have it: the writer chooses again.
  if (error.status === 402) return "entitlement-required";
  const detail = error.problem?.detail;
  return detail && /^[a-z0-9_]+$/.test(detail) ? detail : "failed";
};

/** Puts a post the server answered with in the lists that show it. */
export async function storePost(client: QueryClient, personId: string, post: Post): Promise<void> {
  client.setQueryData(postKey(personId, post.id), post);
  if (!post.group) return;
  const key = groupPostsKey(personId, post.group.id);
  // An answer already on its way would undo this.
  await client.cancelQueries({ queryKey: key });
  client.setQueryData<InfiniteData<PostList>>(key, (old) => {
    const first = old?.pages[0];
    if (!old || !first) return old;
    const known = old.pages.some((page) => page.items.some((p) => p.id === post.id));
    const pages = known
      ? old.pages.map((page) => ({
          ...page,
          items: page.items.map((p) => (p.id === post.id ? post : p)),
        }))
      : [{ ...first, items: [post, ...first.items] }, ...old.pages.slice(1)];
    return { ...old, pages };
  });
}

async function sendPicture(api: ApiClient, postId: string, picture: UnsentPicture): Promise<void> {
  const params = { path: { postId, pictureId: picture.id } };
  const { upload } = data(
    await api.PUT("/api/v1/public-posts/{postId}/pictures/{pictureId}", {
      params,
      body: {
        contentType: PICTURE_TYPE,
        size: picture.size,
        alt: picture.alt,
        recognisable: picture.recognisable,
        personIds: picture.personIds,
        masks: picture.masks,
        position: picture.position,
      },
    }),
  );
  // The file is there already: this is a repeat.
  if (!upload) return;
  const bytes = keptPicture(picture.id);
  if (!bytes) throw new LostPicture();
  const file = temporaryFile(`${picture.id}.jpg`, bytes);
  try {
    const put = await file
      .createUploadTask(upload.url, {
        httpMethod: "PUT",
        uploadType: UploadType.BINARY_CONTENT,
        headers: { "content-type": upload.headers["content-type"] ?? PICTURE_TYPE },
        sessionType: "foreground",
      })
      .uploadAsync();
    if (put.status < 200 || put.status >= 300) throw new Error(`upload failed: ${put.status}`);
  } finally {
    if (file.exists) file.delete();
  }
  await api.POST("/api/v1/public-posts/{postId}/pictures/{pictureId}/uploaded", { params });
}

/** The post on the server; null: nothing of it has arrived. */
async function lookUp(api: ApiClient, postId: string): Promise<Post | null> {
  try {
    return data(await api.GET("/api/v1/public-posts/{postId}", { params: { path: { postId } } }));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

async function sendPost(api: ApiClient, vars: Vars, post: UnsentPost): Promise<Post> {
  const path = { postId: post.id };
  if (post.tried) {
    const there = await lookUp(api, post.id);
    if (there && hasArrived(there, post)) return there;
  }
  await api.PUT("/api/v1/groups/{groupId}/public-posts/{postId}", {
    params: { path: { ...path, groupId: vars.groupId } },
    body: {
      kind: post.kind,
      title: post.title,
      body: post.body,
      activityId: post.activityId,
      announcementId: null,
      ...(post.reach ? { reach: post.reach } : {}),
    },
  });
  for (const picture of post.pictures) await sendPicture(api, post.id, picture);
  return data(
    await api.POST("/api/v1/public-posts/{postId}/submit", {
      params: { path },
      body: { pictures: [] },
    }),
  );
}

/** Sends the team's posts until nothing that is ready waits. */
export async function sendPosts(client: QueryClient, api: ApiClient, vars: Vars): Promise<void> {
  const { groupId, personId } = vars;
  const local = () =>
    client.getQueryData<LocalPosts>(localPostsKey(personId, groupId)) ?? EMPTY_POSTS;
  const patch = (id: string, change: Partial<UnsentPost>) =>
    updatePosts(client, vars, (l) => ({
      unsent: l.unsent.map((p) => (p.id === id ? { ...p, ...change } : p)),
    }));
  for (;;) {
    const [gone] = local().deleted;
    if (gone !== undefined) {
      try {
        await api.POST("/api/v1/public-posts/{postId}/withdraw", {
          params: { path: { postId: gone } },
        });
      } catch (error) {
        if (!isFinal(error)) throw error;
      }
      updatePosts(client, vars, (l) => ({ deleted: l.deleted.filter((id) => id !== gone) }));
      void client.invalidateQueries({ queryKey: groupPostsKey(personId, groupId) });
      continue;
    }
    const post = local().unsent.find((p) => p.ready && p.refused === null);
    if (!post) return;
    // On the disk before anything is sent: after a crash the server is asked first.
    if (!post.tried) patch(post.id, { tried: true });
    try {
      const stored = await sendPost(api, vars, post);
      await storePost(client, personId, stored);
      // Shown from the server before the row here goes; then its pictures, of
      // which a crash between leaves only bytes, dropped at the next start.
      updatePosts(client, vars, (l) => ({ unsent: l.unsent.filter((p) => p.id !== post.id) }));
      for (const picture of post.pictures) dropPicture(picture.id);
      void client.invalidateQueries({ queryKey: groupPostsKey(personId, groupId) });
      void client.invalidateQueries({ queryKey: ["blog"] });
    } catch (error) {
      const refused = refusalOf(error);
      if (refused === null) throw error;
      patch(post.id, { refused });
    }
  }
}

/** Registered before the persisted cache is restored, as the outbox (outbox.ts). */
export function registerPublicPosts(client: QueryClient, api: ApiClient): void {
  client.setQueryDefaults(["publicPostsLocal"], {
    gcTime: Number.POSITIVE_INFINITY,
    staleTime: Number.POSITIVE_INFINITY,
  });
  client.setMutationDefaults(POSTS_OUTBOX_KEY, {
    mutationFn: (vars: Vars) => sendPosts(client, api, vars),
    scope: { id: "publicPosts" },
    retry: (count, error) => (error instanceof ApiError ? shouldRetry(count, error) : count < 10),
    retryDelay,
  });
}

/** Starts a sender unless one runs, which also takes what is added meanwhile. */
export function flushPosts(client: QueryClient, vars: Vars): void {
  const local = client.getQueryData<LocalPosts>(localPostsKey(vars.personId, vars.groupId));
  const waits = local?.unsent.some((p) => p.ready && p.refused === null);
  if (!local || (!waits && local.deleted.length === 0)) return;
  const mutations = client.getMutationCache();
  const sending = mutations.find<unknown, Error, Vars>({
    mutationKey: POSTS_OUTBOX_KEY,
    status: "pending",
    predicate: (m) => (m.state.variables as Vars | undefined)?.groupId === vars.groupId,
  });
  if (sending) return;
  mutations
    .build<unknown, Error, Vars, unknown>(
      client,
      client.defaultMutationOptions({ mutationKey: POSTS_OUTBOX_KEY }),
    )
    .execute(vars)
    .catch(() => undefined);
}

/** Every team with something unsent (after a restart, and when coming online). */
export function flushAllPosts(client: QueryClient, personId: string): void {
  for (const query of client.getQueryCache().findAll({ queryKey: ["publicPostsLocal"] })) {
    const [, groupId, owner] = query.queryKey as [string, string, string];
    if (owner === personId) flushPosts(client, { groupId, personId });
  }
}

/**
 * Pictures whose post is gone (sent, or taken away, just before the app
 * died): at the start only, by what is on the disk and not by what has been
 * read so far.
 */
export function clearPostPictures(): void {
  const wanted = new Set(
    keptUnsent().flatMap(({ key, data: local }) =>
      key[0] === "publicPostsLocal"
        ? ((local ?? EMPTY_POSTS) as LocalPosts).unsent.flatMap((p) => p.pictures.map((x) => x.id))
        : [],
    ),
  );
  for (const id of keptPictures()) if (!wanted.has(id)) dropPicture(id);
}
