// SPDX-License-Identifier: AGPL-3.0-only
// One's own training programmes on their way from this phone (P3.38, ADR
// 0100). A programme that is written or changed is in the account's encrypted
// store at once, and what the screens show, until the server has it; the last
// version that was written is the one that is sent. A new one goes by its
// clientId (sent again it is the same one), a change with the revision it was
// made from. If the programme was changed elsewhere meanwhile, both versions
// are kept until the person has chosen (`conflict`).
//
// Pictures and films wait in a queue of their own (cache/programme-media.ts
// has the files): told of before the programme that shows them is sent, and
// uploaded when the network allows: a film only on Wi-Fi unless the person
// says otherwise. Apart from training-programmes.ts because the session starts
// both senders.

import { type ApiClient, ApiError } from "@laganda/api-client";
import {
  type FriendProgrammeOrigin,
  type GivenProgramme,
  type ProgrammeContent,
  programmeMediaIds,
  type TrainingMedia,
  type TrainingMediaKind,
  type TrainingMediaShows,
  type TrainingProgramme,
  type TrainingProgrammes,
} from "@laganda/shared";
import NetInfo from "@react-native-community/netinfo";
import type { QueryClient } from "@tanstack/react-query";
import { UploadType } from "expo-file-system";

import { dropWorkoutDraft, keptWorkoutDrafts } from "../cache/account-cache.ts";
import {
  keepOnlyProgrammeMedia,
  settleSentMedia,
  unsentMediaFile,
} from "../cache/programme-media.ts";
import { isFreeNetwork } from "./films-outbox.ts";
import { setUnsent } from "./match-unsent.ts";
import { GIVEN_PROGRAMMES, retryDelay, shouldRetry } from "./query-client.ts";
import { data } from "./response.ts";

const PROGRAMMES_OUTBOX_KEY = ["programmesOutbox"] as const;
const MEDIA_OUTBOX_KEY = ["programmeMediaOutbox"] as const;
/** The drafts of the editor (account-cache.ts), which also have pictures and films. */
export const PROGRAMME_DRAFT = "programme:";

export interface UnsentProgramme {
  /** What the phone knows it by: the clientId of a new one, else the server's ID. */
  key: string;
  /** The server's ID; null until it has been received. */
  id: string | null;
  clientId: string;
  /** Whose it is. */
  personId: string;
  /** The revision it was changed from; null for a new one. */
  base: number | null;
  content: ProgrammeContent;
  /** New for each version written here. */
  stamp: number;
  /** The version that may have arrived although no answer came. */
  tried: ProgrammeContent | null;
  /** Why the server would not have it (a code); it stays until the person decides. */
  refused: string | null;
  /** It was changed elsewhere too: that version is the one in the query cache. */
  conflict: boolean;
}

export interface UnsentMedia {
  id: string;
  /** Whose programme it is for. */
  personId: string;
  kind: TrainingMediaKind;
  contentType: string;
  size: number;
  shows: TrainingMediaShows;
  keepSound: boolean;
  /** The server knows of it, so a programme may refer to it. */
  told: boolean;
  /** The person has said that mobile data may be used. */
  mobile: boolean;
  refused: string | null;
  /** In this programme, given to others: kept until it is sent, whatever is on the phone. */
  given?: string;
}

interface Unsent<T> {
  unsent: T[];
}
const NONE: Unsent<never> = { unsent: [] };

export const localProgrammesKey = (me: string) => ["programmesLocal", me] as const;
export const localMediaKey = (me: string) => ["programmeMediaLocal", me] as const;
// Below "myTraining", so that they go and are read again with the rest of it.
export const programmesKey = (me: string, personId: string) =>
  ["myTraining", "programmes", personId, me] as const;
export const programmeKey = (me: string, id: string) =>
  ["myTraining", "programme", id, me] as const;
export const mediaKey = (me: string, id: string) =>
  ["myTraining", "programmeMedia", id, me] as const;

/** One that a leader gave, as it is read at the leader's address: in the memory only (part B). */
export const givenKey = (me: string, id: string, viewing: string | null) =>
  [GIVEN_PROGRAMMES, "one", id, me, viewing] as const;
