// SPDX-License-Identifier: AGPL-3.0-only
// Film for the team's own learning in the app (P4.1 part A): an activity's
// films, one made here (films-outbox.ts sends it), watching, taking down and
// looking again; another team's questions, and "Ska inte filmas".

import type { AskFilmAgreementInput, FilmContentType, FilmList } from "@laganda/shared";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";

import { keepFilm } from "../cache/films.ts";
import { useSession } from "../state/session.tsx";
import { messageId } from "./chat-ids.ts";
import {
  EMPTY_FILMS,
  filmFileName,
  filmsKey,
  flushFilms,
  forgetFilm,
  type LocalFilms,
  localFilmsKey,
  type UnsentFilm,
  updateFilms,
} from "./films-outbox.ts";
import { data, useEntitlements, useScope } from "./queries.ts";

/** Whether the club may have film at all: asked before anything else about it. */
export function useFilmOn(clubId: string | undefined): boolean {
  const entitlements = useEntitlements(clubId ?? "", clubId !== undefined);
  return entitlements.data?.features.streaming === true;
}

export function useFilms(activityId: string, enabled = true) {
  const { api, viewingAs } = useSession();
  return useQuery({
    queryKey: [...filmsKey(activityId), ...useScope()],
    // One's own; nobody does this in a child's place.
    enabled: enabled && viewingAs === null,
    queryFn: async (): Promise<FilmList> =>
      data(
        await api.GET("/api/v1/activities/{activityId}/films", {
          params: { path: { activityId } },
        }),
      ),
    // Metadata and sound are taken away within a minute or so.
    refetchInterval: (query) =>
      query.state.data?.items.some((f) => f.state === "processing") ? 10_000 : false,
  });
}

/** The films that wait on this phone, all or an activity's. */
export function useLocalFilms(activityId: string) {
  const { personId } = useSession();
  const me = personId ?? "";
  const client = useQueryClient();
  const local =
    useQuery<LocalFilms>({
      queryKey: localFilmsKey(me),
      queryFn: () => EMPTY_FILMS,
      enabled: false,
    }).data ?? EMPTY_FILMS;
  const films = useMemo(
    () => local.unsent.filter((f) => f.activityId === activityId),
    [local, activityId],
  );
  return {
    films,
    /** Keeps what the camera made, and sends it as soon as it may be. */
    add: async (made: {
      uri: string;
      contentType: FilmContentType;
      seconds: number;
      sound: boolean;
    }): Promise<void> => {
      const { uri, ...rest } = made;
      const id = messageId();
      const size = await keepFilm(me, filmFileName({ id, ...rest }), uri);
      const film: UnsentFilm = {
        id,
        activityId,
        ...rest,
        size,
        madeAt: Date.now(),
        mobile: false,
        sentBytes: 0,
        refused: null,
      };
      updateFilms(client, me, (all) => [...all, film]);
      flushFilms(client, me);
    },
    allowMobile: (id: string) => {
      updateFilms(client, me, (all) => all.map((f) => (f.id === id ? { ...f, mobile: true } : f)));
      flushFilms(client, me);
    },
    remove: (id: string) => forgetFilm(client, me, id),
  };
}

/** What is done to one film; the list is read again afterwards. */
export type FilmChange =
  | { filmId: string; kind: "takeDown" }
  | { filmId: string; kind: "keep"; seen: string }
  | { filmId: string; kind: "report"; about: string };
export function useChangeFilm(activityId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (change: FilmChange) => {
      const params = { path: { filmId: change.filmId } };
      if (change.kind === "takeDown")
        await api.POST("/api/v1/films/{filmId}/take-down", { params });
      else if (change.kind === "keep")
        await api.POST("/api/v1/films/{filmId}/keep", {
          params,
          body: { notInPicture: true, seen: change.seen },
        });
      else
        await api.POST("/api/v1/films/{filmId}/report", { params, body: { about: change.about } });
    },
    onSettled: () => client.invalidateQueries({ queryKey: filmsKey(activityId) }),
  });
}

/** An address to watch by; it works for minutes, so it is asked for at the tap and never kept. */
export function useWatchFilm() {
  const { api } = useSession();
  return useMutation({
    mutationFn: async (filmId: string) =>
      data(await api.GET("/api/v1/films/{filmId}/watch", { params: { path: { filmId } } })),
    gcTime: 0,
  });
}

export function useOpponents(activityId: string, q: string) {
  const { api } = useSession();
  return useQuery({
    queryKey: ["filmOpponents", activityId, q, ...useScope()],
    enabled: q.length >= 2,
    gcTime: 0,
    queryFn: async () =>
      data(
        await api.GET("/api/v1/activities/{activityId}/film-opponents", {
          params: { path: { activityId }, query: { q } },
        }),
      ),
  });
}

export function useAskOpponent(activityId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: AskFilmAgreementInput) =>
      data(
        await api.PUT("/api/v1/activities/{activityId}/film-agreement", {
          params: { path: { activityId } },
          body,
        }),
      ),
    // The link in the answer is shown once and never kept on the phone.
    gcTime: 0,
    onSuccess: () => client.invalidateQueries({ queryKey: filmsKey(activityId) }),
  });
}

export function useFilmQuestions(groupId: string) {
  const { api } = useSession();
  return useQuery({
    queryKey: ["filmQuestions", groupId, ...useScope()],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/groups/{groupId}/film-agreements", {
          params: { path: { groupId } },
        }),
      ),
  });
}

export function useAnswerFilmQuestion(groupId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, answer }: { id: string; answer: "yes" | "no" }) => {
      await api.PUT("/api/v1/groups/{groupId}/film-agreements/{agreementId}", {
        params: { path: { groupId, agreementId: id } },
        body: { answer },
      });
    },
    onSettled: () => client.invalidateQueries({ queryKey: ["filmQuestions", groupId] }),
  });
}

/** The clubs that film, for me and those I am a guardian of, and who has said no. */
export function useFilmObjections(personIds: readonly string[], enabled: boolean) {
  const { api, personId } = useSession();
  return useQueries({
    queries: personIds.map((id) => ({
      queryKey: ["filmObjections", personId, id],
      enabled,
      queryFn: async () =>
        data(
          await api.GET("/api/v1/me/film-objections/{personId}", {
            params: { path: { personId: id } },
          }),
        ),
    })),
  });
}

export function useSetFilmObjection() {
  const { api, personId: me } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (to: { personId: string; clubId: string; objected: boolean }) => {
      const { personId, ...body } = to;
      await api.PUT("/api/v1/me/film-objections/{personId}", {
        params: { path: { personId } },
        body,
      });
    },
    onSettled: (_data, _error, { personId }) =>
      Promise.all([
        client.invalidateQueries({ queryKey: ["filmObjections", me, personId] }),
        client.invalidateQueries({ queryKey: ["films"] }),
      ]),
  });
}
