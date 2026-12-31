// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes between friends (P3.38 part C, ADR 0100;
// docs/dpia-my-training.md, section 12, K1 to K7). What a friend gives and
// what one has given are read as everything else of friends' is
// (training-friends.ts): never written to the phone, not their pictures and
// films either, never fetched beforehand, gone with the screen and behind an
// answer that does not come. What one adds is a programme among one's own
// (training-programmes.ts), there without coverage. Giving, taking back,
// answering and reporting happen at once or not at all. Whoever gives is told
// nothing of what became of it, and nothing here may ask.

import { ApiError } from "@laganda/api-client";
import type {
  FriendProgramme,
  FriendProgrammeOffers,
  GivenToFriendPage,
  GivenToFriends,
  TrainingProgramme,
} from "@laganda/shared";
import { useNetInfo } from "@react-native-community/netinfo";
import {
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { keepProgrammeMedia } from "../cache/programme-media.ts";
import { useSession } from "../state/session.tsx";
import { isFreeNetwork } from "./films-outbox.ts";
import { forgetCopiesOf, storeProgramme } from "./programme-outbox.ts";
import { data, useScope } from "./queries.ts";
import { TRAINING_FRIENDS } from "./query-client.ts";
import { onlyNow, readFriendsAgain, SENT } from "./training-friends.ts";
import { askAgainFor } from "./training-programmes.ts";
import { ONLY_NOW, type ReportReason, useAskAgain } from "./workout-sharing.ts";

const missing = (error: unknown) => error instanceof ApiError && error.status === 404;
const of = (personId: string | null) => (personId ? { personId } : {});

/** Also after a refusal: something else is true than what the screen shows. */
const readAgain = (client: QueryClient) =>
  Promise.all([
    readFriendsAgain(client),
    client.invalidateQueries({ queryKey: ["myTraining", "programmes"] }),
  ]);

// --- What one is given ----------------------------------------------------------------------------

/** What friends have given and that is not added. Null: to oneself. */
export function useFriendOffers(personId: string | null, enabled: boolean) {
  const { api } = useSession();
  const scope = useScope();
  const query = useQuery({
    queryKey: [TRAINING_FRIENDS, "offers", personId ?? "me", ...scope],
    enabled,
    queryFn: async () =>
      data<FriendProgrammeOffers>(
        await api.GET("/api/v1/me/training/friend-programmes", {
          params: { query: of(personId) },
        }),
      ),
    ...ONLY_NOW,
  });
  // refetch() asks also when the query is not enabled.
  useAskAgain(() => (enabled ? void query.refetch() : undefined));
  return onlyNow(query);
}

/** One of them, for either of the two and for the guardians of somebody aged 13–17. */
export function useFriendProgramme(id: string) {
  const { api } = useSession();
  const scope = useScope();
  const query = useQuery({
    queryKey: [TRAINING_FRIENDS, "programme", id, ...scope],
    /** Null: it is gone, or not for this reader. Which of them is never said. */
    queryFn: async (): Promise<FriendProgramme | null> => {
      try {
        return data<FriendProgramme>(
          await api.GET("/api/v1/friend-programmes/{friendProgrammeId}", {
            params: { path: { friendProgrammeId: id } },
          }),
        );
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },
    ...ONLY_NOW,
    refetchInterval: ({ state }) => askAgainFor(state.data?.media, state.dataUpdateCount),
  });
  const { refetch } = query;
  useAskAgain(() => void refetch());
  return {
    ...onlyNow(query),
    /** An address of a picture or film that works now. */
    fresh: async (mediaId: string) =>
      (await refetch()).data?.media.find((m) => m.id === mediaId) ?? null,
  };
}

export type FriendAnswer =
  /** `revision`: the version that was read. Also a newer one, into the copy there is. */
  { kind: "add"; revision: number } | { kind: "putAside" };

/** "Lägg till" and "Inte nu". Whoever gave it is told of neither. */
export function useAnswerFriendProgramme(id: string) {
  const { api, personId } = useSession();
  const me = personId ?? "";
  const client = useQueryClient();
  const free = isFreeNetwork(useNetInfo());
  return useMutation({
    ...SENT,
    mutationFn: async (answer: FriendAnswer): Promise<TrainingProgramme | null> => {
      const params = { path: { friendProgrammeId: id } };
      if (answer.kind === "putAside") {
        await api.POST("/api/v1/friend-programmes/{friendProgrammeId}/put-aside", { params });
        return null;
      }
      return data(
        await api.POST("/api/v1/friend-programmes/{friendProgrammeId}/add", {
          params,
          body: { revision: answer.revision },
        }),
      );
    },
    onSuccess: (copy) => {
      if (!copy) return;
      // One's own from now on: there without coverage, with its pictures and films.
      storeProgramme(client, me, copy);
      void keepProgrammeMedia(me, copy.media, { answeredAt: Date.now(), films: free });
    },
    onSettled: () => readAgain(client),
  });
}

/** "Anmäl": hidden at once, the copy too, so nothing of it stays on this phone. */
export function useReportFriendProgramme(id: string, copy: boolean) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...SENT,
    mutationFn: async (report: { reason: ReportReason; note: string | null }) => {
      await api.POST("/api/v1/friend-programmes/{friendProgrammeId}/report", {
        params: { path: { friendProgrammeId: id } },
        // Which version was read: the copy may be older than what is offered.
        body: { ...report, copy },
      });
      return null;
    },
    onSuccess: () => forgetCopiesOf(client, personId ?? "", id),
    onSettled: () => readAgain(client),
  });
}

// --- What one gives ---------------------------------------------------------------------------------

/** What one (or one's child) has given, newest first, of every programme. */
export function useGivenToFriends(personId: string | null, enabled = true) {
  const { api } = useSession();
  const scope = useScope();
  const query = useInfiniteQuery({
    queryKey: [TRAINING_FRIENDS, "given", personId ?? "me", ...scope],
    enabled,
    queryFn: async ({ pageParam }) =>
      data<GivenToFriendPage>(
        await api.GET("/api/v1/me/training/friend-programmes/given", {
          params: {
            query: { limit: 50, ...of(personId), ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    ...ONLY_NOW,
  });
  useAskAgain(() => (enabled ? void query.refetch() : undefined));
  return onlyNow(query);
}

/** To all of these friends or to none. The same `clientId` again: nobody gets it twice. */
export function useGiveToFriends(programmeId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...SENT,
    mutationFn: async (body: { clientId: string; personIds: string[] }) =>
      data<GivenToFriends>(
        await api.POST("/api/v1/me/training-programmes/{trainingProgrammeId}/friends", {
          params: { path: { trainingProgrammeId: programmeId } },
          body,
        }),
      ),
    onSettled: () => readAgain(client),
  });
}

export interface GivenChange {
  kind: "newest" | "takeBack";
  id: string;
}

export function useChangeGivenToFriend() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...SENT,
    mutationFn: async ({ kind, id }: GivenChange) => {
      const params = { path: { friendProgrammeId: id } };
      if (kind === "newest") {
        await api.POST("/api/v1/friend-programmes/{friendProgrammeId}/newest", { params });
        return null;
      }
      try {
        await api.DELETE("/api/v1/friend-programmes/{friendProgrammeId}", { params });
      } catch (error) {
        // Taken back on another device, or the two are no longer friends.
        if (!missing(error)) throw error;
      }
      return null;
    },
    onSettled: () => readAgain(client),
  });
}
