// SPDX-License-Identifier: AGPL-3.0-only
// Films on their way from this phone (P4.1 part A, ADR 0090 decision 6). The
// film is kept as a file (cache/films.ts) and what is to be sent in the
// account's encrypted store. One sender takes them in order, in parts with
// addresses straight to the storage: the server says which parts it lacks, so
// a lost network or a restart costs one part at most. Without Wi-Fi a film
// waits, unless the person has said that it may use mobile data. Apart from
// films.ts because the session starts it.

import { type ApiClient, ApiError } from "@laganda/api-client";
import { FILM_LIMITS, type FilmContentType } from "@laganda/shared";
import NetInfo, { type NetInfoState, NetInfoStateType } from "@react-native-community/netinfo";
import type { QueryClient } from "@tanstack/react-query";
import { UploadType } from "expo-file-system";

import { dropFilm, hasFilm, keepOnlyFilms, withPart } from "../cache/films.ts";
import { setUnsent } from "./match-unsent.ts";
import { retryDelay, shouldRetry } from "./query-client.ts";
import { data } from "./response.ts";

const FILMS_OUTBOX_KEY = ["filmsOutbox"] as const;
const DAY = 86_400_000;

export interface UnsentFilm {
  id: string;
  activityId: string;
  contentType: FilmContentType;
  size: number;
  seconds: number;
  sound: boolean;
  /** Epoch ms: deleted from the phone after FILM_LIMITS.sendDays. */
  madeAt: number;
  /** The person has said that mobile data may be used. */
  mobile: boolean;
  sentBytes: number;
  /** Why the server would not have it (a code); it stays until the person deletes it. */
  refused: string | null;
}
export interface LocalFilms {
  unsent: UnsentFilm[];
}
export const EMPTY_FILMS: LocalFilms = { unsent: [] };

export const localFilmsKey = (personId: string) => ["filmsLocal", personId] as const;
export const filmsKey = (activityId: string) => ["films", activityId] as const;
export const filmFileName = (film: Pick<UnsentFilm, "id" | "contentType">) =>
  `${film.id}.${film.contentType === "video/quicktime" ? "mov" : "mp4"}`;

export const localFilms = (client: QueryClient, personId: string): LocalFilms =>
  client.getQueryData<LocalFilms>(localFilmsKey(personId)) ?? EMPTY_FILMS;

export const updateFilms = (
  client: QueryClient,
  personId: string,
  change: (unsent: UnsentFilm[]) => UnsentFilm[],
) =>
  setUnsent<LocalFilms>(client, personId, localFilmsKey(personId), (old = EMPTY_FILMS) => ({
    unsent: change(old.unsent),
  }));

const patch = (client: QueryClient, personId: string, id: string, to: Partial<UnsentFilm>) =>
  updateFilms(client, personId, (films) => films.map((f) => (f.id === id ? { ...f, ...to } : f)));

/** Takes a film off the phone: it is sent, not wanted, or too old. */
export function forgetFilm(client: QueryClient, personId: string, id: string): void {
  const film = localFilms(client, personId).unsent.find((f) => f.id === id);
  if (film) dropFilm(personId, filmFileName(film));
  updateFilms(client, personId, (films) => films.filter((f) => f.id !== id));
}

/** Wi-Fi or a cable, and not one that costs (a phone's hotspot). */
export const isFreeNetwork = (state: Pick<NetInfoState, "type" | "details">): boolean =>
  (state.type === NetInfoStateType.wifi || state.type === NetInfoStateType.ethernet) &&
  (state.details as { isConnectionExpensive?: boolean } | null)?.isConnectionExpensive !== true;

const maySend = (film: UnsentFilm, free: boolean) => film.refused === null && (free || film.mobile);

/** What the server would refuse again. */
const refusal = (error: unknown): string | null => {
  if (!(error instanceof ApiError) || ![400, 403, 404, 409, 422].includes(error.status)) {
    return null;
  }
  const detail = error.problem?.detail;
  return detail && /^[a-z0-9_]+$/.test(detail) ? detail : "failed";
};

