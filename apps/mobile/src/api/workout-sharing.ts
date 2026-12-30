// SPDX-License-Identifier: AGPL-3.0-only
// Sharing one's workouts with a team's leaders (P3.25 part D, ADR 0082).
// One's own choices, comments and tips are cached like the rest of "Min
// träning" and can be read without coverage; a choice needs the network, is
// never put aside to be sent later, and says so. What a leader reads of
// others is the opposite: it is never written to the phone
// (keptOnPhone, query-client.ts), it leaves the memory with the screen, it
// is asked for again each time the screen is shown, and an answer that does
// not come takes away what was there. So what somebody stops sharing is gone
// at the leader's next look, also from this phone.

import type { ApiClient } from "@laganda/api-client";
// The generated types say that no name and no version is ever null; these say which are.
import type {
  CHAT_REPORT_REASONS,
  MyTrainingTipDetail,
  MyTrainingTips,
  PutTrainingShareInput,
  PutWorkoutSharingInput,
  SharedWorkoutDetail,
  SharedWorkoutPage,
  SharedWorkoutView,
  ShareKind,
  TrainingShares,
  TrainingTipPage,
  WorkoutComments,
  WorkoutSharing,
} from "@laganda/shared";
import {
  onlineManager,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef } from "react";

import { PREFETCH_FRESH_MS } from "../state/prefetch.ts";
import { useSession } from "../state/session.tsx";
import { data, type Schemas, useScope } from "./queries.ts";
import { SHARED_WITH_ME } from "./query-client.ts";

export type TrainingShare = TrainingShares["items"][number];
export type SendTip = Schemas["SendTrainingTipRequest"];
export type ReportReason = (typeof CHAT_REPORT_REASONS)[number];

/** At once or not at all: a choice about who reads is never sent hours later. */
export const AT_ONCE = { networkMode: "always", retry: false } as const;

const of = (personId: string | null) => (personId ? { personId } : {});

// --- The person's own choices ------------------------------------------------------------

function sharesQuery(
  api: ApiClient,
  scope: readonly [string | null, string | null],
  personId: string | null,
) {
  return {
    queryKey: ["myTraining", "shares", personId ?? "me", ...scope],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/me/training/shares", { params: { query: of(personId) } }),
      ) as TrainingShares,
  };
}

/** The teams one may share with, what is shared and with whom. Null: one's own. */
export function useTrainingShares(personId: string | null) {
  const { api } = useSession();
  return useQuery(sharesQuery(api, useScope(), personId));
}

/** So that the page about sharing opens at once, also without coverage. */
export function usePrefetchShares(enabled: boolean, personId: string | null) {
  const { api } = useSession();
  const client = useQueryClient();
  const [viewer, viewing] = useScope();
  useEffect(() => {
    if (!enabled || !onlineManager.isOnline()) return;
    void client.prefetchQuery({
      ...sharesQuery(api, [viewer, viewing], personId),
      staleTime: PREFETCH_FRESH_MS,
    });
  }, [api, client, enabled, personId, viewer, viewing]);
}

/** What is chosen about a team, or about one workout and a team. */
// The generated bodies ask for what the server fills in when it is left out.
type ShareBody = Schemas["PutTrainingShareRequest"];
type WorkoutBody = Schemas["PutWorkoutSharingRequest"];

export type ShareChange =
  | {
      groupId: string;
      share: Omit<PutTrainingShareInput, "personId">;
      personId: string;
    }
  | { groupId: string; workoutId: string; sharing: PutWorkoutSharingInput };

export function useChangeSharing() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...AT_ONCE,
    mutationFn: async (change: ShareChange) => {
      if ("share" in change) {
        await api.PUT("/api/v1/me/training/shares/{groupId}", {
          params: { path: { groupId: change.groupId } },
          body: { ...change.share, personId: change.personId } as ShareBody,
        });
      } else {
        await api.PUT("/api/v1/me/workouts/{workoutId}/sharing/{groupId}", {
          params: { path: { workoutId: change.workoutId, groupId: change.groupId } },
          body: change.sharing as WorkoutBody,
        });
      }
      return null;
    },
    // Also after a refusal: something else is true than what the screen shows.
    // Waited for, so that the screen never says the old choice as if it were saved.
    onSettled: () =>
      Promise.all(
        ["shares", "sharing", "comments"].map((what) =>
          client.invalidateQueries({ queryKey: ["myTraining", what] }),
        ),
      ),
  });
}