/** What is being written of one for one person: in the memory only. */
export const givenDraftKey = (key?: string) =>
  [GIVEN_PROGRAMMES, "draft", ...(key === undefined ? [] : [key])] as const;

export const unsentProgrammes = (client: QueryClient, me: string): UnsentProgramme[] =>
  client.getQueryData<Unsent<UnsentProgramme>>(localProgrammesKey(me))?.unsent ?? [];
export const unsentMedia = (client: QueryClient, me: string): UnsentMedia[] =>
  client.getQueryData<Unsent<UnsentMedia>>(localMediaKey(me))?.unsent ?? [];

const updateProgrammes = (
  client: QueryClient,
  me: string,
  change: (unsent: UnsentProgramme[]) => UnsentProgramme[],
) =>
  setUnsent<Unsent<UnsentProgramme>>(client, me, localProgrammesKey(me), (old = NONE) => ({
    unsent: change(old.unsent),
  }));
export const updateMedia = (
  client: QueryClient,
  me: string,
  change: (unsent: UnsentMedia[]) => UnsentMedia[],
) =>
  setUnsent<Unsent<UnsentMedia>>(client, me, localMediaKey(me), (old = NONE) => ({
    unsent: change(old.unsent),
  }));

const patchProgramme = (
  client: QueryClient,
  me: string,
  key: string,
  to: Partial<UnsentProgramme>,
) => updateProgrammes(client, me, (all) => all.map((p) => (p.key === key ? { ...p, ...to } : p)));
export const patchMedia = (client: QueryClient, me: string, id: string, to: Partial<UnsentMedia>) =>
  updateMedia(client, me, (all) => all.map((m) => (m.id === id ? { ...m, ...to } : m)));

export const mediaFileName = (media: Pick<UnsentMedia, "id" | "kind" | "contentType">): string =>
  `${media.id}.unsent.${media.kind === "picture" ? "jpg" : media.contentType === "video/quicktime" ? "mov" : "mp4"}`;

/** The same whatever the order of the fields: the server writes them in its own. */
const ordered = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(ordered)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, v]) => [k, ordered(v)]),
        )
      : value;
export const sameContent = (a: unknown, b: unknown): boolean =>
  JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));

// --- What the phone has of the server's --------------------------------------------------

const cachedProgrammes = (client: QueryClient, me: string): TrainingProgramme[] =>
  client
    .getQueryCache()
    .findAll({ queryKey: ["myTraining", "programme"] })
    .filter((q) => q.queryKey[3] === me)
    .flatMap((q) => (q.state.data as TrainingProgramme | null | undefined) ?? []);

/** What a leader or a friend gave: somebody else's words, and their pictures and films. */
// (Neither field is there in what an older app or server left on the phone.)
export const isCopy = (
  programme: Partial<Pick<TrainingProgramme, "given" | "fromFriend">>,
): boolean => Boolean(programme.given ?? programme.fromFriend);

/** A programme the phone has, by its ID or the clientId it was written with here. */
export const cachedProgramme = (client: QueryClient, me: string, id: string) =>
  cachedProgrammes(client, me).find((p) => p.id === id || p.clientId === id);

/** Puts what the server answered with where the screens read it. */
export function storeProgramme(client: QueryClient, me: string, saved: TrainingProgramme): void {
  client.setQueryData(programmeKey(me, saved.id), saved);
  client.setQueryData<TrainingProgrammes>(programmesKey(me, saved.personId), (list) => {
    if (!list) return list;
    const { title, sessions } = saved.content;
    const before = list.items.find((i) => i.id === saved.id);
    const item = {
      ...(before ?? { id: saved.id, lastDoneAt: null, canOpen: true }),
      title,
      sessions: sessions.length,
      updatedAt: saved.updatedAt,
      given: saved.given,
      fromFriend: saved.fromFriend,
    };
    return { ...list, items: [item, ...list.items.filter((i) => i.id !== saved.id)] };
  });
  void client.invalidateQueries({ queryKey: programmesKey(me, saved.personId) });
}

