// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes that a leader gives a team or one person (P3.38 part B,
// ADR 0100). Two halves with opposite rules:
// - What somebody has got and not answered is a list among their own training,
//   kept on the phone like the rest of it; what they add is a copy of their
//   own (training-programmes.ts), there without coverage with its films.
// - What is read at the leader's address is never written to the phone
//   (keptOnPhone, query-client.ts) and leaves the memory with the screen, so
//   that a programme for one person is gone when the server stops giving it.
//   Its pictures are on the phone only while it is looked at. A change of one
//   for one person that is being written is in the memory only.
// Giving, changing, answering and reporting happen at once or not at all: who
// may read something is never sent hours later.

import { type ApiClient, ApiError } from "@laganda/api-client";
// The generated types say that no name is ever null; these say which are.
import {
  type GivenProgramme,
  type GivenProgrammePage,
  type GivenReportReason,
  type MyGivenProgrammes,
  type ProgrammeContent,
  programmeMediaIds,
} from "@laganda/shared";
import { useNetInfo } from "@react-native-community/netinfo";
import {
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useState } from "react";

import {
  dropWorkoutDraft,
  dropWorkoutDrafts,
  keepWorkoutDraft,
  keptWorkoutDraft,
} from "../cache/account-cache.ts";
import { keepProgrammeMedia } from "../cache/programme-media.ts";
import { useSession } from "../state/session.tsx";
import { isFreeNetwork } from "./films-outbox.ts";
import {
  flushProgrammeMedia,
  forgetCopiesOf,
  givenDraftKey,
  givenKey,
  PROGRAMME_DRAFT,
  removeCached,
  sameContent,
  storeProgramme,
  tellMediaOf,
  tidyProgrammeMedia,
  updateMedia,
} from "./programme-outbox.ts";
import { data, useScope } from "./queries.ts";
import { GIVEN_PROGRAMMES } from "./query-client.ts";
import { askAgainFor } from "./training-programmes.ts";
import { AT_ONCE, ONLY_NOW, useAskAgain } from "./workout-sharing.ts";

export type Offer = MyGivenProgrammes["items"][number];
export type GivenItem = GivenProgrammePage["items"][number];

const missing = (error: unknown) => error instanceof ApiError && error.status === 404;

// --- What somebody has got and not added -------------------------------------------------------

const OFFERS = ["myTraining", "given"] as const;

/** Null: one's own, or whoever one is viewing as. */
export const offersQuery = (
  api: ApiClient,
  scope: readonly [string | null, string | null],
  personId: string | null,
) => ({
  queryKey: [...OFFERS, personId ?? "me", ...scope],
  queryFn: async () =>
    data(
      await api.GET("/api/v1/me/training/given-programmes", {
        params: { query: personId ? { personId } : {} },
      }),
    ) as MyGivenProgrammes,
});

export function useOffers(personId: string | null) {
  const { api } = useSession();
  return useQuery(offersQuery(api, useScope(), personId));
}

/** What the lists on the phone say of it, to be shown while it is fetched. */
function useOffer(id: string): Offer | undefined {
  const client = useQueryClient();
  return client
    .getQueriesData<MyGivenProgrammes>({ queryKey: OFFERS })
    .flatMap(([, list]) => list?.items ?? [])
    .find((offer) => offer.id === id);
}

// --- One of them, for everybody who opens it ------------------------------------------------------

/** It is gone, or not for this reader: nothing of it stays, however one knew of it. */
function forgetGiven(client: QueryClient, me: string, id: string): void {
  for (const [key] of client.getQueriesData<MyGivenProgrammes>({ queryKey: OFFERS })) {
    client.setQueryData<MyGivenProgrammes>(
      key,
      (list) => list && { ...list, items: list.items.filter((i) => i.id !== id) },
    );
  }
  dropGivenDraft(client, changeDraft(id));
  updateMedia(client, me, (all) => all.filter((m) => m.given !== id));
  tidyProgrammeMedia(client, me);
}