/** Who gets one workout, team by team. */
export function useWorkoutSharing(workoutId: string) {
  const { api } = useSession();
  return useQuery({
    queryKey: ["myTraining", "sharing", workoutId, ...useScope()],
    queryFn: async (): Promise<WorkoutSharing> =>
      data(
        await api.GET("/api/v1/me/workouts/{workoutId}/sharing", {
          params: { path: { workoutId } },
        }),
      ),
  });
}

/** "Så här ser tränaren det": the leader's own answer for these kinds, before anything is saved. */
export function useAsShared(workoutId: string | null, kinds: readonly ShareKind[]) {
  const { api } = useSession();
  const chosen = kinds.join(",");
  return useQuery({
    queryKey: ["myTraining", "asShared", workoutId, chosen, ...useScope()],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/me/workouts/{workoutId}/as-shared", {
          params: { path: { workoutId: workoutId! }, query: { kinds: chosen } },
        }),
      ) as SharedWorkoutDetail,
    enabled: workoutId !== null,
    staleTime: 0,
    gcTime: 0,
  });
}

// --- Comments on one's own workout ---------------------------------------------------------

export function useWorkoutComments(workoutId: string) {
  const { api } = useSession();
  return useQuery({
    queryKey: ["myTraining", "comments", workoutId, ...useScope()],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/me/workouts/{workoutId}/comments", {
          params: { path: { workoutId } },
        }),
      ) as WorkoutComments,
  });
}

export type CommentChange =
  /** `groupId`: the team that is answered; a leader writes in the team's own address. */
  | { kind: "write"; groupId: string; text: string }
  | { kind: "remove"; commentId: string }
  | { kind: "report"; commentId: string; reason: ReportReason; note: string | null };

/** What the person, or a guardian of a child under 13, does with the comments. */
export function useChangeComments(workoutId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...AT_ONCE,
    mutationFn: async (change: CommentChange) => {
      if (change.kind === "write") {
        await api.POST("/api/v1/me/workouts/{workoutId}/comments", {
          params: { path: { workoutId } },
          body: { groupId: change.groupId, text: change.text },
        });
      } else if (change.kind === "remove") {
        await api.DELETE("/api/v1/me/workouts/{workoutId}/comments/{commentId}", {
          params: { path: { workoutId, commentId: change.commentId } },
        });
      } else {
        await api.POST("/api/v1/me/workouts/{workoutId}/comments/{commentId}/report", {
          params: { path: { workoutId, commentId: change.commentId } },
          body: { reason: change.reason, note: change.note },
        });
      }
      return null;
    },
    onSettled: () => client.invalidateQueries({ queryKey: ["myTraining", "comments", workoutId] }),
  });
}

// --- What a leader gets ----------------------------------------------------------------------

/** Never old, never kept, and no second attempt behind what is shown. */
export const ONLY_NOW = { staleTime: 0, gcTime: 0, retry: false } as const;

/** Asked again when the screen is shown again (the first time, the query asks itself). */
export function useAskAgain(refetch: () => unknown) {
  const shown = useRef(false);
  const ask = useRef(refetch);
  useEffect(() => {
    ask.current = refetch;
  });
  useFocusEffect(
    useCallback(() => {
      if (shown.current) ask.current();
      shown.current = true;
    }, []),
  );
}

/** The workouts shared with the team one leads, newest first; or one person's. */
export function useSharedWorkouts(groupId: string, personId: string | null) {
  const { api } = useSession();
  const scope = useScope();
  const query = useInfiniteQuery({
    queryKey: [SHARED_WITH_ME, groupId, "list", personId ?? "all", ...scope],
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/groups/{groupId}/shared-workouts", {
          params: {
            path: { groupId },
            query: { limit: 30, ...of(personId), ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ) as SharedWorkoutPage,
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    ...ONLY_NOW,
  });
  useAskAgain(() => void query.refetch());
  // Without an answer now, nothing from before.
  return { ...query, data: query.isError ? undefined : query.data };
}

export function useSharedWorkout(groupId: string, workoutId: string) {
  const { api } = useSession();
  const scope = useScope();
  const query = useQuery({
    queryKey: [SHARED_WITH_ME, groupId, "one", workoutId, ...scope],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/groups/{groupId}/shared-workouts/{workoutId}", {
          params: { path: { groupId, workoutId } },
        }),
      ) as SharedWorkoutView,
    ...ONLY_NOW,
  });
  useAskAgain(() => void query.refetch());
  return { ...query, data: query.isError ? undefined : query.data };
}