/**
 * After the list has been read: a programme that is not in it, or that one may
 * not open any more (the child has turned 13), is not on the phone either.
 * Null: the person's whole "My training" is gone.
 */
export function dropProgrammesNotIn(
  client: QueryClient,
  me: string,
  personId: string,
  items: TrainingProgrammes["items"] | null,
): void {
  const open = new Set(items?.filter((i) => i.canOpen).map((i) => i.id));
  for (const item of items ?? []) {
    if (item.fromFriend && !item.fromFriend.person)
      withoutFriend(client, me, item.id, item.fromFriend);
  }
  for (const p of cachedProgrammes(client, me)) {
    if (p.personId === personId && !open.has(p.id)) {
      dropWorkoutDraft(PROGRAMME_DRAFT + p.clientId);
      client.setQueryData(programmeKey(me, p.id), null);
    }
  }
  tidyProgrammeMedia(client, me);
}

/** A friend's copy when it is not said whose any more: only its text is left. */
function withoutFriend(
  client: QueryClient,
  me: string,
  id: string,
  fromFriend: FriendProgrammeOrigin,
): void {
  const key = programmeKey(me, id);
  const copy = client.getQueryData<TrainingProgramme | null>(key);
  if (!copy?.fromFriend) return;
  // As old as it was: the server has not been asked about the rest.
  const updatedAt = client.getQueryState(key)?.dataUpdatedAt;
  client.setQueryData(
    key,
    { ...copy, media: [], fromFriend },
    updatedAt === undefined ? {} : { updatedAt },
  );
}

/** One is not friends with this person any more, or with anybody (null). */
export function friendGone(client: QueryClient, me: string, friendId: string | null): void {
  const theirs = (origin: FriendProgrammeOrigin | null) =>
    origin?.person && (friendId === null || origin.person.personId === friendId)
      ? { ...origin, person: null, friendProgrammeId: null, newer: false }
      : null;
  for (const p of cachedProgrammes(client, me)) {
    const left = p.personId === me ? theirs(p.fromFriend) : null;
    if (left) withoutFriend(client, me, p.id, left);
  }
  client.setQueryData<TrainingProgrammes>(
    programmesKey(me, me),
    (list) =>
      list && {
        ...list,
        items: list.items.map((i) => ({ ...i, fromFriend: theirs(i.fromFriend) ?? i.fromFriend })),
      },
  );
  tidyProgrammeMedia(client, me);
}

/** A programme that somebody gave is not shown any more: neither are the copies of it. */
export function forgetCopiesOf(client: QueryClient, me: string, givenId: string): void {
  for (const p of cachedProgrammes(client, me)) {
    if (isCopy(p) && p.clientId === givenId) removeCached(client, me, p.id);
  }
}

/** The consent is taken back: what waits for the person goes too. */
export function forgetProgrammesOf(client: QueryClient, me: string, personId: string): void {
  updateProgrammes(client, me, (all) => all.filter((p) => p.personId !== personId));
  updateMedia(client, me, (all) => all.filter((m) => m.personId !== personId));
  dropProgrammesNotIn(client, me, personId, null);
}

/** Pictures and films that nothing on the phone has any more go, sent or not. */
export function tidyProgrammeMedia(client: QueryClient, me: string): void {
  const programmes = cachedProgrammes(client, me);
  const inMemory = (what: "one" | "draft") =>
    client
      .getQueriesData<unknown>({ queryKey: [GIVEN_PROGRAMMES, what] })
      .flatMap(([, found]) => found ?? []);
  const wanted = new Set([
    ...[
      ...programmes.filter((p) => !isCopy(p)).map((p) => p.content),
      ...unsentProgrammes(client, me).map((p) => p.content),
      ...[...keptWorkoutDrafts(PROGRAMME_DRAFT), ...inMemory("draft")].map(
        (d) => (d as { typed: ProgrammeContent }).typed,
      ),
    ].flatMap(programmeMediaIds),
    // Of what others gave only what they still show.
    ...[...programmes.filter(isCopy), ...(inMemory("one") as GivenProgramme[])].flatMap((p) =>
      p.media.map((m) => m.id),
    ),
    ...unsentMedia(client, me).flatMap((m) => (m.given ? [m.id] : [])),
  ]);
  if (unsentMedia(client, me).some((m) => !wanted.has(m.id))) {
    updateMedia(client, me, (all) => all.filter((m) => wanted.has(m.id)));
  }
  keepOnlyProgrammeMedia(me, wanted);
}