export function useGivenProgramme(id: string) {
  const { api, personId } = useSession();
  const me = personId ?? "";
  const [, viewing] = useScope();
  const client = useQueryClient();
  const free = isFreeNetwork(useNetInfo());
  const offer = useOffer(id);
  const query = useQuery({
    queryKey: givenKey(me, id, viewing),
    /** Null: it is gone, or not for this reader. Which of them is never said. */
    queryFn: async (): Promise<GivenProgramme | null> => {
      try {
        return data(
          await api.GET("/api/v1/given-programmes/{givenProgrammeId}", {
            params: { path: { givenProgrammeId: id } },
          }),
        );
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },
    ...ONLY_NOW,
    // Somebody else's picture or film is asked for here only; one's own by itself.
    refetchInterval: ({ state }) =>
      state.data?.canReport ? askAgainFor(state.data.media, state.dataUpdateCount) : false,
  });
  const { refetch, dataUpdatedAt } = query;
  useAskAgain(() => void refetch());
  // Whom it is for reads on without an answer; a leader does not.
  const forMe = (query.data?.people.length ?? 0) > 0;
  const shown = query.isError && !forMe ? undefined : query.data;
  const gone = query.data === null;
  const media = shown?.media;
  const own = shown?.canReport === false;
  const [, setKept] = useState(0);
  useEffect(() => {
    if (gone) forgetGiven(client, me, id);
  }, [client, gone, id, me]);
  useEffect(() => {
    if (!media) return;
    let here = true;
    // One that was taken away goes. Films of one's own are not fetched beforehand.
    tidyProgrammeMedia(client, me);
    void keepProgrammeMedia(me, media, { answeredAt: dataUpdatedAt, films: free && !own }).then(
      () => {
        if (here) setKept((n) => n + 1);
        else tidyProgrammeMedia(client, me);
      },
    );
    return () => {
      here = false;
    };
  }, [client, dataUpdatedAt, free, me, media, own]);
  // Its pictures go with the screen, unless a copy or another screen has them.
  useEffect(
    () => () => {
      const queryKey = givenKey(me, id, viewing);
      const left = client.getQueryCache().find({ queryKey, exact: true });
      if (left && left.getObserversCount() === 0) client.removeQueries({ queryKey, exact: true });
      tidyProgrammeMedia(client, me);
    },
    [client, id, me, viewing],
  );
  return {
    ...query,
    data: shown,
    offer,
    /** Fresh addresses of the pictures and films; one's own are asked for by themselves. */
    fresh: own
      ? undefined
      : async (mediaId: string) =>
          (await refetch()).data?.media.find((m) => m.id === mediaId) ?? null,
  };
}

// --- The person's answer --------------------------------------------------------------------------

export type Answer =
  /** `textVersion`: what was agreed to, for one that is for this person alone. */
  | { kind: "add"; personId: string; revision: number; textVersion: number | null }
  | { kind: "putAside"; personId: string };

const askAgain = (client: QueryClient) =>
  Promise.all(
    [[GIVEN_PROGRAMMES], OFFERS, ["myTraining", "programmes"]].map((queryKey) =>
      client.invalidateQueries({ queryKey }),
    ),
  );

export function useAnswerGiven(id: string) {
  const { api, personId: me } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...AT_ONCE,
    gcTime: 0,
    mutationFn: async (answer: Answer) => {
      const params = { path: { givenProgrammeId: id } };
      if (answer.kind === "putAside") {
        await api.POST("/api/v1/given-programmes/{givenProgrammeId}/put-aside", {
          params: { ...params, query: { personId: answer.personId } },
        });
        return null;
      }
      const { personId, revision, textVersion } = answer;
      return data(
        await api.POST("/api/v1/given-programmes/{givenProgrammeId}/add", {
          params,
          body: { personId, revision, ...(textVersion === null ? {} : { textVersion }) },
        }),
      );
    },
    onSuccess: (copy) => {
      // There without coverage from now on.
      if (copy) storeProgramme(client, me ?? "", copy);
    },
    // Also after a refusal: something else is true than what the screen shows.
    onSettled: () => askAgain(client),
  });
}

/**
 * "Anmäl": the leader's while there is one, else the copy that somebody has.
 * Hidden from then on for everybody, so nothing of it stays on this phone.
 */
export function useReportGiven(of: { givenId: string | null; copyId: string | null }) {
  const { api, personId } = useSession();
  const me = personId ?? "";
  const client = useQueryClient();
  const { givenId, copyId } = of;
  return useMutation({
    ...AT_ONCE,
    gcTime: 0,
    mutationFn: async (body: { reason: GivenReportReason; note: string | null }) => {
      if (givenId) {
        try {
          await api.POST("/api/v1/given-programmes/{givenProgrammeId}/report", {
            params: { path: { givenProgrammeId: givenId } },
            body,
          });
          return null;
        } catch (error) {
          // Taken back since the copy was read.
          if (!copyId || !missing(error)) throw error;
        }
      }
      if (copyId) {
        await api.POST("/api/v1/me/training-programmes/{trainingProgrammeId}/report", {
          params: { path: { trainingProgrammeId: copyId } },
          body,
        });
      }
      return null;
    },
    onSuccess: () => {
      if (copyId) removeCached(client, me, copyId);
      if (givenId) {
        forgetCopiesOf(client, me, givenId);
        forgetGiven(client, me, givenId);
      }
      return askAgain(client);
    },
  });
}

// --- The leader's -----------------------------------------------------------------------------------

/** To a team, or to single persons in it. */
export type GivenTo = "team" | "person";

/** What was given to the team, or what one has given single persons in it. */
export function useGivenList(groupId: string, to: GivenTo) {
  const { api } = useSession();
  const client = useQueryClient();
  const query = useInfiniteQuery({
    queryKey: [GIVEN_PROGRAMMES, "list", to, groupId, ...useScope()],
    queryFn: async ({ pageParam }) => {
      const params = {
        path: { groupId },
        query: { limit: 20, ...(pageParam ? { cursor: pageParam } : {}) },
      };
      return data(
        to === "team"
          ? await api.GET("/api/v1/groups/{groupId}/given-programmes", { params })
          : await api.GET("/api/v1/groups/{groupId}/person-programmes", { params }),
      );
    },
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    ...ONLY_NOW,
  });
  const { refetch, error } = query;
  useAskAgain(() => void refetch());
  // Whoever may not write for one person any more keeps nothing they began on.
  const ended =
    to === "person" &&
    ((error instanceof ApiError && [403, 404].includes(error.status)) ||
      query.data?.pages[0]?.canGive === false);
  useEffect(() => {
    if (!ended) return;
    dropWorkoutDrafts(newDraft("person", groupId, ""));
    void client.resetQueries({ queryKey: givenDraftKey() });
  }, [client, ended, groupId]);
  // Without an answer now, nothing from before.
  return { ...query, data: query.isError ? undefined : query.data };
}

