// SPDX-License-Identifier: AGPL-3.0-only
// A small map of streets that do not exist (P3.30, ADR 0089), for development,
// CI and tests: a few blocks, a park, a lake and a hall around each of the
// demo clubs' places. It has the layers of the real file, so the map's style
// and the reading of the file are the same. Nothing here is from
// OpenStreetMap, and the file is never put in the repository.
//
// Written by hand after the two formats' descriptions: PMTiles 3 (one file
// with a directory of its tiles) and Mapbox Vector Tile 2 (protocol buffers).
import { gzipSync } from "node:zlib";

import type { LngLat } from "@laganda/country-packs/map-areas";
import { zxyToTileId } from "pmtiles";

const EXTENT = 4096;
/** Lines go a little outside their tile, so that no gap is seen where two meet. */
const BUFFER = 64;
const METRES_PER_DEGREE = 111_320;

type Tags = Record<string, string | number>;
/** West, south, east, north. */
type Box = [number, number, number, number];
interface Feature {
  layer: string;
  kind: "area" | "line" | "point";
  /** A line is a box without height or width, a point one without both. */
  box: Box;
  tags: Tags;
  minZoom: number;
}

export interface InventedPlace {
  at: LngLat;
  town: string;
}

/** The demo clubs' places (apps/api/src/seed/steps/activities.ts). */
export const INVENTED_PLACES: readonly InventedPlace[] = [
  { at: [11.9389, 58.3504], town: "Strandviken" },
  { at: [14.6357, 63.1792], town: "Norrbacka" },
  { at: [5.8572, 61.4506], town: "Fjordvik" },
];

/** A town of streets 120 metres apart, `HALF` metres to each side. */
const HALF = 1500;
const STEP = 120;

function town({ at: [lng, lat], town: name }: InventedPlace): Feature[] {
  const east = (m: number) => lng + m / (METRES_PER_DEGREE * Math.cos((lat * Math.PI) / 180));
  const north = (m: number) => lat + m / METRES_PER_DEGREE;
  const box = (w: number, s: number, e: number, n: number): Box => [
    east(w),
    north(s),
    east(e),
    north(n),
  ];
  const features: Feature[] = [
    {
      layer: "earth",
      kind: "area",
      box: box(-60_000, -60_000, 60_000, 60_000),
      tags: { kind: "earth" },
      minZoom: 0,
    },
    {
      layer: "landuse",
      kind: "area",
      box: box(-HALF, -HALF, HALF, HALF),
      tags: { kind: "residential" },
      minZoom: 9,
    },
    {
      layer: "landuse",
      kind: "area",
      box: box(-350, 70, -130, 290),
      tags: { kind: "park", name: "Stadsparken" },
      minZoom: 12,
    },
    {
      layer: "landuse",
      kind: "area",
      box: box(70, -50, 180, 50),
      tags: { kind: "pitch" },
      minZoom: 13,
    },
    {
      layer: "water",
      kind: "area",
      box: box(400, -1400, 1400, -600),
      tags: { kind: "lake", name: "Demosjön" },
      minZoom: 8,
    },
    {
      layer: "places",
      kind: "point",
      box: box(-420, 420, -420, 420),
      tags: { kind: "locality", kind_detail: "town", name },
      minZoom: 5,
    },
  ];
  const road = (b: Box, tags: Tags, minZoom: number) =>
    features.push({ layer: "roads", kind: "line", box: b, tags, minZoom });
  let number = 0;
  for (let m = -HALF + 60; m < HALF; m += STEP) {
    // Every fifth is a larger street; none runs through the hall or the lake.
    const main = number % 5 === 0;
    const tags = {
      kind: main ? "major_road" : "minor_road",
      kind_detail: main ? "secondary" : "residential",
    };
    const minZoom = main ? 9 : 13;
    const lake = m > 400 && m < 1400;
    road(
      box(m, lake ? -590 : -HALF, m, HALF),
      { ...tags, name: `Demogatan ${number + 1}` },
      minZoom,
    );
    const south = m > -1400 && m < -600;
    road(
      box(-HALF, m, south ? 390 : HALF, m),
      { ...tags, name: `Provvägen ${number + 1}` },
      minZoom,
    );
    number += 1;
  }
  for (let x = -HALF + 60; x < HALF - STEP; x += STEP) {
    for (let y = -HALF + 60; y < HALF - STEP; y += STEP) {
      const inPark = x < -120 && x + STEP > -360 && y > 50 && y < 300;
      const inLake = x + STEP > 380 && y < -580;
      const atPitch = x > 50 && x < 200 && y > -100 && y < 60;
      if (inPark || inLake || atPitch) continue;
      const centre = x + STEP > 0 && x <= 0 && y + STEP > 0 && y <= 0;
      if (centre) {
        // The club's hall, where the pin stands.
        features.push({
          layer: "buildings",
          kind: "area",
          box: box(-42, -26, 42, 26),
          tags: { kind: "building" },
          minZoom: 13,
        });
        continue;
      }
      for (const [dx, dy] of [
        [18, 18],
        [68, 18],
        [18, 68],
        [68, 68],
      ] as const)
        features.push({
          layer: "buildings",
          kind: "area",
          box: box(x + dx, y + dy, x + dx + 32, y + dy + 26),
          tags: { kind: "building" },
          minZoom: 13,
        });
    }
  }
  return features;
}

