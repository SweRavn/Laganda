// SPDX-License-Identifier: AGPL-3.0-only
// What every film goes through on the worker's disk, whatever it is for (a
// team's own learning, P4.1; a training programme, P3.38): fetched, scanned,
// looked at, and taken away from the disk again. What is made of it is the
// caller's. Nothing here logs more than what went wrong.

import { createWriteStream } from "node:fs";
import { mkdtemp, open, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import { FILM_LIMITS } from "@laganda/shared";

import {
  type FilmFacts,
  FilmRefusedError,
  inspectFilm,
  MediaProgramError,
  type MediaPrograms,
} from "./media.ts";

/** ClamAV takes so much at a time (its stream limit is 100 MB). */
const SCAN_BYTES = 48 * 1024 * 1024;
/** Windows overlap, so that nothing hides where one ends. */
const SCAN_OVERLAP = 1024 * 1024;

async function isInfected(scanner: VirusScanner, path: string, size: number): Promise<boolean> {
  const file = await open(path, "r");
  try {
    for (let start = 0; start < size; start += SCAN_BYTES - SCAN_OVERLAP) {
      const buffer = Buffer.alloc(Math.min(SCAN_BYTES, size - start));
      const { bytesRead } = await file.read(buffer, 0, buffer.length, start);
      if ((await scanner.scan(buffer.subarray(0, bytesRead))).result !== "clean") return true;
      if (start + SCAN_BYTES >= size) break;
    }
    return false;
  } finally {
    await file.close();
  }
}

/** The object onto the disk; false: it is missing or not of the size it was said to be. */
async function fetchTo(storage: ObjectStorage, key: string, path: string, size: number) {
  const object = await storage.openObject(key);
  if (!object) return false;
  let read = 0;
  const count = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      read += chunk.length;
      done(read > size ? new FilmRefusedError("no_film") : null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(object.body as never), count, createWriteStream(path));
  return read === size;
}

/** The finished film to the storage, one part in memory at a time. */
export async function storeFilm(
  storage: ObjectStorage,
  key: string,
  path: string,
): Promise<number> {
  const { size } = await stat(path);
  const file = await open(path, "r");
  const uploadId = await storage.createMultipartUpload(key, "video/mp4");
  try {
    const parts = [];
    for (let start = 0, n = 1; start < size; start += FILM_LIMITS.partBytes, n++) {
      const buffer = Buffer.alloc(Math.min(FILM_LIMITS.partBytes, size - start));
      await file.read(buffer, 0, buffer.length, start);
      parts.push({ partNumber: n, etag: await storage.uploadPart(key, uploadId, n, buffer) });
    }
    await storage.completeMultipartUpload(key, uploadId, parts);
    return size;
  } catch (error) {
    await storage.abortMultipartUpload(key, uploadId).catch(() => undefined);
    throw error;
  } finally {
    await file.close();
  }
}

/** A film whose file stops the programs is refused after so many tries. */
export const TRIES = 3;
/** Longer than one film can take: a directory older than this is a stopped worker's. */
const LEFT_BEHIND_MS = 60 * 60_000;

/**
 * Deletes what a worker that was stopped in the middle left on the disk: at
 * the start, and before each film. Not what another worker is at work on.
 */
export async function sweepWorkDir(workDir: string): Promise<void> {
  const names = await readdir(workDir).catch(() => []);
  for (const name of names.filter((n) => n.startsWith("film-"))) {
    const path = join(workDir, name);
    const made = await stat(path).catch(() => null);
    if (made && made.mtimeMs < Date.now() - LEFT_BEHIND_MS) {
      await rm(path, { recursive: true, force: true });
    }
  }
}

export interface FilmWork {
  /** The upload on the disk: delete it when it is not needed any more. */
  input: string;
  /** Room of its own beside it. */
  path: (name: string) => string;
  facts: FilmFacts;
}

/**
 * Fetches an upload, scans it and looks inside, then hands it to `make`. Null:
 * the film is refused. Fails (and is tried again) when a program, the scanner
 * or the storage does not answer. A file that makes a program stop, or takes
 * the worker with it, is refused after a few tries.
 */
export async function workOnFilm<T>(
  deps: {
    storage: ObjectStorage;
    scanner: VirusScanner | null;
    workDir: string;
    programs: MediaPrograms;
  },
  film: {
    uploadKey: string;
    size: number;
    maxSeconds: number;
    /** Changes how often it was tried, in its row, and answers with the number. */
    count: (change: 1 | -1) => Promise<number>;
  },
  make: (work: FilmWork) => Promise<T>,
): Promise<T | null> {
  const { storage, scanner, workDir, programs } = deps;
  await sweepWorkDir(workDir);
  const directory = await mkdtemp(join(workDir, "film-"));
  const path = (name: string) => join(directory, name);
  const input = path("in");
  let tries = 0;
  try {
    if (!(await fetchTo(storage, film.uploadKey, input, film.size))) {
      throw new FilmRefusedError("no_film");
    }
    if (scanner && (await isInfected(scanner, input, film.size))) {
      throw new FilmRefusedError("no_film");
    }
    // Counted before the programs start: whatever stops the worker is counted too.
    tries = await film.count(1);
    if (tries > TRIES) throw new FilmRefusedError("no_film");
    const facts = await inspectFilm(programs, input, film.maxSeconds);
    return await make({ input, path, facts });
  } catch (error) {
    const stopped = error instanceof MediaProgramError && error.stopped;
    if (!(error instanceof FilmRefusedError) && !(stopped && tries >= TRIES)) {
      // Not the film's fault: a missing program or a silent storage is tried again for as long as it takes.
      if (tries > 0 && !stopped) await film.count(-1);
      throw error;
    }
    return null;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
