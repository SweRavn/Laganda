// SPDX-License-Identifier: AGPL-3.0-only
// Friends in "Min träning" (P3.25 part E, ADR 0082; docs/dpia-my-training.md,
// section 14). One's own list of friends and what they get is cached like the
// rest and read without coverage. What friends show and write is not: never
// written to the phone, never fetched beforehand, gone from the memory with
// the screen, asked for again each time it is shown, and taken away by an
// answer that does not come. So is what a guardian reads for a child. Every
// change is sent at once or not at all.

import type { ApiClient } from "@laganda/api-client";
import type {
  FriendChoice,
  FriendShareScope,
  FriendWorkoutPage,
  FriendWorkoutView,
  MyFriendCommentPage,
  TrainingFriendCandidatePage,
  TrainingFriendCode,
  TrainingFriendPerson,
  TrainingFriends,
  WorkoutFriends,
} from "@laganda/shared";
import {
  onlineManager,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";

import { PREFETCH_FRESH_MS } from "../state/prefetch.ts";
import { useSession } from "../state/session.tsx";
import { friendGone } from "./programme-outbox.ts";
import { data, useMe, useScope } from "./queries.ts";
import { TRAINING_FRIENDS } from "./query-client.ts";
import { AT_ONCE, ONLY_NOW, type ReportReason, useAskAgain } from "./workout-sharing.ts";

type Scope = readonly [string | null, string | null];
const of = (personId: string | null) => (personId ? { personId } : {});
/** What is sent holds words, names and codes: forgotten with the screen. */
export const SENT = { ...AT_ONCE, gcTime: 0 } as const;

/** Whether whoever runs the server has friends turned on; undefined until it is known. */
export const useFriendsOn = (): boolean | undefined => {
  const me = useMe();
  return me.data && me.data.trainingFriends === true;
};

/** Waited for, so that no screen says the old state as if it were the new. */
export const readFriendsAgain = (client: QueryClient) =>
  Promise.all([
    client.invalidateQueries({ queryKey: ["myTraining", "friends"] }),
    client.invalidateQueries({ queryKey: [TRAINING_FRIENDS] }),
  ]);

/** Without an answer now, nothing from before. */
export const onlyNow = <T extends { isError: boolean; data: unknown }>(query: T) => ({
  ...query,
  data: (query.isError ? undefined : query.data) as T["data"] | undefined,
});

// --- The friends ----------------------------------------------------------------------------------

function friendsQuery(api: ApiClient, scope: Scope, personId: string | null) {
  const own = personId === null && scope[1] === "self";
  return {
    // Only one's own is kept on the phone (keptOnPhone).
    queryKey: [own ? "myTraining" : TRAINING_FRIENDS, "friends", personId ?? "me", ...scope],
    queryFn: async () =>
      data<TrainingFriends>(
        await api.GET("/api/v1/me/training/friends", { params: { query: of(personId) } }),
      ),
    ...(own ? {} : { gcTime: 0, retry: false }),
  };
}

/** The friends, the open questions and what they all get. Null: one's own. */
export function useTrainingFriends(personId: string | null, enabled = true) {
  const { api } = useSession();
  return useQuery({ ...friendsQuery(api, useScope(), personId), enabled, staleTime: 0 });
}

/** So that one's own list opens at once, also without coverage. */
export function usePrefetchFriends(enabled: boolean) {
  const { api } = useSession();
  const client = useQueryClient();
  const [viewer, viewing] = useScope();
  useEffect(() => {
    if (!enabled || viewing !== "self" || !onlineManager.isOnline()) return;
    void client.prefetchQuery({
      ...friendsQuery(api, [viewer, viewing], null),
      staleTime: PREFETCH_FRESH_MS,
    });
  }, [api, client, enabled, viewer, viewing]);
}

export type FriendsChange =
  | { kind: "sharing"; sharing: { scope: FriendShareScope; textVersion: number; timeZone: string } }
  | { kind: "withdraw" }
  | { kind: "ask"; personId: string }
  | { kind: "answer"; questionId: string; accept: boolean }
  /** A friendship, or a question of one's own. */
  | { kind: "end"; personId: string };

/** What one does with one's friends. For a question: `asked`, or `friends` when both had asked. */
export function useChangeFriends() {
  const { api, personId: me } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...SENT,
    mutationFn: async (change: FriendsChange): Promise<string | null> => {
      switch (change.kind) {
        case "sharing":
          await api.PUT("/api/v1/me/training/friends/sharing", { body: change.sharing });
          return null;
        case "withdraw":
          await api.DELETE("/api/v1/me/training/friends/sharing");
          return null;
        case "ask":
          return data(
            await api.POST("/api/v1/me/training/friends/questions", {
              body: { personId: change.personId },
            }),
          ).status;
        case "answer":
          await api.POST("/api/v1/me/training/friends/questions/{questionId}/answer", {
            params: { path: { questionId: change.questionId } },
            body: { accept: change.accept },
          });
          return null;
        case "end":
          await api.DELETE("/api/v1/me/training/friends/{personId}", {
            params: { path: { personId: change.personId } },
          });
          return null;
      }
    },
    onSuccess: (_done, change) => {
      // The copies of what they gave stay, without the name, the pictures and the films.
      if (change.kind === "end") friendGone(client, me ?? "", change.personId);
      if (change.kind === "withdraw") friendGone(client, me ?? "", null);
    },
    onSettled: () => readFriendsAgain(client),
  });
}

