// SPDX-License-Identifier: AGPL-3.0-only
// One's own training programmes in the app (P3.38 part A, ADR 0100), and a
// child's for whoever may see them. Cache first (ADR 0040): what is written
// here is shown at once (programme-outbox.ts sends it), a programme that has
// been opened is there without coverage with its pictures, and the list and
// the programmes most likely opened next are fetched beforehand. A film is
// fetched beforehand only on Wi-Fi.

import { type ApiClient, ApiError } from "@laganda/api-client";
import type {
  ProgrammeContent,
  TrainingMedia,
  TrainingMediaKind,
  TrainingMediaShows,
  TrainingProgramme,
  TrainingProgrammes,
} from "@laganda/shared";
import NetInfo, { useNetInfo } from "@react-native-community/netinfo";
import {
  onlineManager,
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { useCallback, useEffect, useState } from "react";

import { dropCaptured } from "../cache/films.ts";
import {
  fetchProgrammeMedia,
  keepProgrammeMedia,
  keepUnsentMedia,
  keptProgrammeMedia,
  unsentMediaFile,
} from "../cache/programme-media.ts";
import { PREFETCH_FRESH_MS } from "../state/prefetch.ts";
import { useSession } from "../state/session.tsx";
import { receiptSize } from "./cash-desk-receipts.ts";
import { isFreeNetwork } from "./films-outbox.ts";
import {
  cachedProgramme,
  chooseVersion,
  discardProgramme,
  dropProgrammesNotIn,
  flushProgrammeMedia,
  isCopy,
  localMediaKey,
  localProgrammesKey,
  mediaFileName,
  mediaKey,
  patchMedia,
  programmeKey,
  programmesKey,
  removeCached,
  saveAsNew,
  saveProgramme,
  tidyProgrammeMedia,
  type UnsentMedia,
  type UnsentProgramme,
  updateMedia,
} from "./programme-outbox.ts";
import { TRAINING_FRIENDS } from "./query-client.ts";
import { data } from "./response.ts";

/** Programmes fetched before they are opened: the ones done or changed last. */
export const PREFETCH_PROGRAMMES = 3;

const missing = (error: unknown) => error instanceof ApiError && error.status === 404;

const programmesQuery = (client: QueryClient, api: ApiClient, me: string, personId: string) => ({
  queryKey: programmesKey(me, personId),
  queryFn: async (): Promise<TrainingProgrammes> => {
    try {
      const list = data(
        await api.GET("/api/v1/me/training-programmes", { params: { query: { personId } } }),
      );
      dropProgrammesNotIn(client, me, personId, list.items);
      return list;
    } catch (error) {
      if (missing(error)) dropProgrammesNotIn(client, me, personId, null);
      throw error;
    }
  },
});

/** Null: it is gone, or not for this reader any more; then nothing of it is kept. */
const programmeQuery = (api: ApiClient, me: string, id: string) => ({
  queryKey: programmeKey(me, id),
  queryFn: async (): Promise<TrainingProgramme | null> => {
    try {
      return data(
        await api.GET("/api/v1/me/training-programmes/{trainingProgrammeId}", {
          params: { path: { trainingProgrammeId: id } },
        }),
      );
    } catch (error) {
      if (missing(error)) return null;
      throw error;
    }
  },
});

/** What this phone has written and not sent. */
export function useUnsentProgrammes(): UnsentProgramme[] {
  const { personId } = useSession();
  return (
    useQuery<{ unsent: UnsentProgramme[] }>({
      queryKey: localProgrammesKey(personId ?? ""),
      queryFn: () => ({ unsent: [] }),
      enabled: false,
    }).data?.unsent ?? []
  );
}
function useUnsentMedia(): UnsentMedia[] {
  const { personId } = useSession();
  return (
    useQuery<{ unsent: UnsentMedia[] }>({
      queryKey: localMediaKey(personId ?? ""),
      queryFn: () => ({ unsent: [] }),
      enabled: false,
    }).data?.unsent ?? []
  );
}

/** What would be lost by logging out: programmes, pictures and films that are not sent. */
export const useUnsentProgrammeCount = (): number =>
  useUnsentProgrammes().length + useUnsentMedia().length;

/** Whose programmes are shown: the child chosen, the one one is viewing as, or oneself. */
export function useProgrammeOwner(chosen: string | null): string {
  const { personId, viewingAs } = useSession();
  return viewingAs ?? chosen ?? personId ?? "";
}

export function useProgrammes(personId: string) {
  const { api, personId: me } = useSession();
  const client = useQueryClient();
  return useQuery({
    ...programmesQuery(client, api, me ?? "", personId),
    enabled: me !== null && personId !== "",
  });
}

/** One programme as the screens show it: what was written here, else what the server has. */
export interface ProgrammeView {
  /** What its address says. */
  key: string;
  content: ProgrammeContent;
  /** Null: a new one that has not been received yet. */
  server: TrainingProgramme | null;
  unsent: UnsentProgramme | null;
  personId: string;
  clientId: string;
  canManage: boolean;
  /** Undefined until the server has said. */
  canAddMedia: boolean | undefined;
}

export function useProgramme(key: string) {
  const { api, personId } = useSession();
  const me = personId ?? "";
  const client = useQueryClient();
  const free = isFreeNetwork(useNetInfo());
  const unsent = useUnsentProgrammes().find((p) => p.key === key || p.id === key) ?? null;
  // A new one is opened by its clientId, also when it has been received since.
  // (A copy of what a leader gave is always opened by its ID.)
  const id = unsent ? unsent.id : (cachedProgramme(client, me, key)?.id ?? key);
  const query = useQuery({
    ...programmeQuery(api, me, id ?? key),
    enabled: me !== "" && id !== null,
    // Of a copy: a picture or film of one's own is asked for by itself.
    refetchInterval: ({ state }) =>
      state.data && isCopy(state.data)
        ? askAgainFor(state.data.media, state.dataUpdateCount)
        : false,
  });
  const server = (id !== null && query.data) || null;
  const list = useProgrammes(server ? "" : (unsent?.personId ?? "")).data;
  const [, setKept] = useState(0);
  const { dataUpdatedAt, refetch } = query;
  // Deleted, or hidden while somebody looks at a report: its files and its row go too.
  const gone = query.data === null && !unsent && id !== null;
  useEffect(() => {
    if (gone && id) removeCached(client, me, id);
  }, [client, gone, id, me]);
  useEffect(() => {
    if (!server || !onlineManager.isOnline()) return;
    let shown = true;
    // What the leader or the friend took away is not on the phone either.
    if (isCopy(server)) tidyProgrammeMedia(client, me);
    void keepProgrammeMedia(me, server.media, { answeredAt: dataUpdatedAt, films: free }).then(
      () => {
        if (shown) setKept((n) => n + 1);
      },
    );
    return () => {
      shown = false;
    };
  }, [client, me, server, dataUpdatedAt, free]);
  const view: ProgrammeView | null =
    unsent || server
      ? {
          key: unsent?.key ?? server!.id,
          content: unsent?.content ?? server!.content,
          server,
          unsent,
          personId: unsent?.personId ?? server!.personId,
          clientId: unsent?.clientId ?? server!.clientId,
          canManage: server?.canManage ?? true,
          canAddMedia: server?.canAddMedia ?? list?.canAddMedia,
        }
      : null;
  return {
    ...query,
    view,
    /** For a leader's or a friend's pictures and films: only the copy has their addresses. */
    fresh:
      server && isCopy(server)
        ? async (mediaId: string) =>
            (await refetch()).data?.media.find((m) => m.id === mediaId) ?? null
        : undefined,
  };
}

/** What is done to a programme on this phone; all but deleting it works without coverage. */
export function useProgrammeActions() {
  const { api, personId } = useSession();
  const me = personId ?? "";
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: async (id: string) => {
      try {
        await api.DELETE("/api/v1/me/training-programmes/{trainingProgrammeId}", {
          params: { path: { trainingProgrammeId: id } },
        });
      } catch (error) {
        if (!missing(error)) throw error;
      }
    },
    onSuccess: (_done, id) => {
      removeCached(client, me, id);
      // One that a leader gave a team, or that a friend gave, can be added again.
      return Promise.all(
        [["myTraining", "given"], [TRAINING_FRIENDS]].map((queryKey) =>
          client.invalidateQueries({ queryKey }),
        ),
      );
    },
  });
  return {
    save: (made: Parameters<typeof saveProgramme>[2]) => saveProgramme(client, me, made),
    choose: (key: string, version: "mine" | "theirs") => chooseVersion(client, me, key, version),
    discard: (key: string) => discardProgramme(client, me, key),
    asNew: (key: string): string => {
      const clientId = randomUUID();
      saveAsNew(client, me, key, clientId);
      return clientId;
    },
    remove,
  };
}