// --- What the person does ------------------------------------------------------------------

/** Saves a programme on the phone and sends it when there is coverage. */
export function saveProgramme(
  client: QueryClient,
  me: string,
  made: Pick<UnsentProgramme, "key" | "id" | "clientId" | "personId" | "base" | "content"> & {
    /** How it was when the editor was opened; null for a new one. */
    from: ProgrammeContent | null;
  },
): void {
  const { from, ...write } = made;
  const waits = unsentProgrammes(client, me).some((p) => p.key === write.key);
  // Opened and saved as it was: no new version of it, which could be in another's way.
  if (!waits && from && sameContent(from, write.content)) return tidyProgrammeMedia(client, me);
  const there = cachedProgramme(client, me, write.id ?? write.clientId);
  // Sent while it was being changed here: that is what it was changed from. A
  // new one that is another by now was changed from its first version.
  const base =
    there && from && sameContent(there.content, from)
      ? there.revision
      : (write.base ?? (there ? 1 : null));
  updateProgrammes(client, me, (all) => {
    const before = all.find((p) => p.key === write.key);
    const next: UnsentProgramme = {
      tried: null,
      ...before,
      ...write,
      id: write.id ?? before?.id ?? there?.id ?? null,
      base: before?.base ?? base,
      stamp: (before?.stamp ?? 0) + 1,
      refused: null,
      conflict: false,
    };
    return before ? all.map((p) => (p === before ? next : p)) : [...all, next];
  });
  tidyProgrammeMedia(client, me);
  flushProgrammes(client, me);
}

/** Which of the two versions is to be: the one written here, or the other. */
export function chooseVersion(
  client: QueryClient,
  me: string,
  key: string,
  version: "mine" | "theirs",
): void {
  const unsent = unsentProgrammes(client, me).find((p) => p.key === key);
  if (!unsent) return;
  if (version === "theirs") return discardProgramme(client, me, key);
  const there = cachedProgramme(client, me, unsent.id ?? unsent.clientId);
  patchProgramme(client, me, key, {
    base: there?.revision ?? unsent.base,
    stamp: unsent.stamp + 1,
    conflict: false,
    refused: null,
  });
  flushProgrammes(client, me);
}

/** Throws away what was written here and not sent. */
export function discardProgramme(client: QueryClient, me: string, key: string): void {
  updateProgrammes(client, me, (all) => all.filter((p) => p.key !== key));
  tidyProgrammeMedia(client, me);
}

/**
 * The programme was deleted elsewhere: what was written here becomes a new
 * one. Its pictures and films went with the old one, but for those still here.
 */
export function saveAsNew(client: QueryClient, me: string, key: string, clientId: string): void {
  const here = new Set(unsentMedia(client, me).map((m) => m.id));
  updateProgrammes(client, me, (all) =>
    all.map((p) =>
      p.key === key
        ? {
            ...p,
            key: clientId,
            id: null,
            clientId,
            base: null,
            tried: null,
            refused: null,
            conflict: false,
            stamp: p.stamp + 1,
            content: {
              ...p.content,
              sessions: p.content.sessions.map((s) => ({
                ...s,
                exercises: s.exercises.map((e) => ({
                  ...e,
                  media: e.media.filter((m) => here.has(m.mediaId)),
                })),
              })),
            },
          }
        : p,
    ),
  );
  tidyProgrammeMedia(client, me);
  flushProgrammes(client, me);
}

// --- Sending --------------------------------------------------------------------------------

