// SPDX-License-Identifier: AGPL-3.0-only
// Films made on this phone that are not sent yet (P4.1 part A): in the app's
// own cache directory, one directory per account, so never among the phone's
// pictures and never in a backup of the phone. Each is deleted when the server
// has received it, after FILM_LIMITS.sendDays in any case, and everything with
// the account's cache at logout.

import { Directory, File, type FileHandle, Paths } from "expo-file-system";

import { named } from "../server.ts";

const own = (personId: string) => new Directory(Paths.cache, named("films"), personId);
const file = (personId: string, name: string) => new File(own(personId), name);

/** Moves what the camera left into the app's own directory; its size. */
export async function keepFilm(personId: string, name: string, uri: string): Promise<number> {
  own(personId).create({ intermediates: true, idempotent: true });
  await new File(uri).move(file(personId, name));
  return file(personId, name).size;
}

export const hasFilm = (personId: string, name: string): boolean => file(personId, name).exists;

export function dropFilm(personId: string, name: string): void {
  const kept = file(personId, name);
  if (kept.exists) kept.delete();
}

/** What the camera left and nobody wants. */
export function dropCaptured(uri: string): void {
  try {
    const captured = new File(uri);
    if (captured.exists) captured.delete();
  } catch {
    // The system empties the directory it is in.
  }
}

/** One part of a film as a file, for as long as `send` takes. */
export async function withPart<T>(
  personId: string,
  name: string,
  part: { offset: number; size: number },
  send: (part: File) => Promise<T>,
): Promise<T> {
  const target = file(personId, `${name}.part`);
  target.create({ overwrite: true });
  let handle: FileHandle | null = null;
  try {
    handle = file(personId, name).open();
    handle.offset = part.offset;
    target.write(handle.readBytes(part.size));
    handle.close();
    handle = null;
    return await send(target);
  } finally {
    handle?.close();
    if (target.exists) target.delete();
  }
}

/** Deletes the account's films that nothing waits to send (after a crash, or too old). */
export function keepOnlyFilms(personId: string, names: ReadonlySet<string>): void {
  try {
    const directory = own(personId);
    if (!directory.exists) return;
    for (const entry of directory.list()) if (!names.has(entry.name)) entry.delete();
  } catch {
    // Tried again at the next start.
  }
}

/** Everything of an account, at logout. */
export function wipeFilms(personId: string): void {
  const directory = own(personId);
  if (directory.exists) directory.delete();
}
