// SPDX-License-Identifier: AGPL-3.0-only
// Which map file is served (P3.30, ADR 0089): a small document beside the
// file in object storage, written by `pnpm ops:maps`. The same for everyone,
// so it is kept in memory. No map, no storage or a storage that does not
// answer: null, and places are shown without a map.
import { type ObjectStorage, ObjectStorageError } from "@laganda/server-kit/object-storage";
import {
  type CurrentMap,
  MAP_DOCUMENT_KEY,
  MAP_FILES_PATH,
  MapDocumentSchema,
} from "@laganda/shared";

import { GLYPHS, GLYPHS_VERSION } from "./glyphs.data.ts";

const GLYPHS_PATH = `/api/v1/maps/glyphs/${GLYPHS_VERSION}/{fontstack}/{range}.pbf`;
const KEEP_MS = 60_000;
const MAX_BYTES = 16_384;
const NONE: CurrentMap = { map: null };

export class MapsService {
  private readonly storage: Pick<ObjectStorage, "getObject"> | null;
  private readonly now: () => number;
  private kept: { value: Promise<CurrentMap>; until: number } | undefined;

  /** `storage`: the maps' own bucket. */
  constructor(storage: Pick<ObjectStorage, "getObject"> | null, now: () => number = Date.now) {
    this.storage = storage;
    this.now = now;
  }

  /** Many who ask at once make one request to storage. */
  current(): Promise<CurrentMap> {
    if (!this.storage) return Promise.resolve(NONE);
    if (!this.kept || this.kept.until <= this.now())
      this.kept = { value: this.read(this.storage), until: this.now() + KEEP_MS };
    return this.kept.value;
  }

  private async read(storage: Pick<ObjectStorage, "getObject">): Promise<CurrentMap> {
    let stored: Buffer | null;
    try {
      stored = await storage.getObject(MAP_DOCUMENT_KEY, { maxBytes: MAX_BYTES });
    } catch (error) {
      // An installation from before the map has no such bucket.
      if (error instanceof ObjectStorageError || error instanceof TypeError) return NONE;
      throw error;
    }
    if (!stored) return NONE;
    const document = MapDocumentSchema.safeParse(parsed(stored));
    if (!document.success) return NONE;
    const { file, date, countries, bounds, maxZoom } = document.data;
    const path = `${MAP_FILES_PATH}${file}`;
    return { map: { path, glyphs: GLYPHS_PATH, date, countries, bounds, maxZoom } };
  }
}

/**
 * The letters of 256 characters ("0-255"), written by `pnpm dev:map-glyphs`.
 * A range that the typeface has nothing of is a file without letters and no
 * error: the app's library draws a piece of the map only when every range that
 * its names need has been answered.
 */
export function glyphFile(range: string): Buffer {
  const file = GLYPHS[range];
  return file ? Buffer.from(file, "base64") : field(1, field(1, "Figtree"), field(2, range));
}
/** A short field of a protocol buffer (under 128 bytes). */
const field = (id: number, ...content: (Buffer | string)[]): Buffer => {
  const bytes = Buffer.concat(content.map((part) => Buffer.from(part)));
  return Buffer.concat([Buffer.from([id * 8 + 2, bytes.length]), bytes]);
};
/** Whether an address is that of the files as they are now. */
export const isCurrentGlyphs = (version: string): boolean => version === GLYPHS_VERSION;

function parsed(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    return null;
  }
}