/** A leader's comment, and "Anmäl" on somebody else's. */
export function useLeaderComments(groupId: string, workoutId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...AT_ONCE,
    gcTime: 0,
    mutationFn: async (change: CommentChange) => {
      if (change.kind === "write") {
        await api.POST("/api/v1/groups/{groupId}/shared-workouts/{workoutId}/comments", {
          params: { path: { groupId, workoutId } },
          body: { text: change.text },
        });
      } else if (change.kind === "report") {
        await api.POST(
          "/api/v1/groups/{groupId}/shared-workouts/{workoutId}/comments/{commentId}/report",
          {
            params: { path: { groupId, workoutId, commentId: change.commentId } },
            body: { reason: change.reason, note: change.note },
          },
        );
      }
      return null;
    },
    onSettled: () =>
      client.invalidateQueries({ queryKey: [SHARED_WITH_ME, groupId, "one", workoutId] }),
  });
}

// --- Tips ----------------------------------------------------------------------------------------

const tipsKey = (personId: string | null) => ["myTraining", "tips", personId ?? "me"] as const;

export const trainingTipsQuery = (
  api: ApiClient,
  scope: readonly [string | null, string | null],
  personId: string | null,
) => ({
  queryKey: [...tipsKey(personId), ...scope],
  queryFn: async () =>
    data(
      await api.GET("/api/v1/me/training/tips", { params: { query: of(personId) } }),
    ) as MyTrainingTips,
});

/** Tips from the leaders of one's teams. Null: one's own. */
export function useTrainingTips(personId: string | null) {
  const { api } = useSession();
  return useQuery(trainingTipsQuery(api, useScope(), personId));
}

/** One tip with what was taken from the training library; from the list at once. */
export function useTrainingTip(tipId: string, personId: string | null) {
  const { api } = useSession();
  const client = useQueryClient();
  return useQuery({
    queryKey: ["myTraining", "tip", tipId, personId ?? "me", ...useScope()],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/me/training/tips/{tipId}", {
          params: { path: { tipId }, query: of(personId) },
        }),
      ) as Omit<MyTrainingTipDetail, "version"> & {
        version: Schemas["TrainingVersion"] | null;
      },
    placeholderData: () => {
      const found = client
        .getQueriesData<Partial<MyTrainingTips>>({ queryKey: tipsKey(personId) })
        .flatMap(([, tips]) => tips?.items ?? [])
        .find((tip) => tip.id === tipId);
      return found && { ...found, version: null };
    },
  });
}

/** "Inte nu": off the list; no leader is told. */
export function useDismissTip(personId: string | null) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...AT_ONCE,
    mutationFn: async (tipId: string) => {
      await api.POST("/api/v1/me/training/tips/{tipId}/dismiss", {
        params: { path: { tipId }, query: of(personId) },
      });
      return null;
    },
    onSettled: () => client.invalidateQueries({ queryKey: tipsKey(personId) }),
  });
}

/** What was sent to the team one leads, and how many did each. */
export function useGroupTips(groupId: string, enabled = true) {
  const { api } = useSession();
  return useInfiniteQuery({
    queryKey: ["groupTips", groupId, ...useScope()],
    enabled,
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/groups/{groupId}/training-tips", {
          params: {
            path: { groupId },
            query: { limit: 20, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ) as TrainingTipPage,
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });
}

export function useChangeGroupTips(groupId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...AT_ONCE,
    mutationFn: async (change: { send: SendTip } | { remove: string }) => {
      if ("send" in change) {
        await api.POST("/api/v1/groups/{groupId}/training-tips", {
          params: { path: { groupId } },
          body: change.send,
        });
      } else {
        await api.DELETE("/api/v1/groups/{groupId}/training-tips/{tipId}", {
          params: { path: { groupId, tipId: change.remove } },
        });
      }
      return null;
    },
    onSettled: () => client.invalidateQueries({ queryKey: ["groupTips", groupId] }),
  });
}
