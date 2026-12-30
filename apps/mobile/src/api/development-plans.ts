// SPDX-License-Identifier: AGPL-3.0-only
// Plans for one person's development (P3.41 part A, ADR 0103,
// docs/dpia-development-plan.md). The plan read last can be read without
// coverage, for as long as the login; the one before it is not kept. A 404 is
// the normal "not here": it is an answer (null), so that nothing of the plan
// is left on the phone either. A follow-up and a message go through the
// outbox (development-outbox.ts); every other choice needs the network, is never sent
// later, and says so. A leader's draft is on the server only.

import { type ApiClient, ApiError } from "@laganda/api-client";
// The generated types say that no name is ever null; these say which are.
import {
  type ConsentToDevelopmentPlanInput,
  type DevelopmentConversation,
  type DevelopmentDraft,
  type DevelopmentFollowupPage,
  type DevelopmentGoalChoices,
  type DevelopmentPlan,
  type DevelopmentTemplates,
  isFullGuardianshipKind,
  type MyDevelopmentPlans,
  type PersonSummary,
  type PutDevelopmentGoalStatusInput,
  type ReportDevelopmentMessageInput,
  type SentDevelopmentOffers,
  type StartDevelopmentPlanInput,
  type TeamDevelopmentPlans,
  type WriteDevelopmentGoalInput,
} from "@laganda/shared";
import {
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";

import { sharePlanCopy } from "../cache/plan-copies.ts";
import { useSession } from "../state/session.tsx";
import {
  DEVELOPMENT,
  type RefusedFollowup,
  refusedKey,
  refusedMessageKey,
} from "./development-outbox.ts";
import { data, type Schemas, type Scope, useMe, useMyWards, useScope } from "./queries.ts";

/** At once or not at all: who reads, and what is agreed, is never decided hours later. */
const AT_ONCE = { networkMode: "always", retry: false } as const;
/** Asked each time it is opened; what is there already is shown meanwhile. */
const ASKED_AGAIN = { staleTime: 0 } as const;

/** The answer, or null where there is nothing for the caller. */
async function here<T>(answer: () => Promise<{ data?: unknown }>): Promise<T | null> {
  try {
    return data(await answer()) as T;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

// --- What the phone keeps ---------------------------------------------------------------------

const partsOf = ["followups", "conversation", "exercise", "draft", "templates", "choices"] as const;
const refusals = ["refused", "refusedMessage"] as const;
const planOf = (key: readonly unknown[]) => (key[0] === DEVELOPMENT ? key[2] : undefined);
const isPart = (key: readonly unknown[]) =>
  (partsOf as readonly unknown[]).includes(key[1]) && planOf(key) !== undefined;

/** The plan is not there for the caller any more: neither is anything of it. */
function forgetPlan(client: QueryClient, planId: string): void {
  client.setQueriesData({ queryKey: [DEVELOPMENT, "plan", planId] }, null);
  client.removeQueries({
    predicate: ({ queryKey }) =>
      planOf(queryKey) === planId &&
      (isPart(queryKey) || (refusals as readonly unknown[]).includes(queryKey[1])),
  });
}

/** Only the plan read last is kept; one that is on the screen stays. */
function keepOnly(client: QueryClient, planId: string): void {
  client.removeQueries({
    predicate: (query) =>
      (query.queryKey[1] === "plan" || isPart(query.queryKey)) &&
      planOf(query.queryKey) !== undefined &&
      planOf(query.queryKey) !== planId &&
      !query.isActive(),
  });
}

// --- One's own, and one's children's -----------------------------------------------------------

/** `personId` null: oneself, or the child one is viewing as. */
const mineQuery = (api: ApiClient, scope: Scope, personId: string | null) => ({
  queryKey: [DEVELOPMENT, "mine", personId ?? "me", ...scope] as const,
  queryFn: () =>
    here<MyDevelopmentPlans>(() =>
      api.GET("/api/v1/me/development-plans", {
        params: { query: personId ? { personId } : {} },
      }),
    ),
});

/** One person's, for the page of their plan: the teams to choose, and who says yes. */
export function useDevelopmentOf(plan: DevelopmentPlan | null) {
  const { api, viewingAs } = useSession();
  const ask = plan?.as === "guardian" && !viewingAs ? plan.person.id : null;
  const query = useQuery({
    ...mineQuery(api, useScope(), ask),
    enabled: plan !== null && plan.as !== "leader",
  });
  return query.data ?? null;
}

export interface DevelopmentOf {
  person: PersonSummary;
  self: boolean;
  mine: MyDevelopmentPlans;
}

/**
 * Oneself and one's children, those with something to show: nothing is said
 * about the others. Asks nothing where the server does not have plans.
 */
export function useMyDevelopment() {
  const { api, viewingAs, personId: me } = useSession();
  const [viewer, viewing] = useScope();
  const self = useMe().data;
  const wards = (useMyWards().data?.wards ?? []).filter((w) => isFullGuardianshipKind(w.kind));
  const on = me !== null && self?.developmentPlans === true;
  const people = !self
    ? []
    : viewingAs
      ? wards.filter((w) => w.person.id === viewingAs).map((w) => ({ person: w.person, ask: null }))
      : [
          { person: self.person, ask: null },
          ...wards.map((w) => ({ person: w.person, ask: w.person.id })),
        ];
  const asked = useQueries({
    queries: people.map(({ ask }) => ({ ...mineQuery(api, [viewer, viewing], ask), enabled: on })),
  });
  const items = asked.flatMap(({ data: mine }, i): DevelopmentOf[] =>
    mine && mine.items.length > 0
      ? [{ person: people[i]!.person, self: mine.as === "person", mine }]
      : [],
  );
  return {
    items,
    pending: self === undefined || asked.some((q) => q.isPending && on),
    error: asked.find((q) => q.isError && !q.data)?.error ?? null,
    updatedAt: Math.min(...asked.map((q) => q.dataUpdatedAt).filter((at) => at > 0)),
    refetching: asked.some((q) => q.isRefetching),
    refetch: () => {
      if (on) for (const query of asked) void query.refetch();
    },
  };
}

export type StartPlan = StartDevelopmentPlanInput;

/** The yes that starts a plan, and a no to an offer. */
export function useAnswerOffer() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...AT_ONCE,
    mutationFn: async (answer: { start: StartPlan } | { decline: string }) => {
      if ("decline" in answer) {
        await api.POST("/api/v1/me/development-plan-offers/{offerId}/decline", {
          params: { path: { offerId: answer.decline } },
        });
        return null;
      }
      const started = await api.POST("/api/v1/me/development-plans", {
        body: answer.start as Schemas["StartDevelopmentPlanRequest"],
      });
      return data(started).id;
    },
    // Also after a refusal: something else is true than what the screen shows.
    onSettled: () => client.invalidateQueries({ queryKey: [DEVELOPMENT] }),
  });
}

