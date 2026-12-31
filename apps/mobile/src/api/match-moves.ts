// SPDX-License-Identifier: AGPL-3.0-only
// Moving a match between clubs in the app (P3.42 part D): asking other teams
// for another time, and answering those that ask. What was read last is shown
// offline. Asking, answering and choosing are never kept for later: an old
// answer that is sent when the phone has coverage again could be wrong.
import { type ApiClient, ApiError } from "@laganda/api-client";
import type {
  AskedMatchMove,
  AskedMatchMoveList,
  MATCH_MOVE_REASONS,
  MatchMoveStatus,
} from "@laganda/shared";
import {
  type InfiniteData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";

import {
  dropMatchMoveDraft,
  keepMatchMoveDraft,
  keptMatchMoveDraft,
} from "../cache/account-cache.ts";
import { useSession } from "../state/session.tsx";
import { asKept, forgetWords, isRunning, moveKeys, withoutOldWords } from "./match-moves-cache.ts";
import { NOW } from "./public-posts.ts";
import { data, type Schemas, useActivityRefresh, useScope } from "./queries.ts";

/** Somebody else may have answered: read whenever the screen is opened or looked at again. */
const FRESH = { staleTime: 0 } as const;
const ASKED = "/api/v1/groups/{groupId}/match-moves";
const MOVE = "/api/v1/activities/{activityId}/moves/{moveId}";

// --- Asking ---------------------------------------------------------------------------------

export function useMatchMove(activityId: string) {
  const { api } = useSession();
  return useQuery({
    ...FRESH,
    queryKey: moveKeys.status(useScope(), activityId),
    queryFn: async () =>
      asKept(
        data(
          await api.GET("/api/v1/activities/{activityId}/move", {
            params: { path: { activityId } },
          }),
        ),
      ),
  });
}

/** What is in the way in one's own calendar at a time; null: none is chosen, or it cannot be. */
export function useTimeCheck(activityId: string, startsAt: string | null, enabled: boolean) {
  const { api } = useSession();
  return useQuery({
    queryKey: moveKeys.check(useScope(), activityId, startsAt ?? ""),
    enabled: enabled && startsAt !== null,
    gcTime: 5 * 60_000,
    queryFn: async () =>
      data(
        await api.POST("/api/v1/activities/{activityId}/move/check", {
          params: { path: { activityId } },
          body: { times: [{ startsAt: startsAt ?? "" }] },
        }),
      ).items[0]?.inTheWay ?? [],
  });
}

/** Teams of other clubs, by the start of the club's name. */
export function useTeamsToAsk(activityId: string, q: string) {
  const { api } = useSession();
  return useQuery({
    queryKey: moveKeys.search(useScope(), activityId, q),
    enabled: q.length >= 2,
    gcTime: 0,
    queryFn: async () =>
      data(
        await api.GET("/api/v1/activities/{activityId}/move-teams", {
          params: { path: { activityId }, query: { q } },
        }),
      ),
  });
}

/** What the one who asks does with the request: `kind` says which. */
export type MatchMoveChange =
  | { kind: "ask"; body: Schemas["AskMatchMove"] }
  | { kind: "words"; moveId: string; words: string | null }
  | { kind: "withdraw"; moveId: string }
  | { kind: "confirm"; moveId: string; askId: string; answeredAt: string }
  | { kind: "newLink"; moveId: string; askId: string }
  | { kind: "removeTeam"; moveId: string; askId: string }
  | { kind: "choose"; moveId: string; timeId: string };

async function send(
  api: ApiClient,
  activityId: string,
  change: MatchMoveChange,
): Promise<MatchMoveStatus> {
  if (change.kind === "ask") {
    return data(
      await api.POST("/api/v1/activities/{activityId}/move", {
        params: { path: { activityId } },
        body: change.body,
      }),
    );
  }
  const path = { activityId, moveId: change.moveId };
  switch (change.kind) {
    case "words":
      return data(
        await api.PUT(`${MOVE}/words`, { params: { path }, body: { words: change.words } }),
      );
    case "withdraw":
      return data(await api.POST(`${MOVE}/withdraw`, { params: { path } }));
    case "choose":
      return data(
        await api.POST(`${MOVE}/choose`, { params: { path }, body: { timeId: change.timeId } }),
      );
    case "confirm":
      return data(
        await api.POST(`${MOVE}/teams/{askId}/confirm`, {
          params: { path: { ...path, askId: change.askId } },
          body: { answeredAt: change.answeredAt },
        }),
      );
    case "newLink":
      return data(
        await api.POST(`${MOVE}/teams/{askId}/link`, {
          params: { path: { ...path, askId: change.askId } },
        }),
      );
    case "removeTeam":
      return data(
        await api.DELETE(`${MOVE}/teams/{askId}`, {
          params: { path: { ...path, askId: change.askId } },
        }),
      );
  }
}

/** Its answer has the links that were made, for the screen alone. */
export function useChangeMatchMove(activityId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  const refresh = useActivityRefresh();
  const queryKey = moveKeys.status(useScope(), activityId);
  return useMutation({
    ...NOW,
    gcTime: 0,
    mutationFn: (change: MatchMoveChange) => send(api, activityId, change),
    onSuccess: async (status, change) => {
      // One on its way is from before the change.
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, asKept(status));
      // Chosen: the match has a new time in the schedule and its lists.
      if (change.kind === "choose") refresh();
      else void client.invalidateQueries({ queryKey: ["activity", activityId] });
    },
    // What the screen shows had changed meanwhile, or it arrived and the answer did not.
    onError: () => client.invalidateQueries({ queryKey }),
  });
}

