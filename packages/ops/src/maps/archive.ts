// SPDX-License-Identifier: AGPL-3.0-only
// Reads a map file and says whether it can be served (P3.30).
import { createHash } from "node:crypto";
import { type FileHandle, open } from "node:fs/promises";

import type { LngLat } from "@laganda/country-packs/map-areas";
import { type Header, PMTiles, type Source, TileType } from "pmtiles";

export class MapError extends Error {}

/** What the style draws; a file without one of them is not the map we know. */
const LAYERS = ["buildings", "earth", "places", "roads", "water"];

class FileOnDisk implements Source {
  private readonly file: FileHandle;
  private readonly name: string;

  constructor(file: FileHandle, name: string) {
    this.file = file;
    this.name = name;
  }

  getKey(): string {
    return this.name;
  }

  async getBytes(offset: number, length: number): Promise<{ data: ArrayBuffer }> {
    const buffer = new ArrayBuffer(length);
    const { bytesRead } = await this.file.read(new Uint8Array(buffer), 0, length, offset);
    return { data: buffer.slice(0, bytesRead) };
  }
}

export interface CheckedMap {
  bytes: number;
  maxZoom: number;
  bounds: [number, number, number, number];
  /** The file's first 16 KB: header and directory, which name every tile and its size. */
  start: Buffer;
  fingerprint: string;
}

export const START_BYTES = 16_384;

const tileAt = ([lng, lat]: LngLat, z: number): [number, number] => {
  const r = (lat * Math.PI) / 180;
  return [
    Math.floor(((lng + 180) / 360) * 2 ** z),
    Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z),
  ];
};

/** Throws with the reason when the file is not a whole map of the area. */
export async function checkMap(
  path: string,
  expected: { maxZoom: number; probes: readonly LngLat[] },
): Promise<CheckedMap> {
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    const map = new PMTiles(new FileOnDisk(file, path));
    let header: Header;
    try {
      header = await map.getHeader();
    } catch {
      throw new MapError("the file is not a map (PMTiles)");
    }
    if (header.tileType !== TileType.Mvt) throw new MapError("the map holds pictures, not shapes");
    if (header.maxZoom !== expected.maxZoom)
      throw new MapError(`the map ends at zoom ${header.maxZoom}, not ${expected.maxZoom}`);
    if (header.tileDataOffset + (header.tileDataLength ?? 0) !== size)
      throw new MapError("the file is cut off");
    const metadata = (await map.getMetadata()) as { vector_layers?: { id: string }[] };
    const layers = new Set(metadata.vector_layers?.map((l) => l.id));
    const missing = LAYERS.filter((l) => !layers.has(l));
    if (missing.length > 0) throw new MapError(`the map has no ${missing.join(", ")}`);
    for (const probe of expected.probes) {
      const tile = await map.getZxy(header.maxZoom, ...tileAt(probe, header.maxZoom));
      if (!tile || !Buffer.from(tile.data).includes("roads"))
        throw new MapError(`the map has no streets at ${probe[1]}, ${probe[0]}`);
    }
    const start = Buffer.alloc(Math.min(START_BYTES, size));
    await file.read(start, 0, start.length, 0);
    return {
      bytes: size,
      maxZoom: header.maxZoom,
      bounds: [header.minLon, header.minLat, header.maxLon, header.maxLat],
      start,
      fingerprint: createHash("sha256")
        .update(start)
        .update(String(size))
        .digest("hex")
        .slice(0, 12),
    };
  } finally {
    await file.close();
  }
}