// --- One plan ------------------------------------------------------------------------------------

export function useDevelopmentPlan(planId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useQuery({
    queryKey: [DEVELOPMENT, "plan", planId, ...useScope()],
    queryFn: async () => {
      const plan = await here<DevelopmentPlan>(() =>
        api.GET("/api/v1/development-plans/{planId}", { params: { path: { planId } } }),
      );
      if (plan) keepOnly(client, planId);
      else forgetPlan(client, planId);
      return plan;
    },
    ...ASKED_AGAIN,
  });
}

/** How it goes, newest first. */
export function useFollowups(planId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useInfiniteQuery({
    queryKey: [DEVELOPMENT, "followups", planId, ...useScope()],
    queryFn: async ({ pageParam }) => {
      const page = await here<DevelopmentFollowupPage>(() =>
        api.GET("/api/v1/development-plans/{planId}/followups", {
          params: {
            path: { planId },
            query: { limit: 20, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      );
      if (!page) forgetPlan(client, planId);
      return page;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page?.nextCursor ?? null,
    ...ASKED_AGAIN,
  });
}

const conversationKey = (planId: string, scope: Scope) =>
  [DEVELOPMENT, "conversation", planId, ...scope] as const;

/** The conversation of the plan, newest first; asked for with the plan, so that it is there. */
export function useConversation(planId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useInfiniteQuery({
    queryKey: conversationKey(planId, useScope()),
    queryFn: async ({ pageParam }) => {
      const page = await here<DevelopmentConversation>(() =>
        api.GET("/api/v1/development-plans/{planId}/conversation", {
          params: {
            path: { planId },
            query: { limit: 20, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      );
      if (!page) forgetPlan(client, planId);
      return page;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page?.nextCursor ?? null,
    ...ASKED_AGAIN,
  });
}

/**
 * Says how far the caller has read, once for each new message; never as
 * somebody else. Not told: the count stays, and is right the next time.
 */
export function useReadConversation(planId: string, page: DevelopmentConversation | null) {
  const { api, viewingAs } = useSession();
  const client = useQueryClient();
  const [viewer, viewing] = useScope();
  const newest = !viewingAs && page && page.unread > 0 ? page.items[0]?.id : undefined;
  useEffect(() => {
    if (!newest) return;
    api
      .PUT("/api/v1/development-plans/{planId}/conversation/read", {
        params: { path: { planId } },
        body: { messageId: newest },
      })
      .then(() =>
        client.setQueryData<InfiniteData<DevelopmentConversation | null>>(
          conversationKey(planId, [viewer, viewing]),
          (was) =>
            was?.pages[0]?.items[0]?.id === newest
              ? {
                  ...was,
                  pages: was.pages.map((p, i) => (p && i === 0 ? { ...p, unread: 0 } : p)),
                }
              : was,
        ),
      )
      .catch(() => undefined);
  }, [api, client, planId, newest, viewer, viewing]);
}

/** An exercise under a goal, as it was when it was put there. */
export function useGoalExercise(planId: string, goalId: string, versionId: string) {
  const { api } = useSession();
  return useQuery({
    queryKey: [DEVELOPMENT, "exercise", planId, goalId, versionId, ...useScope()],
    queryFn: () =>
      here<Schemas["TrainingVersion"]>(() =>
        api.GET("/api/v1/development-plans/{planId}/goals/{goalId}/exercises/{versionId}", {
          params: { path: { planId, goalId, versionId } },
        }),
      ),
    ...ASKED_AGAIN,
  });
}

/**
 * The club's templates for a follow-up (part C), asked for with the plan, so
 * that one can be begun without coverage too. Empty where there are none.
 */
export function useFollowupTemplates(planId: string, enabled: boolean) {
  const { api } = useSession();
  const query = useQuery({
    queryKey: [DEVELOPMENT, "templates", planId, ...useScope()],
    queryFn: () =>
      here<DevelopmentTemplates>(() =>
        api.GET("/api/v1/development-plans/{planId}/followup-templates", {
          params: { path: { planId } },
        }),
      ),
    enabled,
    ...ASKED_AGAIN,
  });
  return (enabled && query.data?.items) || [];
}

/** Works and badges to put under a goal, asked for when one is about to choose. */
export function useGoalChoices(planId: string, enabled: boolean) {
  const { api } = useSession();
  return useInfiniteQuery({
    queryKey: [DEVELOPMENT, "choices", planId, ...useScope()],
    queryFn: ({ pageParam }) =>
      here<DevelopmentGoalChoices>(() =>
        api.GET("/api/v1/development-plans/{planId}/goal-choices", {
          params: {
            path: { planId },
            query: { limit: 50, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page?.nextCursor ?? null,
    enabled,
    ...ASKED_AGAIN,
  });
}

export type PlanChange =
  | { consent: ConsentToDevelopmentPlanInput }
  | { end: true }
  | { addTeam: string }
  | { removeTeam: string }
  | { goalId: string | null; goal: WriteDevelopmentGoalInput }
  | { goalId: string; status: PutDevelopmentGoalStatusInput["status"] }
  /** A proposal: a no to it, or its writer takes it back. */
  | { removeGoal: string }
  | { followupId: string; text: string }
  | { removeFollowup: string }
  /** The day for the next one, or none. */
  | { nextFollowup: string | null }
  | { messageId: string; text: string }
  | { removeMessage: string }
  | ({ reportMessage: string } & ReportDevelopmentMessageInput);

export function useChangePlan(planId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...AT_ONCE,
    // What was written is not left in memory after the screen.
    gcTime: 0,
    mutationFn: async (change: PlanChange) => {
      const path = { planId };
      if ("consent" in change) {
        await api.POST("/api/v1/development-plans/{planId}/consent", {
          params: { path },
          body: change.consent as Schemas["ConsentToDevelopmentPlanRequest"],
        });
      } else if ("end" in change) {
        await api.POST("/api/v1/development-plans/{planId}/end", { params: { path } });
      } else if ("addTeam" in change) {
        await api.PUT("/api/v1/development-plans/{planId}/teams/{groupId}", {
          params: { path: { planId, groupId: change.addTeam } },
        });
      } else if ("removeTeam" in change) {
        await api.DELETE("/api/v1/development-plans/{planId}/teams/{groupId}", {
          params: { path: { planId, groupId: change.removeTeam } },
        });
      } else if ("goal" in change) {
        const body = change.goal as Schemas["WriteDevelopmentGoalRequest"];
        if (change.goalId === null) {
          await api.POST("/api/v1/development-plans/{planId}/goals", { params: { path }, body });
        } else {
          await api.PUT("/api/v1/development-plans/{planId}/goals/{goalId}", {
            params: { path: { planId, goalId: change.goalId } },
            body,
          });
        }
      } else if ("status" in change) {
        await api.PUT("/api/v1/development-plans/{planId}/goals/{goalId}/status", {
          params: { path: { planId, goalId: change.goalId } },
          body: { status: change.status },
        });
      } else if ("removeGoal" in change) {
        await api.DELETE("/api/v1/development-plans/{planId}/goals/{goalId}", {
          params: { path: { planId, goalId: change.removeGoal } },
        });
      } else if ("removeFollowup" in change) {
        await api.DELETE("/api/v1/development-plans/{planId}/followups/{followupId}", {
          params: { path: { planId, followupId: change.removeFollowup } },
        });
      } else if ("nextFollowup" in change) {
        await api.PUT("/api/v1/development-plans/{planId}/next-followup", {
          params: { path },
          body: { day: change.nextFollowup },
        });
      } else if ("messageId" in change) {
        await api.PUT("/api/v1/development-plans/{planId}/conversation/messages/{messageId}", {
          params: { path: { planId, messageId: change.messageId } },
          body: { text: change.text },
        });
      } else if ("removeMessage" in change) {
        await api.DELETE("/api/v1/development-plans/{planId}/conversation/messages/{messageId}", {
          params: { path: { planId, messageId: change.removeMessage } },
        });
      } else if ("reportMessage" in change) {
        await api.POST(
          "/api/v1/development-plans/{planId}/conversation/messages/{messageId}/report",
          {
            params: { path: { planId, messageId: change.reportMessage } },
            body: { reason: change.reason, note: change.note ?? null },
          },
        );
      } else {
        await api.PUT("/api/v1/development-plans/{planId}/followups/{followupId}", {
          params: { path: { planId, followupId: change.followupId } },
          body: { text: change.text },
        });
      }
      return null;
    },
    // Waited for, so that the screen never says the old as if it were saved.
    onSettled: () => client.invalidateQueries({ queryKey: [DEVELOPMENT] }),
  });
}

/** A copy to take along, which the phone's own sheet saves or sends. */
export function useDownloadPlan(planId: string) {
  const { api } = useSession();
  return useMutation({
    ...AT_ONCE,
    gcTime: 0,
    mutationFn: async () => {
      const copy = await api.GET("/api/v1/development-plans/{planId}/download", {
        params: { path: { planId } },
        parseAs: "text",
      });
      await sharePlanCopy(data(copy));
    },
  });
}

// --- Writing a follow-up ------------------------------------------------------------------------

/** What the server refused to take, until it is sent again or thrown away. */
export const useRefusedFollowup = (planId: string) => useRefused(refusedKey(planId));
export const useRefusedMessage = (planId: string) => useRefused(refusedMessageKey(planId));

function useRefused(queryKey: ReturnType<typeof refusedKey | typeof refusedMessageKey>) {
  const client = useQueryClient();
  const { data: refused } = useQuery<RefusedFollowup>({ queryKey, enabled: false });
  return { refused, forget: () => client.removeQueries({ queryKey, exact: true }) };
}

const draftKey = (planId: string, scope: Scope) =>
  [DEVELOPMENT, "draft", planId, ...scope] as const;

/** The leader's own draft; null when there is none, or its days are over. */
export function useDraft(planId: string, enabled: boolean) {
  const { api } = useSession();
  const query = useQuery({
    queryKey: draftKey(planId, useScope()),
    queryFn: () =>
      here<DevelopmentDraft>(() =>
        api.GET("/api/v1/development-plans/{planId}/draft", { params: { path: { planId } } }),
      ),
    enabled,
    // Never on the phone (keptOnPhone), and out of memory with the screen.
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const draft = query.data?.draft ?? null;
  return {
    /** It is known whether there is one, or that it cannot be known now. */
    asked: !enabled || query.isSuccess || query.isError || query.fetchStatus === "paused",
    draft: draft && Date.parse(draft.expiresAt) > Date.now() ? draft : null,
  };
}

/** Saves the draft, or throws it away. */
export function useChangeDraft(planId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  const queryKey = draftKey(planId, useScope());
  return useMutation({
    ...AT_ONCE,
    gcTime: 0,
    mutationFn: async (draft: { text: string; goalId: string | null } | null) => {
      const params = { path: { planId } };
      if (draft) await api.PUT("/api/v1/development-plans/{planId}/draft", { params, body: draft });
      else await api.DELETE("/api/v1/development-plans/{planId}/draft", { params });
      return null;
    },
    onSettled: () => client.invalidateQueries({ queryKey }),
  });
}

// --- A team's leader -------------------------------------------------------------------------------

/** Those the team has a plan with; `pages[0]` null: nothing here. */
export function useTeamPlans(groupId: string, enabled = true) {
  const { api } = useSession();
  return useInfiniteQuery({
    queryKey: [DEVELOPMENT, "team", groupId, ...useScope()],
    enabled,
    queryFn: ({ pageParam }) =>
      here<TeamDevelopmentPlans>(() =>
        api.GET("/api/v1/groups/{groupId}/development-plans", {
          params: {
            path: { groupId },
            query: { limit: 50, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page?.nextCursor ?? null,
  });
}

/** One's own offers of the last 30 days. */
export function useSentOffers(groupId: string, enabled: boolean) {
  const { api } = useSession();
  return useInfiniteQuery({
    queryKey: [DEVELOPMENT, "offers", groupId, ...useScope()],
    enabled,
    queryFn: ({ pageParam }) =>
      here<SentDevelopmentOffers>(() =>
        api.GET("/api/v1/groups/{groupId}/development-plan-offers", {
          params: {
            path: { groupId },
            query: { limit: 50, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page?.nextCursor ?? null,
  });
}

export function useOfferPlan(groupId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...AT_ONCE,
    mutationFn: async (personId: string) => {
      await api.POST("/api/v1/groups/{groupId}/development-plan-offers", {
        params: { path: { groupId } },
        body: { personId },
      });
      return null;
    },
    onSettled: () => client.invalidateQueries({ queryKey: [DEVELOPMENT, "offers", groupId] }),
  });
}