/** Sends one film; false: the network changed to one it may not use. */
async function sendFilm(
  client: QueryClient,
  api: ApiClient,
  personId: string,
  film: UnsentFilm,
): Promise<boolean> {
  const { upload } = data(
    await api.POST("/api/v1/activities/{activityId}/films", {
      params: { path: { activityId: film.activityId } },
      body: {
        id: film.id,
        contentType: film.contentType,
        size: film.size,
        seconds: film.seconds,
        sound: film.sound,
      },
    }),
  );
  if (upload) {
    let left = upload.parts.reduce((sum, p) => sum + p.size, 0);
    patch(client, personId, film.id, { sentBytes: film.size - left });
    for (const part of upload.parts) {
      const now = localFilms(client, personId).unsent.find((f) => f.id === film.id);
      // Deleted here meanwhile, or no longer on Wi-Fi.
      if (!now || !maySend(now, isFreeNetwork(await NetInfo.fetch()))) return false;
      const put = await withPart(
        personId,
        filmFileName(film),
        { offset: (part.number - 1) * upload.partBytes, size: part.size },
        (file) =>
          file
            .createUploadTask(part.url, {
              httpMethod: "PUT",
              uploadType: UploadType.BINARY_CONTENT,
              sessionType: "foreground",
            })
            .uploadAsync(),
      );
      // An address that is too old too: asking again gives new ones.
      if (put.status < 200 || put.status >= 300) throw new Error(`upload failed: ${put.status}`);
      left -= part.size;
      patch(client, personId, film.id, { sentBytes: film.size - left });
    }
  }
  await api.POST("/api/v1/films/{filmId}/complete", { params: { path: { filmId: film.id } } });
  return true;
}

/** Sends what may be sent on this network, in order. */
export async function sendFilms(
  client: QueryClient,
  api: ApiClient,
  { personId }: { personId: string },
): Promise<void> {
  for (;;) {
    dropOldFilms(client, personId);
    const free = isFreeNetwork(await NetInfo.fetch());
    const film = localFilms(client, personId).unsent.find((f) => maySend(f, free));
    if (!film) return;
    try {
      if (!(await sendFilm(client, api, personId, film))) continue;
      forgetFilm(client, personId, film.id);
      await client.invalidateQueries({ queryKey: filmsKey(film.activityId) });
    } catch (error) {
      const refused = refusal(error);
      if (refused === null) throw error;
      patch(client, personId, film.id, { refused });
    }
  }
}

/** After a week nobody may send it; and a film whose file the system has taken is gone. */
export function dropOldFilms(client: QueryClient, personId: string, now = Date.now()): void {
  for (const film of localFilms(client, personId).unsent) {
    const old = now - film.madeAt > FILM_LIMITS.sendDays * DAY;
    if (old || !hasFilm(personId, filmFileName(film))) forgetFilm(client, personId, film.id);
  }
}

/** Registered before the persisted cache is restored, as the outbox (outbox.ts). */
export function registerFilms(client: QueryClient, api: ApiClient): void {
  client.setQueryDefaults(["filmsLocal"], {
    gcTime: Number.POSITIVE_INFINITY,
    staleTime: Number.POSITIVE_INFINITY,
  });
  client.setMutationDefaults(FILMS_OUTBOX_KEY, {
    mutationFn: (vars: { personId: string }) => sendFilms(client, api, vars),
    scope: { id: "films" },
    retry: (count, error) => (error instanceof ApiError ? shouldRetry(count, error) : count < 10),
    retryDelay,
  });
}

/** Starts the sender unless it runs, which also takes what is added meanwhile. */
export function flushFilms(client: QueryClient, personId: string): void {
  if (localFilms(client, personId).unsent.every((f) => f.refused !== null)) return;
  const mutations = client.getMutationCache();
  if (mutations.find({ mutationKey: FILMS_OUTBOX_KEY, status: "pending" })) return;
  mutations
    .build<unknown, Error, { personId: string }, unknown>(
      client,
      client.defaultMutationOptions({ mutationKey: FILMS_OUTBOX_KEY }),
    )
    .execute({ personId })
    .catch(() => undefined);
}

/** Sends when the phone gets on Wi-Fi; returns how to stop listening. */
export const watchFilmNetwork = (client: QueryClient, personId: string): (() => void) =>
  NetInfo.addEventListener((state) => {
    if (isFreeNetwork(state)) flushFilms(client, personId);
  });

/** At the start: what is too old goes, also files that nothing waits to send. */
export function restoreFilms(client: QueryClient, personId: string): void {
  dropOldFilms(client, personId);
  keepOnlyFilms(personId, new Set(localFilms(client, personId).unsent.map(filmFileName)));
  flushFilms(client, personId);
}