/** The list and the programmes most likely opened are there before they are, with their pictures. */
export function usePrefetchProgrammes(enabled: boolean): void {
  const { api, personId: me, viewingAs } = useSession();
  const client = useQueryClient();
  useEffect(() => {
    if (!enabled || !me || !onlineManager.isOnline()) return;
    const list = programmesQuery(client, api, me, viewingAs ?? me);
    void (async () => {
      await client.prefetchQuery({ ...list, staleTime: PREFETCH_FRESH_MS });
      const items = client.getQueryData<TrainingProgrammes>(list.queryKey)?.items ?? [];
      const at = (i: (typeof items)[number]) => Date.parse(i.lastDoneAt ?? i.updatedAt);
      const next = items
        .filter((i) => i.canOpen)
        .sort((a, b) => at(b) - at(a))
        .slice(0, PREFETCH_PROGRAMMES);
      // Asked and not listened to: this runs on Home, at each visit.
      const films = next.length > 0 && isFreeNetwork(await NetInfo.fetch());
      for (const { id } of next) {
        const one = programmeQuery(api, me, id);
        await client.prefetchQuery({ ...one, staleTime: PREFETCH_FRESH_MS });
        const state = client.getQueryState<TrainingProgramme | null>(one.queryKey);
        if (!state?.data) continue;
        if (isCopy(state.data)) tidyProgrammeMedia(client, me);
        await keepProgrammeMedia(me, state.data.media, {
          answeredAt: state.dataUpdatedAt,
          films,
        });
      }
    })();
  }, [api, client, enabled, me, viewingAs]);
}

