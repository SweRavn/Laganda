// SPDX-License-Identifier: AGPL-3.0-only
// The persisted query cache (ADR 0028): one MMKV instance per account,
// encrypted with a random key kept in the secure store, in the app's cache
// directory (never in iCloud or Android backups). It holds names of
// protected people for viewers allowed to see them, so it is wiped with its
// key on logout and when another account logs in, and it is never logged.

import { getRandomBytes } from "expo-crypto";
import { Paths } from "expo-file-system";
import { createMMKV, deleteMMKV, type MMKV } from "react-native-mmkv";

import type { SecureStorage } from "../auth/tokens.ts";
import { named, ON_TEST_SERVER, type Server, serverState } from "../server.ts";
import { wipeFilms } from "./films.ts";
import { clearPlanCopies } from "./plan-copies.ts";
import { wipeProgrammeMedia } from "./programme-media.ts";
import { wipeSheetMusic } from "./sheet-music.ts";
import { wipeTrainingPictures } from "./training-pictures.ts";

/** Bump when the cached data's shape changes so old caches are discarded. */
export const CACHE_SCHEMA_VERSION = 1;

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const instanceId = (personId: string, server?: Server) => named(`query-cache-${personId}`, server);
export const cacheKeyName = (personId: string, server?: Server) =>
  named(`laganda.cache-key.${personId}`, server);
const cacheDir = (server?: Server) =>
  `${Paths.cache.uri.replace(/^file:\/\//, "")}${named("mmkv", server)}`;

const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

let open: { personId: string; mmkv: MMKV } | null = null;

export async function openAccountCache(
  personId: string,
  secure: SecureStorage,
): Promise<KeyValueStorage> {
  // Whose keys to delete when the test server's data goes (test-data.ts).
  if (ON_TEST_SERVER) serverState.rememberTestPerson(personId);
  let key = await secure.get(cacheKeyName(personId));
  if (!key) {
    // 24 random bytes → 32 characters: the AES-256 key size.
    key = toBase64Url(getRandomBytes(24));
    await secure.set(cacheKeyName(personId), key);
  }
  const mmkv = createMMKV({
    id: instanceId(personId),
    path: cacheDir(),
    encryptionKey: key,
    encryptionType: "AES-256",
  });
  open = { personId, mmkv };
  return {
    getItem: (k) => mmkv.getString(k) ?? null,
    setItem: (k, value) => mmkv.set(k, value),
    removeItem: (k) => {
      mmkv.remove(k);
    },
  };
}

/** Deletes an account's cache and its key, its sheet music, training pictures, films, programmes' media and copies of plans. */
export async function wipeAccountCache(personId: string, secure: SecureStorage): Promise<void> {
  if (open?.personId === personId) {
    open.mmkv.clearAll();
    open = null;
  }
  deleteMMKV(instanceId(personId));
  wipeSheetMusic(personId);
  wipeTrainingPictures(personId);
  wipeFilms(personId);
  wipeProgrammeMedia(personId);
  clearPlanCopies();
  await secure.delete(cacheKeyName(personId));
}

/**
 * A test server's cache, from production (S.4). Emptied and not only deleted
 * with its file: the native library keeps what it has opened until the
 * process ends, also when the app's JavaScript starts again.
 */
export async function wipeTestCache(personId: string, secure: SecureStorage): Promise<void> {
  const key = await secure.get(cacheKeyName(personId, "test"));
  if (!key) return;
  createMMKV({
    id: instanceId(personId, "test"),
    path: cacheDir("test"),
    encryptionKey: key,
    encryptionType: "AES-256",
  }).clearAll();
  await secure.delete(cacheKeyName(personId, "test"));
}

// --- Recordings that are not sent yet (P3.22 part B) -----------------------------------

/** Apart from the queries' key, which is written again at every change. */
const RECORDING = "recording:";

/** Keeps a recording encrypted until it is sent; false when no account's cache is open. */
export function keepRecording(id: string, bytes: ArrayBuffer): boolean {
  if (!open) return false;
  open.mmkv.set(RECORDING + id, bytes);
  return true;
}
export const keptRecording = (id: string): ArrayBuffer | null =>
  open?.mmkv.getBuffer(RECORDING + id) ?? null;
export const dropRecording = (id: string): void => {
  open?.mmkv.remove(RECORDING + id);
};
export const keptRecordings = (): string[] =>
  (open?.mmkv.getAllKeys() ?? [])
    .filter((k) => k.startsWith(RECORDING))
    .map((k) => k.slice(RECORDING.length));

// --- Pictures of posts that are not sent yet (P3.11 part C) ----------------------------

const PICTURE = "post-picture:";

/** Keeps a picture encrypted until it is sent; false when no account's cache is open. */
export function keepPicture(id: string, bytes: ArrayBuffer): boolean {
  if (!open) return false;
  open.mmkv.set(PICTURE + id, bytes);
  return true;
}
export const keptPicture = (id: string): ArrayBuffer | null =>
  open?.mmkv.getBuffer(PICTURE + id) ?? null;
export const dropPicture = (id: string): void => {
  open?.mmkv.remove(PICTURE + id);
};
export const keptPictures = (): string[] =>
  (open?.mmkv.getAllKeys() ?? [])
    .filter((k) => k.startsWith(PICTURE))
    .map((k) => k.slice(PICTURE.length));

