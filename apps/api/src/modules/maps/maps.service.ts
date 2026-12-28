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
    return { map: { path: `${MAP_FILES_PATH}${file}`, date, countries, bounds, maxZoom } };
  }
}

function parsed(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    return null;
  }
}
