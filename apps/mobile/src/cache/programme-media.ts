// SPDX-License-Identifier: AGPL-3.0-only
// The pictures and films of one's own training programmes on the phone (P3.38,
// ADR 0100): in the app's cache directory (never among the phone's pictures,
// never in a backup), a directory per account. A file is named by its media's
// ID, never by its address, which works for minutes. Two kinds: what this
// phone has made and not sent, and what has been fetched to be there without
// coverage. A file is here only while a programme on the phone has it
// (keepOnlyProgrammeMedia), and all of them go with the account's cache.

import { TRAINING_MEDIA_SECONDS } from "@laganda/shared";
import { Directory, File, Paths } from "expo-file-system";

import { named } from "../server.ts";

/** Films fetched beforehand, together: more than this is fetched when it is played. */
export const FILMS_AHEAD_BYTES = 300 * 1024 * 1024;
const UUID = 36;

/** A picture, a film's still, or the film. The player tells a film by its name's end. */
export type KeptPart = "picture" | "still" | "film";
const ENDS: Record<KeptPart, string> = {
  picture: ".picture",
  still: ".still",
  film: ".film.mp4",
};

const own = (personId: string) => new Directory(Paths.cache, named("programme-media"), personId);
const file = (personId: string, name: string) => new File(own(personId), name);

// --- What this phone made ---------------------------------------------------------------

/** Moves what the camera or the resizing left into the app's own directory; its size. */
export async function keepUnsentMedia(
  personId: string,
  name: string,
  uri: string,
): Promise<number> {
  own(personId).create({ intermediates: true, idempotent: true });
  await new File(uri).move(file(personId, name));
  return file(personId, name).size;
}

/** The file to send; null when the system has taken it. */
export function unsentMediaFile(personId: string, name: string): File | null {
  const kept = file(personId, name);
  return kept.exists ? kept : null;
}

/** After it is sent: a picture stays to be shown, a film is fetched again as others see it. */
export async function settleSentMedia(
  personId: string,
  { id, name, kind }: { id: string; name: string; kind: "picture" | "film" },
): Promise<void> {
  const sent = unsentMediaFile(personId, name);
  if (!sent) return;
  if (kind === "film") sent.delete();
  else await sent.move(file(personId, id + ENDS.picture));
}

// --- What is there without coverage ------------------------------------------------------

/** Where it is on the phone; null when it is not. */
export function keptProgrammeMedia(personId: string, id: string, part: KeptPart): string | null {
  const kept = file(personId, id + ENDS[part]);
  return kept.exists ? kept.uri : null;
}

/** One download per file at a time. */
const running = new Map<string, Promise<void>>();

/** Fetches one file unless it is here. */
export function fetchProgrammeMedia(
  personId: string,
  id: string,
  part: KeptPart,
  url: string,
): Promise<void> {
  const target = file(personId, id + ENDS[part]);
  if (target.exists) return Promise.resolve();
  const now = running.get(target.uri);
  if (now) return now;
  const download = (async () => {
    own(personId).create({ intermediates: true, idempotent: true });
    // Under another name until all of it is here.
    const half = file(personId, `${id}${ENDS[part]}.part`);
    await File.downloadFileAsync(url, half, { idempotent: true });
    await half.move(target);
  })().finally(() => running.delete(target.uri));
  running.set(target.uri, download);
  return download;
}

export interface FetchedMedia {
  id: string;
  kind: string;
  state: string;
  size: number | null;
  urls: { small: string | null; large: string | null; film: string | null } | null;
}

const filmsKept = (personId: string): number => {
  const all = own(personId);
  if (!all.exists) return 0;
  return all
    .list()
    .filter((f): f is File => f instanceof File && f.name.endsWith(ENDS.film))
    .reduce((sum, f) => sum + (f.size ?? 0), 0);
};

/**
 * Fetches the pictures and stills that are missing, and the films where that
 * costs nothing (`films`: on Wi-Fi). `answeredAt`: when the addresses were
 * given; those that are too old are not tried.
 */
export async function keepProgrammeMedia(
  personId: string,
  media: readonly FetchedMedia[],
  { answeredAt, films }: { answeredAt: number; films: boolean },
): Promise<void> {
  const works = () => Date.now() - answeredAt < (TRAINING_MEDIA_SECONDS - 30) * 1000;
  const ready = media.filter((m) => m.state === "ready" && m.urls);
  const fetched = async (id: string, part: KeptPart, url: string | null) => {
    if (url && works()) await fetchProgrammeMedia(personId, id, part, url).catch(() => undefined);
  };
  for (const { id, kind, urls } of ready) {
    if (kind === "film") await fetched(id, "still", urls!.small);
    else await fetched(id, "picture", urls!.large ?? urls!.small);
  }
  if (!films) return;
  for (const { id, kind, urls, size } of ready) {
    if (kind !== "film" || filmsKept(personId) + (size ?? 0) > FILMS_AHEAD_BYTES) continue;
    await fetched(id, "film", urls!.film);
  }
}

/** Deletes what belongs to none of these pictures and films. */
export function keepOnlyProgrammeMedia(personId: string, ids: ReadonlySet<string>): void {
  try {
    const all = own(personId);
    if (!all.exists) return;
    for (const entry of all.list()) if (!ids.has(entry.name.slice(0, UUID))) entry.delete();
  } catch {
    // Tried again at the next change and the next start.
  }
}

/** Everything of an account, at logout. */
export function wipeProgrammeMedia(personId: string): void {
  const all = own(personId);
  if (all.exists) all.delete();
}
