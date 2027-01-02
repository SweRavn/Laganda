// SPDX-License-Identifier: AGPL-3.0-only
// The persisted query cache (ADR 0028) and what waits to be sent: MMKV files
// per account, encrypted with a random key kept in the secure store, in the
// app's cache directory (never in iCloud or Android backups). They hold names
// of protected people for viewers allowed to see them, so they are wiped with
// their key on logout and when another account logs in, and are never logged.
//
// The phone may end the app at any moment, also in the middle of a write, and
// MMKV then throws away everything in that file. The queries are written as
// much as once a second, so they have two files and every write goes to the
// one that was not written last: one of them is always whole. What waits to
// be sent, which is nowhere else, is in a file of its own.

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

const FILES = {
  a: (personId: string) => `query-cache-${personId}`,
  b: (personId: string) => `query-cache-${personId}.b`,
  /** Which of the two was written last. */
  last: (personId: string) => `query-cache-${personId}.last`,
  unsent: (personId: string) => `unsent-${personId}`,
} as const;
type Name = keyof typeof FILES;
const NAMES = Object.keys(FILES) as Name[];

const instanceId = (name: Name, personId: string, server?: Server) =>
  named(FILES[name](personId), server);
export const cacheKeyName = (personId: string, server?: Server) =>
  named(`laganda.cache-key.${personId}`, server);
const cacheDir = (server?: Server) =>
  `${Paths.cache.uri.replace(/^file:\/\//, "")}${named("mmkv", server)}`;

const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

const openFile = (name: Name, personId: string, key: string, server?: Server): MMKV =>
  createMMKV({
    id: instanceId(name, personId, server),
    path: cacheDir(server),
    encryptionKey: key,
    encryptionType: "AES-256",
    // Of a damaged file, whatever can be read: it is nowhere else.
    ...(name === "unsent" ? { recoveryStrategy: "recover-on-error" as const } : {}),
  });

/** `mmkv`: what waits to be sent; `clear`: all of the account's files. */
let open: { personId: string; mmkv: MMKV; clear: () => void } | null = null;

/** JSON from a file that may have been damaged: null and not an error at the app's start. */
function parsed(key: string): unknown {
  try {
    return JSON.parse(open?.mmkv.getString(key) ?? "null") as unknown;
  } catch {
    return null;
  }
}

const QUERIES = "queries";
const MOVED = "moved";

/** Until July 2027: an older version kept what waits to be sent among the queries. */
function moveUnsent(from: MMKV, to: MMKV): void {
  const there = new Set(to.getAllKeys());
  for (const key of from.getAllKeys()) {
    if (key === QUERIES) continue;
    const value =
      key.startsWith(RECORDING) || key.startsWith(PICTURE)
        ? from.getBuffer(key)
        : from.getString(key);
    if (value !== undefined && !there.has(key)) to.set(key, value);
    from.remove(key);
  }
}

export async function openAccountCache(
  personId: string,
  secure: SecureStorage,
): Promise<KeyValueStorage> {
  // Whose keys to delete when the test server's data goes (test-data.ts).
  if (ON_TEST_SERVER) serverState.rememberTestPerson(personId);
  const kept = await secure.get(cacheKeyName(personId));
  // 24 random bytes → 32 characters: the AES-256 key size.
  const key = kept ?? toBase64Url(getRandomBytes(24));
  if (!kept) await secure.set(cacheKeyName(personId), key);

  // Opened when first needed: reading a file that is not used would only make the start slower.
  const files = new Map<Name, MMKV>();
  const file = (name: Name): MMKV => {
    const known = files.get(name);
    if (known) return known;
    const mmkv = openFile(name, personId, key);
    files.set(name, mmkv);
    return mmkv;
  };
  const clear = () => {
    for (const name of NAMES) file(name).clearAll();
  };
  // Files of an earlier login, whose key is gone.
  if (!kept) clear();
  if (!file("last").getBoolean(MOVED)) {
    moveUnsent(file("a"), file("unsent"));
    file("last").set(MOVED, true);
  }
  open = { personId, mmkv: file("unsent"), clear };

  const written = (): "a" | "b" => (file("last").getString(QUERIES) === "b" ? "b" : "a");
  const other = (name: "a" | "b") => (name === "a" ? "b" : "a");
  return {
    getItem: (k) => file(written()).getString(k) ?? file(other(written())).getString(k) ?? null,
    setItem: (k, value) => {
      const next = other(written());
      file(next).set(k, value);
      file("last").set(QUERIES, next);
    },
    removeItem: (k) => {
      file("a").remove(k);
      file("b").remove(k);
    },
  };
}

/** Deletes an account's cache and its key, its sheet music, training pictures, films, programmes' media and copies of plans. */
export async function wipeAccountCache(personId: string, secure: SecureStorage): Promise<void> {
  if (open?.personId === personId) {
    open.clear();
    open = null;
  }
  for (const name of NAMES) deleteMMKV(instanceId(name, personId));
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
  for (const name of NAMES) openFile(name, personId, key, "test").clearAll();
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
      data: parsed(k),
    }))
    .filter(({ data }) => data !== null);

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
    .map(parsed)
    .filter((write) => write !== null);