// --- What a match has recorded and not sent (P3.22) --------------------------------------

/**
 * Apart from the queries' key, which is written at most once a second: a tap
 * just before the app dies would be lost there.
 */
const UNSENT = "unsent:";

export interface Unsent {
  /** The query that holds it. */
  key: readonly string[];
  data: unknown;
}

/** Written at once; nothing when another account's cache is open, or none. */
export function keepUnsent(personId: string, unsent: Unsent): void {
  if (open?.personId !== personId) return;
  open.mmkv.set(UNSENT + JSON.stringify(unsent.key), JSON.stringify(unsent.data));
}
export const dropUnsent = (key: readonly string[]): void => {
  open?.mmkv.remove(UNSENT + JSON.stringify(key));
};
export const keptUnsent = (): Unsent[] =>
  (open?.mmkv.getAllKeys() ?? [])
    .filter((k) => k.startsWith(UNSENT))
    .map((k) => ({
      key: JSON.parse(k.slice(UNSENT.length)) as string[],
      data: JSON.parse(open?.mmkv.getString(k) ?? "null") as unknown,
    }));

// --- Writes of the outbox that are not sent (P1.5) -----------------------------------------

/** Each by itself and at once, for the same reason. */
const WRITE = "write:";

export function keepWrite(write: { key: string }): void {
  open?.mmkv.set(WRITE + write.key, JSON.stringify(write));
}
export const dropWrite = (key: string): void => {
  open?.mmkv.remove(WRITE + key);
};
export const keptWrites = (): unknown[] =>
  (open?.mmkv.getAllKeys() ?? [])
    .filter((k) => k.startsWith(WRITE))
    .map((k) => JSON.parse(open?.mmkv.getString(k) ?? "null") as unknown)
    .filter((write) => write !== null);

// --- What one writes in the forum until it is sent (P3.42 part B) --------------------------

const FORUM = "forum-draft:";

export function keepForumDraft(key: string, draft: unknown): void {
  open?.mmkv.set(FORUM + key, JSON.stringify(draft));
}
export const keptForumDraft = (key: string): unknown =>
  JSON.parse(open?.mmkv.getString(FORUM + key) ?? "null") as unknown;
export const dropForumDraft = (key: string): void => {
  open?.mmkv.remove(FORUM + key);
};
/** Those for forums on other subjects that one is no longer in. */
export const dropForumDrafts = (which: (forumId: string) => boolean): void => {
  for (const k of open?.mmkv.getAllKeys() ?? []) {
    if (!k.startsWith(FORUM)) continue;
    const draft = JSON.parse(open?.mmkv.getString(k) ?? "null") as { forumId?: string } | null;
    if (draft?.forumId && which(draft.forumId)) open?.mmkv.remove(k);
  }
};

// --- What one fills in about moving a match until it is sent (P3.42 part D) -----------------

const MATCH_MOVE = "match-move-draft:";

/** `until`: when it can no longer be sent (an ISO time). */
export function keepMatchMoveDraft(key: string, draft: { until: string }): void {
  open?.mmkv.set(MATCH_MOVE + key, JSON.stringify(draft));
}
export const keptMatchMoveDraft = (key: string): unknown =>
  JSON.parse(open?.mmkv.getString(MATCH_MOVE + key) ?? "null") as unknown;
export const dropMatchMoveDraft = (key: string): void => {
  open?.mmkv.remove(MATCH_MOVE + key);
};
export const dropOldMatchMoveDrafts = (now: number): void => {
  for (const k of open?.mmkv.getAllKeys() ?? []) {
    if (!k.startsWith(MATCH_MOVE)) continue;
    const draft = JSON.parse(open?.mmkv.getString(k) ?? "null") as { until?: string } | null;
    if (!(Date.parse(draft?.until ?? "") > now)) open?.mmkv.remove(k);
  }
};

// --- A workout at the gym that is not saved yet (P3.25 part C) -----------------------------

/** An hour of sets: kept while the phone is in a pocket and the app is closed by it. */
const WORKOUT = "workout-draft:";

export function keepWorkoutDraft(key: string, draft: unknown): void {
  open?.mmkv.set(WORKOUT + key, JSON.stringify(draft));
}
export const keptWorkoutDraft = (key: string): unknown =>
  JSON.parse(open?.mmkv.getString(WORKOUT + key) ?? "null") as unknown;
export const dropWorkoutDraft = (key: string): void => {
  open?.mmkv.remove(WORKOUT + key);
};
/** Those whose key begins so (a training programme that is being written, P3.38). */
export const keptWorkoutDrafts = (prefix: string): unknown[] =>
  (open?.mmkv.getAllKeys() ?? [])
    .filter((k) => k.startsWith(WORKOUT + prefix))
    .map((k) => JSON.parse(open?.mmkv.getString(k) ?? "null") as unknown);
/** What is not to be kept any more is not on the phone either: all, or those whose key begins so. */
export const dropWorkoutDrafts = (prefix = ""): void => {
  for (const k of open?.mmkv.getAllKeys() ?? []) {
    if (k.startsWith(WORKOUT + prefix)) open?.mmkv.remove(k);
  }
};