// --- Pictures and films ------------------------------------------------------------------------

const waits = (media: TrainingMedia | null | undefined) =>
  media?.state === "uploading" || media?.state === "processing";
/** Asked often at first, then seldom: it usually takes a minute. */
const POLLS = { soon: 5_000, later: 30_000, soonFor: 12, most: 60 } as const;
/** When to ask again for what is being made ready; `asked`: how many answers there have been. */
export const askAgainFor = (
  media: readonly (TrainingMedia | null | undefined)[] | undefined,
  asked: number,
): number | false =>
  !media?.some(waits) || asked > POLLS.most
    ? false
    : asked < POLLS.soonFor
      ? POLLS.soon
      : POLLS.later;

const oneMediaQuery = (api: ApiClient, me: string, id: string) => ({
  queryKey: mediaKey(me, id),
  queryFn: async (): Promise<TrainingMedia | null> => {
    try {
      return data(
        await api.GET("/api/v1/me/training-media/{trainingMediaId}", {
          params: { path: { trainingMediaId: id } },
        }),
      );
    } catch (error) {
      if (missing(error)) return null;
      throw error;
    }
  },
});

/**
 * One picture or film: `local` while it waits on this phone, `media` as the
 * server has it (asked for gently until it is ready or refused), `gone` when
 * nobody has it. `known`: what the programme said of it. `others`: somebody
 * else's, of which the programme says all there is.
 */
export function useProgrammeMedia(id: string, known: TrainingMedia | undefined, others: boolean) {
  const { api, personId } = useSession();
  const me = personId ?? "";
  const free = isFreeNetwork(useNetInfo());
  const local = useUnsentMedia().find((m) => m.id === id);
  const query = useQuery({
    ...oneMediaQuery(api, me, id),
    enabled: me !== "" && !local && !others && (known === undefined || waits(known)),
    refetchInterval: (q) => askAgainFor([q.state.data], q.state.dataUpdateCount),
  });
  const asked = query.data;
  const media = (asked && !waits(asked) ? asked : known && !waits(known) ? known : asked) ?? known;
  const { dataUpdatedAt } = query;
  const ready = asked?.state === "ready";
  const [, setKept] = useState(0);
  useEffect(() => {
    if (!ready || !asked) return;
    let shown = true;
    void keepProgrammeMedia(me, [asked], { answeredAt: dataUpdatedAt, films: free }).then(() => {
      if (shown) setKept((n) => n + 1);
    });
    return () => {
      shown = false;
    };
  }, [me, ready, asked, dataUpdatedAt, free]);
  const localUri = local ? (unsentMediaFile(me, mediaFileName(local))?.uri ?? null) : null;
  return { local, localUri, media, gone: !local && !media && (others || asked === null) };
}