// --- A vector tile -----------------------------------------------------------

function varint(value: number): number[] {
  const bytes: number[] = [];
  let rest = value;
  while (rest > 127) {
    bytes.push((rest % 128) + 128);
    rest = Math.floor(rest / 128);
  }
  bytes.push(rest);
  return bytes;
}
const zigzag = (n: number) => (n < 0 ? -2 * n - 1 : 2 * n);
/** A field with a length: text, bytes, a message or packed numbers. */
const field = (number: number, bytes: Uint8Array | number[]): Buffer =>
  Buffer.concat([
    Buffer.from([...varint(number * 8 + 2), ...varint(bytes.length)]),
    Buffer.from(bytes),
  ]);
const numberField = (number: number, value: number): Buffer =>
  Buffer.from([...varint(number * 8), ...varint(value)]);

/** The moves of a shape: to the first point, lines to the others, and closed. */
function geometry(points: readonly (readonly [number, number])[], closed: boolean): number[] {
  const out: number[] = [];
  let [x, y] = [0, 0];
  points.forEach(([px, py], i) => {
    if (i === 0) out.push(1 + 8);
    if (i === 1) out.push(2 + 8 * (points.length - 1));
    out.push(zigzag(px - x), zigzag(py - y));
    [x, y] = [px, py];
  });
  if (closed) out.push(7 + 8);
  return out;
}

const KINDS = { point: 1, line: 2, area: 3 } as const;

const tileX = (lng: number, z: number) => ((lng + 180) / 360) * 2 ** z;
const tileY = (lat: number, z: number) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z;
};

/** The part of a feature that is in the tile, in the tile's own units; null outside it. */
function clip(f: Feature, z: number, x: number, y: number): Box | null {
  const units = (tile: number, at: number) => Math.round((at - tile) * EXTENT);
  const [w, s, e, n] = f.box;
  const box: Box = [
    Math.max(units(x, tileX(w, z)), -BUFFER),
    Math.max(units(y, tileY(n, z)), -BUFFER),
    Math.min(units(x, tileX(e, z)), EXTENT + BUFFER),
    Math.min(units(y, tileY(s, z)), EXTENT + BUFFER),
  ];
  const [left, top, right, bottom] = box;
  if (left > right || top > bottom) return null;
  // Smaller than a unit: nothing to see.
  if (f.kind === "area" && (left === right || top === bottom)) return null;
  if (f.kind === "line" && left === right && top === bottom) return null;
  return box;
}

function encodeTile(features: readonly Feature[], z: number, x: number, y: number): Buffer | null {
  const layers = new Map<
    string,
    { features: Buffer[]; keys: string[]; values: (string | number)[] }
  >();
  for (const f of features) {
    if (z < f.minZoom) continue;
    const box = clip(f, z, x, y);
    if (!box) continue;
    const layer = layers.get(f.layer) ?? { features: [], keys: [], values: [] };
    layers.set(f.layer, layer);
    const index = <T>(list: T[], value: T) => {
      const at = list.indexOf(value);
      return at >= 0 ? at : list.push(value) - 1;
    };
    const tags = Object.entries(f.tags).flatMap(([k, v]) => [
      ...varint(index(layer.keys, k)),
      ...varint(index(layer.values, v)),
    ]);
    const [l, t, r, b] = box;
    // Clockwise on the screen: an outer ring.
    const points: [number, number][] =
      f.kind === "point"
        ? [[l, t]]
        : f.kind === "line"
          ? [
              [l, t],
              [r, b],
            ]
          : [
              [l, t],
              [r, t],
              [r, b],
              [l, b],
            ];
    layer.features.push(
      field(
        2,
        Buffer.concat([
          field(2, tags),
          numberField(3, KINDS[f.kind]),
          field(4, geometry(points, f.kind === "area").flatMap(varint)),
        ]),
      ),
    );
  }
  if (layers.size === 0) return null;
  return Buffer.concat(
    [...layers].map(([name, layer]) =>
      field(
        3,
        Buffer.concat([
          numberField(15, 2),
          field(1, Buffer.from(name)),
          ...layer.features,
          ...layer.keys.map((k) => field(3, Buffer.from(k))),
          ...layer.values.map((v) =>
            field(4, typeof v === "string" ? field(1, Buffer.from(v)) : numberField(5, v)),
          ),
          numberField(5, EXTENT),
        ]),
      ),
    ),
  );
}