/** Those in a team of mine whom I may ask. */
export function useFriendCandidates(groupId: string | null) {
  const { api } = useSession();
  const scope = useScope();
  const query = useInfiniteQuery({
    queryKey: [TRAINING_FRIENDS, "candidates", groupId, ...scope],
    enabled: groupId !== null,
    queryFn: async ({ pageParam }) =>
      data<TrainingFriendCandidatePage>(
        await api.GET("/api/v1/groups/{groupId}/training-friends/candidates", {
          params: {
            path: { groupId: groupId! },
            query: { limit: 50, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    ...ONLY_NOW,
  });
  return onlyNow(query);
}

// --- A code -----------------------------------------------------------------------------------------

/** The answer has the code, once: it lives as long as the screen that asked for it. */
export function useMakeFriendCode() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...SENT,
    mutationFn: async () =>
      data<TrainingFriendCode>(await api.POST("/api/v1/me/training/friends/code")),
    onSettled: () => readFriendsAgain(client),
  });
}

/** Friends with whoever showed the code; only then is it known who that is. */
export function useUseFriendCode() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...SENT,
    mutationFn: async (code: string) =>
      data<TrainingFriendPerson>(
        await api.POST("/api/v1/me/training/friends/code/use", { body: { code } }),
      ),
    onSettled: () => readFriendsAgain(client),
  });
}

// --- What friends show --------------------------------------------------------------------------------