// --- What one writes in the forum until it is sent (P3.42 part B) --------------------------

const FORUM = "forum-draft:";

export function keepForumDraft(key: string, draft: unknown): void {
  open?.mmkv.set(FORUM + key, JSON.stringify(draft));
}
export const keptForumDraft = (key: string): unknown => parsed(FORUM + key);
export const dropForumDraft = (key: string): void => {
  open?.mmkv.remove(FORUM + key);
};
/** Those for forums on other subjects that one is no longer in. */
export const dropForumDrafts = (which: (forumId: string) => boolean): void => {
  for (const k of open?.mmkv.getAllKeys() ?? []) {
    if (!k.startsWith(FORUM)) continue;
    const draft = parsed(k) as { forumId?: string } | null;
    if (draft?.forumId && which(draft.forumId)) open?.mmkv.remove(k);
  }
};

// --- What one fills in about moving a match until it is sent (P3.42 part D) -----------------

const MATCH_MOVE = "match-move-draft:";

/** `until`: when it can no longer be sent (an ISO time). */
export function keepMatchMoveDraft(key: string, draft: { until: string }): void {
  open?.mmkv.set(MATCH_MOVE + key, JSON.stringify(draft));
}
export const keptMatchMoveDraft = (key: string): unknown => parsed(MATCH_MOVE + key);
export const dropMatchMoveDraft = (key: string): void => {
  open?.mmkv.remove(MATCH_MOVE + key);
};
export const dropOldMatchMoveDrafts = (now: number): void => {
  for (const k of open?.mmkv.getAllKeys() ?? []) {
    if (!k.startsWith(MATCH_MOVE)) continue;
    const draft = parsed(k) as { until?: string } | null;
    if (!(Date.parse(draft?.until ?? "") > now)) open?.mmkv.remove(k);
  }
};

// --- A workout at the gym that is not saved yet (P3.25 part C) -----------------------------

/** An hour of sets: kept while the phone is in a pocket and the app is closed by it. */
const WORKOUT = "workout-draft:";

export function keepWorkoutDraft(key: string, draft: unknown): void {
  open?.mmkv.set(WORKOUT + key, JSON.stringify(draft));
}
export const keptWorkoutDraft = (key: string): unknown => parsed(WORKOUT + key);
export const dropWorkoutDraft = (key: string): void => {
  open?.mmkv.remove(WORKOUT + key);
};
/** Those whose key begins so (a training programme that is being written, P3.38). */
export const keptWorkoutDrafts = (prefix: string): unknown[] =>
  (open?.mmkv.getAllKeys() ?? []).filter((k) => k.startsWith(WORKOUT + prefix)).map(parsed);
/** What is not to be kept any more is not on the phone either: all, or those whose key begins so. */
export const dropWorkoutDrafts = (prefix = ""): void => {
  for (const k of open?.mmkv.getAllKeys() ?? []) {
    if (k.startsWith(WORKOUT + prefix)) open?.mmkv.remove(k);
  }
};

// --- What one writes in an announcement or an exercise until it is sent (P3.28 part D) -----

const TEXT_DRAFT = "text-draft:";
const TEXT_PICTURE = "text-picture:";

export interface KeptText {
  at: number;
  pictures: { id: string }[];
}
export function keepTextDraft(key: string, draft: KeptText): void {
  open?.mmkv.set(TEXT_DRAFT + key, JSON.stringify(draft));
}
export const keptTextDraft = (key: string): unknown => parsed(TEXT_DRAFT + key);
export const dropTextDraft = (key: string): void => {
  open?.mmkv.remove(TEXT_DRAFT + key);
};
/** Those last written before then. */
export const dropOldTextDrafts = (before: number): void => {
  for (const k of open?.mmkv.getAllKeys() ?? []) {
    if (!k.startsWith(TEXT_DRAFT)) continue;
    const draft = parsed(k) as { at?: number } | null;
    if (!((draft?.at ?? 0) >= before)) open?.mmkv.remove(k);
  }
};
/** The pictures that the drafts have. */
export const keptTextDraftPictures = (): string[] =>
  (open?.mmkv.getAllKeys() ?? [])
    .filter((k) => k.startsWith(TEXT_DRAFT))
    .flatMap((k) => (parsed(k) as { pictures?: { id: string }[] } | null)?.pictures ?? [])
    .map((p) => p.id);

/** Keeps a picture encrypted until it is sent; false when no account's cache is open. */
export function keepTextPicture(id: string, bytes: ArrayBuffer): boolean {
  if (!open) return false;
  open.mmkv.set(TEXT_PICTURE + id, bytes);
  return true;
}
export const keptTextPicture = (id: string): ArrayBuffer | null =>
  open?.mmkv.getBuffer(TEXT_PICTURE + id) ?? null;
export const dropTextPicture = (id: string): void => {
  open?.mmkv.remove(TEXT_PICTURE + id);
};
export const keptTextPictures = (): string[] =>
  (open?.mmkv.getAllKeys() ?? [])
    .filter((k) => k.startsWith(TEXT_PICTURE))
    .map((k) => k.slice(TEXT_PICTURE.length));