/** Whether a change was refused because it had been changed elsewhere since it was opened. */
export const changedElsewhere = (error: unknown): boolean =>
  error instanceof ApiError && error.problem?.detail === "given_programme_changed";

/** What is given or changed, with the pictures and films that wait on this phone. */
export interface Giving {
  to:
    | { kind: "team"; groupId: string }
    | { kind: "person"; groupId: string; personId: string }
    | { kind: "change"; id: string; revision: number };
  clientId: string;
  content: ProgrammeContent;
}

const change = async (api: ApiClient, id: string, revision: number, content: ProgrammeContent) =>
  data(
    await api.PUT("/api/v1/given-programmes/{givenProgrammeId}", {
      params: { path: { givenProgrammeId: id } },
      body: { revision, content },
    }),
  ) as GivenProgramme;

export async function sendGiven(
  client: QueryClient,
  api: ApiClient,
  me: string,
  { to, clientId, content }: Giving,
): Promise<string> {
  await tellMediaOf(client, api, me, content);
  let given: GivenProgramme;
  if (to.kind === "change") {
    given = await change(api, to.id, to.revision, content);
  } else {
    const params = { path: { groupId: to.groupId } };
    given = data(
      to.kind === "team"
        ? await api.POST("/api/v1/groups/{groupId}/given-programmes", {
            params,
            body: { clientId, content },
          })
        : await api.POST("/api/v1/groups/{groupId}/person-programmes", {
            params,
            body: { clientId, personId: to.personId, content },
          }),
    );
    // It had arrived before, without an answer, and was written on since.
    if (!sameContent(given.content, content)) {
      given = await change(api, given.id, given.revision, content);
    }
  }
  // They are sent when the network allows it, also when nobody looks at it.
  const { id } = given;
  const wanted = new Set(programmeMediaIds(content));
  updateMedia(client, me, (all) =>
    all
      .filter((m) => m.given !== id || wanted.has(m.id))
      .map((m) => (wanted.has(m.id) ? { ...m, given: id } : m)),
  );
  flushProgrammeMedia(client, me);
  return id;
}

/** Gives or changes one; those it is for are told, so it is never tried again behind the screen. */
export function useGive(drafts: DraftStore, draftKey: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...AT_ONCE,
    gcTime: 0,
    mutationFn: (giving: Giving) => sendGiven(client, api, personId ?? "", giving),
    // Also when the screen was left meanwhile: it is not "being written" any more.
    onSuccess: () => drafts.drop(draftKey),
    onSettled: () => client.invalidateQueries({ queryKey: [GIVEN_PROGRAMMES] }),
  });
}

export function useTakeBack() {
  const { api, personId } = useSession();
  const client = useQueryClient();
  return useMutation({
    ...AT_ONCE,
    gcTime: 0,
    mutationFn: async (id: string) => {
      try {
        await api.DELETE("/api/v1/given-programmes/{givenProgrammeId}", {
          params: { path: { givenProgrammeId: id } },
        });
      } catch (error) {
        if (!missing(error)) throw error;
      }
    },
    onSuccess: (_done, id) => {
      forgetGiven(client, personId ?? "", id);
      return askAgain(client);
    },
  });
}

// --- What is being written ----------------------------------------------------------------------------

/** One that is not given yet; a person's begins with its group's, to go with it. */
export const newDraft = (to: GivenTo, groupId: string, personId: string): string =>
  `${PROGRAMME_DRAFT}given:${to}:${groupId}:${personId}`;
export const changeDraft = (id: string): string => `${PROGRAMME_DRAFT}given:change:${id}`;

function dropGivenDraft(client: QueryClient, key: string): void {
  dropWorkoutDraft(key);
  client.removeQueries({ queryKey: givenDraftKey(key), exact: true });
}

/** Where the editor keeps what is typed. `inMemory`: until the app is closed, never on the phone. */
export interface DraftStore {
  kept: (key: string) => unknown;
  keep: (key: string, draft: unknown) => void;
  drop: (key: string) => void;
}
export const ON_PHONE: DraftStore = {
  kept: keptWorkoutDraft,
  keep: keepWorkoutDraft,
  drop: dropWorkoutDraft,
};
export function useDraftsInMemory(): DraftStore {
  const client = useQueryClient();
  return {
    kept: (key) => client.getQueryData(givenDraftKey(key)) ?? null,
    keep: (key, draft) => client.setQueryData(givenDraftKey(key), draft),
    drop: (key) => dropGivenDraft(client, key),
  };
}