/** Where its file is on this phone, the one just made too; null when it is not here. */
export function useMediaFile() {
  const { personId } = useSession();
  const me = personId ?? "";
  return (id: string, part: "picture" | "still" | "film") => keptProgrammeMedia(me, id, part);
}

/** What each picture or film is, here or on the server; undefined while nobody has said. */
export function useMediaKinds(
  known: readonly TrainingMedia[],
): (id: string) => TrainingMediaKind | undefined {
  const { personId } = useSession();
  const client = useQueryClient();
  const local = useUnsentMedia();
  return (id) => {
    const media =
      local.find((m) => m.id === id) ??
      known.find((m) => m.id === id) ??
      client.getQueryData<TrainingMedia | null>(mediaKey(personId ?? "", id));
    return media ? (media.kind === "film" ? "film" : "picture") : undefined;
  };
}

/** After something that was written is thrown away: its pictures and films go too. */
export function useTidyMedia(): () => void {
  const { personId } = useSession();
  const client = useQueryClient();
  return () => tidyProgrammeMedia(client, personId ?? "");
}

/** Asks whoever knows of somebody else's picture or film for addresses that work now. */
export type FreshMedia = (mediaId: string) => Promise<TrainingMedia | null>;

/** Fetches a film with a fresh address; where it is on the phone. `streamed`: only the address. */
export function useFetchFilm(fresh: FreshMedia | undefined, streamed = false) {
  const { api, personId } = useSession();
  return useMutation({
    mutationFn: async (id: string): Promise<string> => {
      const media = await (fresh ? fresh(id) : oneMediaQuery(api, personId ?? "", id).queryFn());
      if (!media?.urls?.film) throw new Error("no film");
      if (streamed) return media.urls.film;
      await fetchProgrammeMedia(personId ?? "", id, "film", media.urls.film);
      const kept = keptProgrammeMedia(personId ?? "", id, "film");
      if (!kept) throw new Error("no file");
      return kept;
    },
    gcTime: 0,
  });
}

export interface MadeMedia {
  kind: "picture" | "film";
  uri: string;
  contentType: string;
  width: number;
  height: number;
  shows: TrainingMediaShows;
  keepSound: boolean;
}

/** Adding, sending again and allowing mobile data for the pictures and films made here. */
export function useMediaQueue() {
  const { personId } = useSession();
  const me = personId ?? "";
  const client = useQueryClient();
  const add = useCallback(
    async (id: string, owner: string, made: MadeMedia): Promise<void> => {
      const { kind, shows, keepSound } = made;
      let { uri, contentType } = made;
      if (kind === "picture") {
        // Drawn anew on the phone, so that where and when it was taken is not in it.
        const context = ImageManipulator.manipulate(uri);
        const size = receiptSize(made.width, made.height);
        if (size.width !== made.width) context.resize(size);
        const image = await context.renderAsync();
        ({ uri } = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 }));
        contentType = "image/jpeg";
        dropCaptured(made.uri);
      }
      const media: UnsentMedia = {
        id,
        personId: owner,
        kind,
        contentType,
        size: 0,
        shows,
        keepSound,
        told: false,
        mobile: false,
        refused: null,
      };
      const size = await keepUnsentMedia(me, mediaFileName(media), uri);
      updateMedia(client, me, (all) => [...all, { ...media, size }]);
      flushProgrammeMedia(client, me);
    },
    [client, me],
  );
  return {
    add,
    again: (id: string) => {
      patchMedia(client, me, id, { refused: null });
      flushProgrammeMedia(client, me);
    },
    allowMobile: (id: string) => {
      patchMedia(client, me, id, { mobile: true });
      flushProgrammeMedia(client, me);
    },
  };
}