// --- The file ----------------------------------------------------------------

const HEADER_BYTES = 127;
const MAX_ZOOM = 15;

/** The whole file, in memory: under two megabytes. */
export function inventedMap(
  places: readonly InventedPlace[] = INVENTED_PLACES,
  maxZoom = MAX_ZOOM,
): Buffer {
  const tiles = new Map<number, Buffer>();
  for (const place of places) {
    const features = town(place);
    for (let z = 0; z <= maxZoom; z++) {
      // The land reaches further than the streets: at most three tiles to each side.
      const [cx, cy] = [Math.floor(tileX(place.at[0], z)), Math.floor(tileY(place.at[1], z))];
      const reach = z >= 14 ? 3 : 1;
      for (let x = Math.max(0, cx - reach); x <= Math.min(2 ** z - 1, cx + reach); x++) {
        for (let y = Math.max(0, cy - reach); y <= Math.min(2 ** z - 1, cy + reach); y++) {
          const id = zxyToTileId(z, x, y);
          const tile = encodeTile(features, z, x, y);
          // Two towns in one tile (far out): the first one is enough.
          if (tile && !tiles.has(id)) tiles.set(id, gzipSync(tile));
        }
      }
    }
  }
  const entries = [...tiles].sort(([a], [b]) => a - b);
  const directory: number[] = [...varint(entries.length)];
  let last = 0;
  for (const [id] of entries) {
    directory.push(...varint(id - last));
    last = id;
  }
  for (const _ of entries) directory.push(...varint(1));
  for (const [, tile] of entries) directory.push(...varint(tile.length));
  // Each tile directly after the one before: 0; the first is at 0, written as 0 + 1.
  entries.forEach((_, i) => directory.push(...varint(i === 0 ? 1 : 0)));

  const root = gzipSync(Buffer.from(directory));
  const metadata = gzipSync(
    JSON.stringify({
      name: "Invented streets for development and tests",
      attribution: "Invented: nothing from OpenStreetMap",
      vector_layers: ["earth", "landuse", "water", "roads", "buildings", "places"].map((id) => ({
        id,
        fields: {},
      })),
    }),
  );
  const data = Buffer.concat(entries.map(([, tile]) => tile));
  const header = Buffer.alloc(HEADER_BYTES);
  header.write("PMTiles", 0, "ascii");
  header.writeUInt8(3, 7);
  const metadataAt = HEADER_BYTES + root.length;
  const dataAt = metadataAt + metadata.length;
  [
    HEADER_BYTES,
    root.length,
    metadataAt,
    metadata.length,
    dataAt,
    0, // No further directories: the root holds every tile.
    dataAt,
    data.length,
    entries.length,
    entries.length,
    entries.length,
  ].forEach((n, i) => header.writeBigUInt64LE(BigInt(n), 8 + i * 8));
  // In order of their IDs; directories, metadata and tiles in gzip (2); vector tiles (1).
  [1, 2, 2, 1, 0, maxZoom].forEach((n, i) => header.writeUInt8(n, 96 + i));
  const lngs = places.map((p) => p.at[0]);
  const lats = places.map((p) => p.at[1]);
  const [w, s, e, n] = [
    Math.min(...lngs) - 0.05,
    Math.min(...lats) - 0.05,
    Math.max(...lngs) + 0.05,
    Math.max(...lats) + 0.05,
  ];
  [w, s, e, n].forEach((d, i) => header.writeInt32LE(Math.round(d * 1e7), 102 + i * 4));
  header.writeUInt8(5, 118);
  header.writeInt32LE(Math.round(((w + e) / 2) * 1e7), 119);
  header.writeInt32LE(Math.round(((s + n) / 2) * 1e7), 123);
  return Buffer.concat([header, root, metadata, data]);
}