// --- Being asked ----------------------------------------------------------------------------

export function useAskedMatchMoves(groupId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useInfiniteQuery({
    ...FRESH,
    queryKey: moveKeys.list(useScope(), groupId),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }): Promise<AskedMatchMoveList> => {
      const page = data(
        await api.GET(ASKED, {
          params: { path: { groupId }, query: pageParam ? { cursor: pageParam } : {} },
        }),
      );
      for (const asked of page.items) if (!isRunning(asked)) forgetWords(client, asked.id);
      return page;
    },
    getNextPageParam: (page) => page.nextCursor,
  });
}

/** Null: it is not there any more, or not for one to see; nothing is kept of it. */
export function useAskedMatchMove(groupId: string, askId: string) {
  const { api } = useSession();
  return useQuery({
    ...FRESH,
    queryKey: moveKeys.asked(useScope(), askId),
    queryFn: async (): Promise<AskedMatchMove | null> => {
      try {
        return withoutOldWords(
          data(await api.GET(`${ASKED}/{askId}`, { params: { path: { groupId, askId } } })),
        );
      } catch (error) {
        if (error instanceof ApiError && (error.status === 404 || error.status === 403))
          return null;
        throw error;
      }
    },
  });
}

export function useAnswerMatchMove(groupId: string, askId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  const scope = useScope();
  const queryKey = moveKeys.asked(scope, askId);
  return useMutation({
    ...NOW,
    mutationFn: async (body: Schemas["AnswerMatchMove"]) =>
      data(
        await api.PUT(`${ASKED}/{askId}/answer`, { params: { path: { groupId, askId } }, body }),
      ),
    onSuccess: async (asked) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, withoutOldWords(asked));
      client.setQueryData<InfiniteData<AskedMatchMoveList>>(
        moveKeys.list(scope, groupId),
        (list) =>
          list
            ? {
                ...list,
                pages: list.pages.map((page) => ({
                  ...page,
                  items: page.items.map((i) =>
                    i.id === askId ? { ...i, answeredAt: asked.answeredAt, times: asked.times } : i,
                  ),
                })),
              }
            : list,
      );
    },
    onError: () => client.invalidateQueries({ queryKey }),
  });
}

// --- What is being filled in ----------------------------------------------------------------

export interface AskDraft {
  /** Local date and time at the club, as the fields have them. */
  times: { id: number; date: string; time: string }[];
  reason: "" | (typeof MATCH_MOVE_REASONS)[number];
  words: string;
  teams: { clubId: string; groupId: string; club: string; team: string }[];
  /** Teams that get a link, by what the leader calls them. */
  links: string[];
}
export interface AnswerDraft {
  /** By the time's ID; only what differs from what is sent. */
  can: Record<string, boolean>;
  /** The match in one's own calendar; null: not there. Undefined: as it is sent. */
  activityId?: string | null;
  /** `answeredAt` when it was begun. */
  seen?: string | null;
}
export interface WordsDraft {
  /** Null: nobody is changing them. */
  words: string | null;
}

/**
 * Kept in the account's encrypted cache until it is sent or `until`, so that a
 * tunnel or a call takes nothing away. Give the component a `key` of its own.
 */
export function useMatchMoveDraft<T extends object>(key: string, empty: T, until: string) {
  const [none] = useState(empty);
  const [draft, setDraft] = useState<T>(() => ({
    ...none,
    ...(keptMatchMoveDraft(key) as Partial<T> | null),
  }));
  // Written at once, not when the screen is next drawn: it may be closed by then.
  const latest = useRef(draft);
  const change = useCallback(
    (to: Partial<T>) => {
      latest.current = { ...latest.current, ...to };
      keepMatchMoveDraft(key, { ...latest.current, until });
      setDraft(latest.current);
    },
    [key, until],
  );
  const clear = useCallback(() => {
    dropMatchMoveDraft(key);
    latest.current = none;
    setDraft(none);
  }, [key, none]);
  return { draft, change, clear };
}