/** What the server would refuse again. */
const refusal = (error: unknown): string | null => {
  if (!(error instanceof ApiError) || ![400, 403, 404, 409, 413, 422].includes(error.status)) {
    return null;
  }
  const detail = error.problem?.detail;
  if (detail && /^[a-z0-9_]+$/.test(detail)) return detail;
  return error.status === 404 ? "not_found" : "failed";
};

async function tellMedia(client: QueryClient, api: ApiClient, me: string, media: UnsentMedia) {
  const { id, personId, kind, contentType, size, shows, keepSound } = media;
  const answer = data(
    await api.POST("/api/v1/me/training-media", {
      body: { id, personId, kind, contentType, size, shows, keepSound },
    }),
  );
  patchMedia(client, me, id, { told: true, refused: null });
  return answer;
}

/** Before what refers to them is sent: the server has to know of its pictures and films. */
export async function tellMediaOf(
  client: QueryClient,
  api: ApiClient,
  me: string,
  content: ProgrammeContent,
): Promise<void> {
  const wanted = new Set(programmeMediaIds(content));
  for (const media of unsentMedia(client, me)) {
    if (!wanted.has(media.id) || media.told) continue;
    try {
      await tellMedia(client, api, me, media);
    } catch (error) {
      const refused = refusal(error);
      if (refused !== null) patchMedia(client, me, media.id, { refused });
      throw error;
    }
  }
}

/** Sends one version; what the server has now. */
async function sendProgramme(
  client: QueryClient,
  api: ApiClient,
  me: string,
  unsent: UnsentProgramme,
): Promise<TrainingProgramme> {
  await tellMediaOf(client, api, me, unsent.content);
  if (unsent.id === null || unsent.base === null) {
    return data(
      await api.POST("/api/v1/me/training-programmes", {
        body: { clientId: unsent.clientId, personId: unsent.personId, content: unsent.content },
      }),
    );
  }
  return data(
    await api.PUT("/api/v1/me/training-programmes/{trainingProgrammeId}", {
      params: { path: { trainingProgrammeId: unsent.id } },
      body: { revision: unsent.base, content: unsent.content },
    }),
  );
}

async function sendAll(client: QueryClient, api: ApiClient, me: string): Promise<void> {
  const now = (key: string) => unsentProgrammes(client, me).find((p) => p.key === key);
  /**
   * The server has a version of it: `all` when it is the one that was sent.
   * What was written after that still waits.
   */
  const received = (sent: UnsentProgramme, saved: TrainingProgramme, all: boolean) => {
    storeProgramme(client, me, saved);
    const left = now(sent.key);
    if (all && left?.stamp === sent.stamp) {
      updateProgrammes(client, me, (rest) => rest.filter((p) => p.key !== sent.key));
    } else {
      patchProgramme(client, me, sent.key, { id: saved.id, base: saved.revision, tried: null });
    }
    tidyProgrammeMedia(client, me);
    flushProgrammeMedia(client, me);
    return left !== undefined;
  };
  for (;;) {
    const unsent = unsentProgrammes(client, me).find((p) => p.refused === null && !p.conflict);
    if (!unsent) return;
    const { key, tried } = unsent;
    try {
      // On the disk before it is sent: the answer may be lost, not the version.
      patchProgramme(client, me, key, { tried: unsent.content });
      const saved = await sendProgramme(client, api, me, unsent);
      // A new one that had arrived before is answered with as it is now: an
      // earlier version from here, or one changed elsewhere since.
      const all = unsent.id !== null || sameContent(saved.content, unsent.content);
      if (!all && saved.revision > 1 && !sameContent(saved.content, tried) && now(key)) {
        storeProgramme(client, me, saved);
        patchProgramme(client, me, key, { id: saved.id, conflict: true, tried: null });
        continue;
      }
      if (!received(unsent, saved, all) && unsent.id === null) {
        // Deleted here while it was on its way.
        await api.DELETE("/api/v1/me/training-programmes/{trainingProgrammeId}", {
          params: { path: { trainingProgrammeId: saved.id } },
        });
        removeCached(client, me, saved.id);
      }
    } catch (error) {
      const refused = refusal(error);
      if (refused === null) {
        // Not known whether it arrived; an earlier version may have.
        throw error;
      }
      if (refused !== "training_programme_changed" || unsent.id === null) {
        // Written again meanwhile: that version has not been refused.
        const same = now(key)?.stamp === unsent.stamp;
        patchProgramme(client, me, key, { tried, ...(same ? { refused } : {}) });
        continue;
      }
      let there: TrainingProgramme;
      try {
        there = data(
          await api.GET("/api/v1/me/training-programmes/{trainingProgrammeId}", {
            params: { path: { trainingProgrammeId: unsent.id } },
          }),
        );
      } catch (again) {
        const gone = refusal(again);
        if (gone === null) throw again;
        patchProgramme(client, me, key, { refused: gone });
        continue;
      }
      // It was this phone's own version, whose answer never came.
      const all = sameContent(there.content, unsent.content);
      if (all || sameContent(there.content, tried)) {
        received(unsent, there, all);
        continue;
      }
      storeProgramme(client, me, there);
      patchProgramme(client, me, key, { conflict: true, tried: null });
    }
  }
}