/** What friends show, newest first; or one friend's. `personId`: read for a child. */
export function useFriendFeed(personId: string | null, friendId: string | null) {
  const { api } = useSession();
  const scope = useScope();
  const query = useInfiniteQuery({
    queryKey: [TRAINING_FRIENDS, "feed", personId ?? "me", friendId ?? "all", ...scope],
    queryFn: async ({ pageParam }) =>
      data<FriendWorkoutPage>(
        await api.GET("/api/v1/me/training/friends/feed", {
          params: {
            query: {
              limit: 30,
              ...of(personId),
              ...(friendId ? { friendId } : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    ...ONLY_NOW,
  });
  useAskAgain(() => void query.refetch());
  return onlyNow(query);
}

/** `workoutId`: the ID that friends have it by (FriendWorkout.id). */
export function useFriendWorkout(workoutId: string, personId: string | null) {
  const { api } = useSession();
  const scope = useScope();
  const query = useQuery({
    queryKey: [TRAINING_FRIENDS, "workout", workoutId, personId ?? "me", ...scope],
    queryFn: async () =>
      data<FriendWorkoutView>(
        await api.GET("/api/v1/friend-workouts/{workoutId}", {
          params: { path: { workoutId }, query: of(personId) },
        }),
      ),
    ...ONLY_NOW,
  });
  useAskAgain(() => void query.refetch());
  return onlyNow(query);
}

export type FriendCommentChange =
  /** `friendId`: whom one answers on one's own workout. */
  | { kind: "write"; friendId: string; text: string }
  | { kind: "remove"; commentId: string }
  | { kind: "report"; commentId: string; reason: ReportReason; note: string | null };

/** "Heja!", and what one writes to a friend about their workout. */
export function useChangeFriendWorkout(workoutId: string, personId: string | null) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...SENT,
    mutationFn: async (change: FriendCommentChange | { kind: "cheer"; on: boolean }) => {
      const params = { path: { workoutId } };
      if (change.kind === "cheer") {
        await (change.on
          ? api.PUT("/api/v1/friend-workouts/{workoutId}/cheer", { params })
          : api.DELETE("/api/v1/friend-workouts/{workoutId}/cheer", { params }));
      } else if (change.kind === "write") {
        await api.POST("/api/v1/friend-workouts/{workoutId}/comments", {
          params,
          body: { text: change.text },
        });
      } else if (change.kind === "remove") {
        await api.DELETE("/api/v1/me/training/friends/comments/{commentId}", {
          params: { path: { commentId: change.commentId } },
        });
      } else {
        await api.POST("/api/v1/friend-workouts/{workoutId}/comments/{commentId}/report", {
          params: { path: { workoutId, commentId: change.commentId }, query: of(personId) },
          body: { reason: change.reason, note: change.note },
        });
      }
      return null;
    },
    onSettled: () => client.invalidateQueries({ queryKey: [TRAINING_FRIENDS] }),
  });
}

// --- One's own workout, as the friends have it --------------------------------------------------------

/** Whether friends get it, who has said "Heja!" and what each has written. */
export function useWorkoutFriends(workoutId: string, enabled: boolean) {
  const { api } = useSession();
  const scope = useScope();
  const query = useQuery({
    queryKey: [TRAINING_FRIENDS, "own", workoutId, ...scope],
    enabled,
    queryFn: async () =>
      data<WorkoutFriends>(
        await api.GET("/api/v1/me/workouts/{workoutId}/friends", {
          params: { path: { workoutId } },
        }),
      ),
    ...ONLY_NOW,
  });
  // refetch() asks also when the query is not enabled.
  useAskAgain(() => (enabled ? void query.refetch() : undefined));
  return onlyNow(query);
}

export function useChangeWorkoutFriends(workoutId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...SENT,
    mutationFn: async (
      change: FriendCommentChange | { kind: "choose"; choice: FriendChoice | "default" },
    ) => {
      if (change.kind === "choose") {
        await api.PUT("/api/v1/me/workouts/{workoutId}/friends", {
          params: { path: { workoutId } },
          body: { choice: change.choice },
        });
      } else if (change.kind === "write") {
        await api.POST("/api/v1/me/workouts/{workoutId}/friends/comments", {
          params: { path: { workoutId } },
          body: { friendId: change.friendId, text: change.text },
        });
      } else if (change.kind === "remove") {
        await api.DELETE("/api/v1/me/workouts/{workoutId}/friends/comments/{commentId}", {
          params: { path: { workoutId, commentId: change.commentId } },
        });
      } else {
        await api.POST("/api/v1/me/workouts/{workoutId}/friends/comments/{commentId}/report", {
          params: { path: { workoutId, commentId: change.commentId } },
          body: { reason: change.reason, note: change.note },
        });
      }
      return null;
    },
    onSettled: () => client.invalidateQueries({ queryKey: [TRAINING_FRIENDS] }),
  });
}

// --- What one has written -------------------------------------------------------------------------------

export function useMyFriendComments() {
  const { api } = useSession();
  const scope = useScope();
  const query = useInfiniteQuery({
    queryKey: [TRAINING_FRIENDS, "written", ...scope],
    queryFn: async ({ pageParam }) =>
      data<MyFriendCommentPage>(
        await api.GET("/api/v1/me/training/friends/comments", {
          params: { query: { limit: 30, ...(pageParam ? { cursor: pageParam } : {}) } },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    ...ONLY_NOW,
  });
  return onlyNow(query);
}

export function useDeleteMyFriendComment() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...SENT,
    mutationFn: async (commentId: string) => {
      await api.DELETE("/api/v1/me/training/friends/comments/{commentId}", {
        params: { path: { commentId } },
      });
      return null;
    },
    onSettled: () => client.invalidateQueries({ queryKey: [TRAINING_FRIENDS] }),
  });
}
