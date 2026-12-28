// SPDX-License-Identifier: AGPL-3.0-only
// The map file in object storage (P3.30, ADR 0089). A renewal is put beside
// the file that is served, then the document names the new one. Those who
// already look at a map go on reading the old file, which is deleted at the
// renewal after that.
import { open } from "node:fs/promises";

import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  MAP_DOCUMENT_KEY,
  MAP_FILE_NAME,
  type MapDocument,
  MapDocumentSchema,
} from "@laganda/shared";

import { type CheckedMap, MapError } from "./archive.ts";

export type MapStorage = Pick<
  ObjectStorage,
  | "abortMultipartUpload"
  | "completeMultipartUpload"
  | "createMultipartUpload"
  | "deleteObject"
  | "getObject"
  | "listKeys"
  | "putObject"
  | "readRange"
  | "uploadPart"
>;

const PART_BYTES = 32 * 1024 * 1024;
const TRIES = 4;

export async function servedMap(storage: MapStorage): Promise<MapDocument | null> {
  const stored = await storage.getObject(MAP_DOCUMENT_KEY, { maxBytes: 16_384 });
  return stored ? MapDocumentSchema.parse(JSON.parse(stored.toString("utf8"))) : null;
}

/** Part by part: the file is larger than memory, and than one request may be. */
async function upload(storage: MapStorage, key: string, path: string, bytes: number) {
  const file = await open(path, "r");
  const uploadId = await storage.createMultipartUpload(key, "application/vnd.pmtiles");
  try {
    const parts: { partNumber: number; etag: string }[] = [];
    for (let at = 0; at < bytes; at += PART_BYTES) {
      const part = Buffer.alloc(Math.min(PART_BYTES, bytes - at));
      await file.read(part, 0, part.length, at);
      const partNumber = parts.length + 1;
      for (let tried = 1; ; tried++) {
        try {
          parts.push({
            partNumber,
            etag: await storage.uploadPart(key, uploadId, partNumber, part),
          });
          break;
        } catch (error) {
          if (tried === TRIES) throw error;
          await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** tried));
        }
      }
    }
    await storage.completeMultipartUpload(key, uploadId, parts);
  } catch (error) {
    await storage.abortMultipartUpload(key, uploadId).catch(() => undefined);
    throw error;
  } finally {
    await file.close();
  }
}

export interface Renewal {
  path: string;
  map: CheckedMap;
  /** yyyy-mm-dd: the day the data is from. */
  date: string;
  countries: readonly string[];
  invented?: boolean;
}

/** Puts the file in storage and serves it. Returns what is served and what was deleted. */
export async function renewMap(
  storage: MapStorage,
  { path, map, date, countries, invented }: Renewal,
): Promise<{ served: MapDocument; deleted: string[]; changed: boolean }> {
  const before = await servedMap(storage);
  const name = `map-${date.replaceAll("-", "")}-${map.fingerprint}.pmtiles`;
  if (before?.file === name) return { served: before, deleted: [], changed: false };
  await upload(storage, name, path, map.bytes);
  const stored = await storage.readRange(name, 0, map.start.length);
  if (stored?.size !== map.bytes || !stored.bytes.equals(map.start)) {
    await storage.deleteObject(name);
    throw new MapError("the file did not arrive whole in object storage: nothing was changed");
  }
  const served = MapDocumentSchema.parse({
    file: name,
    date,
    countries,
    bounds: map.bounds,
    maxZoom: map.maxZoom,
    bytes: map.bytes,
    previous: before?.file ?? null,
    ...(invented ? { invented } : {}),
  });
  // From here on the new file is served.
  await storage.putObject(
    MAP_DOCUMENT_KEY,
    Buffer.from(JSON.stringify(served)),
    "application/json",
  );
  const deleted: string[] = [];
  for await (const key of storage.listKeys("map-"))
    if (MAP_FILE_NAME.test(key) && key !== served.file && key !== served.previous)
      deleted.push(key);
  for (const key of deleted) await storage.deleteObject(key);
  return { served, deleted, changed: true };
}