/** One at a time: the outbox may ask for it too (`programmeIdOnServer`). */
const sending = new WeakMap<QueryClient, Promise<void>>();
export function sendProgrammes(client: QueryClient, api: ApiClient, me: string): Promise<void> {
  const now = sending.get(client);
  if (now) return now;
  const run = sendAll(client, api, me).finally(() => sending.delete(client));
  sending.set(client, run);
  return run;
}

/**
 * The server's ID of the programme a workout was done from: a new programme is
 * sent first. Null when the server would not have it; the workout is saved
 * anyway.
 */
export async function programmeIdOnServer(
  client: QueryClient,
  api: ApiClient,
  known: string,
): Promise<string | null> {
  for (const query of client.getQueryCache().findAll({ queryKey: ["programmesLocal"] })) {
    const me = query.queryKey[1] as string;
    const find = () => unsentProgrammes(client, me).find((p) => p.key === known);
    const unsent = find();
    if (!unsent) continue;
    if (unsent.id === null && unsent.refused === null) await sendProgrammes(client, api, me);
    const after = find();
    if (after) return after.id;
  }
  for (const query of client.getQueryCache().findAll({ queryKey: ["myTraining", "programme"] })) {
    const programme = query.state.data as TrainingProgramme | null | undefined;
    if (programme?.clientId === known) return programme.id;
  }
  return known;
}

/** Deleted on the server: not on the phone either. */
export function removeCached(client: QueryClient, me: string, id: string): void {
  const gone = cachedProgramme(client, me, id);
  if (gone) dropWorkoutDraft(PROGRAMME_DRAFT + gone.clientId);
  client.setQueryData(programmeKey(me, id), null);
  updateProgrammes(client, me, (all) => all.filter((p) => p.id !== id));
  for (const query of client
    .getQueryCache()
    .findAll({ queryKey: ["myTraining", "programmes"] })
    .filter((q) => q.queryKey[3] === me)) {
    client.setQueryData<TrainingProgrammes>(
      query.queryKey,
      (list) => list && { ...list, items: list.items.filter((i) => i.id !== id) },
    );
  }
  tidyProgrammeMedia(client, me);
}

const maySend = (media: UnsentMedia, free: boolean) =>
  media.refused === null && (media.kind === "picture" || free || media.mobile);

async function sendOneMedia(client: QueryClient, api: ApiClient, me: string, media: UnsentMedia) {
  const name = mediaFileName(media);
  const { media: told, upload } = await tellMedia(client, api, me, media);
  let state: TrainingMedia = told;
  // Null: the server has the file already, this is a repeat.
  if (upload) {
    const file = unsentMediaFile(me, name);
    if (!file) return patchMedia(client, me, media.id, { refused: "training_media_not_sent" });
    const put = await file
      .createUploadTask(upload.url, {
        httpMethod: "PUT",
        uploadType: UploadType.BINARY_CONTENT,
        headers: upload.headers,
        sessionType: "foreground",
      })
      .uploadAsync();
    // An address that is too old too: asking again gives a new one.
    if (put.status < 200 || put.status >= 300) throw new Error(`upload failed: ${put.status}`);
    state = data(
      await api.POST("/api/v1/me/training-media/{trainingMediaId}/sent", {
        params: { path: { trainingMediaId: media.id } },
      }),
    );
  }
  // Taken out of the programme meanwhile: its file is gone already.
  await settleSentMedia(me, { id: media.id, name, kind: media.kind });
  client.setQueryData(mediaKey(me, media.id), state);
  updateMedia(client, me, (all) => all.filter((m) => m.id !== media.id));
  // What others have been given is not on the giver's phone for its own sake.
  if (media.given) tidyProgrammeMedia(client, me);
}

/** Sends what may be sent on this network, in order. */
export async function sendProgrammeMedia(
  client: QueryClient,
  api: ApiClient,
  me: string,
): Promise<void> {
  for (;;) {
    const free = isFreeNetwork(await NetInfo.fetch());
    const media = unsentMedia(client, me).find((m) => maySend(m, free));
    if (!media) return;
    try {
      await sendOneMedia(client, api, me, media);
    } catch (error) {
      const refused = refusal(error);
      if (refused === null) throw error;
      patchMedia(client, me, media.id, { refused });
    }
  }
}

// --- Started by the session ---------------------------------------------------------------------

/** Registered before the persisted cache is restored, as the outbox (outbox.ts). */
export function registerProgrammes(client: QueryClient, api: ApiClient): void {
  for (const key of ["programmesLocal", "programmeMediaLocal"]) {
    client.setQueryDefaults([key], {
      gcTime: Number.POSITIVE_INFINITY,
      staleTime: Number.POSITIVE_INFINITY,
    });
  }
  const retry = (count: number, error: unknown) =>
    error instanceof ApiError ? shouldRetry(count, error) : count < 10;
  client.setMutationDefaults(PROGRAMMES_OUTBOX_KEY, {
    mutationFn: ({ me }: { me: string }) => sendProgrammes(client, api, me),
    scope: { id: "programmes" },
    retry,
    retryDelay,
  });
  client.setMutationDefaults(MEDIA_OUTBOX_KEY, {
    mutationFn: ({ me }: { me: string }) => sendProgrammeMedia(client, api, me),
    scope: { id: "programmeMedia" },
    retry,
    retryDelay,
  });
}

/** Starts a sender unless it runs, which also takes what is added meanwhile. */
function start(client: QueryClient, key: readonly string[], me: string): void {
  const mutations = client.getMutationCache();
  if (mutations.find({ mutationKey: key, status: "pending" })) return;
  mutations
    .build<unknown, Error, { me: string }, unknown>(
      client,
      client.defaultMutationOptions({ mutationKey: key }),
    )
    .execute({ me })
    .catch(() => undefined);
}

export function flushProgrammes(client: QueryClient, me: string): void {
  if (unsentProgrammes(client, me).some((p) => p.refused === null && !p.conflict)) {
    start(client, PROGRAMMES_OUTBOX_KEY, me);
  }
}
export function flushProgrammeMedia(client: QueryClient, me: string): void {
  if (unsentMedia(client, me).some((m) => m.refused === null)) start(client, MEDIA_OUTBOX_KEY, me);
}

/** With coverage again, and at the start. */
export function flushAllProgrammes(client: QueryClient, me: string): void {
  flushProgrammes(client, me);
  flushProgrammeMedia(client, me);
}

/** Films go when the phone gets on Wi-Fi; returns how to stop listening. */
export const watchProgrammeNetwork = (client: QueryClient, me: string): (() => void) =>
  NetInfo.addEventListener((state) => {
    if (isFreeNetwork(state)) flushProgrammeMedia(client, me);
  });

/** At the start: files that nothing on the phone has go, and what waits is sent. */
export function restoreProgrammes(client: QueryClient, me: string): void {
  tidyProgrammeMedia(client, me);
  flushAllProgrammes(client, me);
}
