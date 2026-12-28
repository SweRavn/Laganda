// SPDX-License-Identifier: AGPL-3.0-only
// The renewal of the map (P3.30), against the generated file: no network and
// nothing from OpenStreetMap.
import { mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MAP_DOCUMENT_KEY } from "@laganda/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { checkMap } from "./archive.ts";
import { fetchMap } from "./cli.ts";
import { INVENTED_PLACES, inventedMap } from "./invented.ts";
import { type MapStorage, renewMap, servedMap } from "./store.ts";
import type { MapTool } from "./tool.ts";

const probes = INVENTED_PLACES.map((p) => p.at);
const map = inventedMap();
/** Another day's data: one town fewer, so another file. */
const later = inventedMap(INVENTED_PLACES.slice(0, 2));

/** Object storage in memory; parts are put together when the upload is completed. */
function memory(options: { loses?: number } = {}) {
  const objects = new Map<string, Buffer>();
  const parts: Buffer[] = [];
  const order: string[] = [];
  const storage: MapStorage = {
    createMultipartUpload: (key) => {
      parts.length = 0;
      order.push(`upload ${key}`);
      return Promise.resolve("upload");
    },
    uploadPart: (_key, _id, number, body) => {
      parts[number - 1] = Buffer.from(body);
      return Promise.resolve(`etag-${number}`);
    },
    completeMultipartUpload: (key) => {
      const whole = Buffer.concat(parts);
      objects.set(key, whole.subarray(0, whole.length - (options.loses ?? 0)));
      return Promise.resolve();
    },
    abortMultipartUpload: () => Promise.resolve(),
    getObject: (key) => Promise.resolve(objects.get(key) ?? null),
    putObject: (key, body) => {
      order.push(`put ${key}`);
      objects.set(key, Buffer.from(body));
      return Promise.resolve();
    },
    readRange: (key, start, length) => {
      const found = objects.get(key);
      return Promise.resolve(
        found ? { bytes: found.subarray(start, start + length), size: found.length } : null,
      );
    },
    deleteObject: (key) => {
      order.push(`delete ${key}`);
      objects.delete(key);
      return Promise.resolve();
    },
    async *listKeys(prefix) {
      yield* await Promise.resolve([...objects.keys()].filter((key) => key.startsWith(prefix)));
    },
  };
  return { storage, objects, order };
}

/** The tool, which "cuts out" the generated file. */
const toolWith = (bytes: Buffer) => {
  const calls: Parameters<MapTool["extract"]>[0][] = [];
  const tool: MapTool = {
    size: () => Promise.resolve("2 MB"),
    extract: (extraction) => {
      calls.push(extraction);
      writeFileSync(extraction.target, bytes);
      return Promise.resolve();
    },
    verify: () => Promise.resolve(),
  };
  return { tool, calls };
};

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "maps-test-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const file = (bytes: Buffer): string => {
  const path = join(dir, "file.pmtiles");
  writeFileSync(path, bytes);
  return path;
};

describe("the generated map", () => {
  it("is a whole map with streets at each of the demo clubs' places, and small", async () => {
    const checked = await checkMap(file(map), { maxZoom: 15, probes });
    expect(checked.bytes).toBe(map.length);
    expect(map.length).toBeLessThan(3_000_000);
    const [w, s, e, n] = checked.bounds;
    for (const [lng, lat] of probes) {
      expect(lng > w && lng < e && lat > s && lat < n).toBe(true);
    }
  });

  it("is the same each time, so that it is not uploaded again", () => {
    expect(inventedMap().equals(map)).toBe(true);
  });
});

describe("a file that is refused", () => {
  it.each([
    ["not a map", () => Buffer.from("<html>not found</html>".repeat(1000)), /not a map/],
    ["cut off", () => map.subarray(0, map.length - 1000), /cut off/],
    ["without the lowest zooms", () => inventedMap(INVENTED_PLACES, 14), /ends at zoom 14/],
    ["without one of the places", () => later, /no streets at 61.4506, 5.8572/],
  ])("%s", async (_, bytes, reason) => {
    await expect(checkMap(file(bytes()), { maxZoom: 15, probes })).rejects.toThrow(reason);
  });
});

describe("a renewal", () => {
  const renew = async (storage: MapStorage, bytes: Buffer, date: string) => {
    const path = file(bytes);
    const checked = await checkMap(path, { maxZoom: 15, probes: probes.slice(0, 2) });
    return renewMap(storage, { path, map: checked, date, countries: ["SE", "NO"] });
  };

  it("keeps the file that is being looked at, and deletes the one before it", async () => {
    const { storage, objects, order } = memory();
    const first = await renew(storage, map, "2026-12-27");
    expect(first.served.previous).toBeNull();
    const second = await renew(storage, later, "2027-03-01");
    expect(second.deleted).toEqual([]);
    expect(second.served.previous).toBe(first.served.file);
    expect(objects.get(first.served.file)?.equals(map)).toBe(true);
    // The document is changed when the file is there, never before.
    expect(order.slice(-2)).toEqual([`upload ${second.served.file}`, `put ${MAP_DOCUMENT_KEY}`]);
    const third = await renew(storage, map, "2027-06-01");
    expect(third.deleted).toEqual([first.served.file]);
    expect([...objects.keys()].sort()).toEqual(
      [MAP_DOCUMENT_KEY, second.served.file, third.served.file].sort(),
    );
    expect(await servedMap(storage)).toEqual(third.served);
  });

  it("changes nothing when the same file is fetched again", async () => {
    const { storage, order } = memory();
    await renew(storage, map, "2026-12-27");
    const before = order.length;
    expect((await renew(storage, map, "2026-12-27")).changed).toBe(false);
    expect(order).toHaveLength(before);
  });

  it("goes on serving the old file when the new one did not arrive whole", async () => {
    const { storage, objects } = memory();
    const first = await renew(storage, map, "2026-12-27");
    const broken = memory({ loses: 10 });
    for (const [key, bytes] of objects) broken.objects.set(key, bytes);
    await expect(renew(broken.storage, later, "2027-03-01")).rejects.toThrow(/did not arrive/);
    expect(await servedMap(broken.storage)).toEqual(first.served);
    expect([...broken.objects.keys()].sort()).toEqual([...objects.keys()].sort());
  });

  it("tries a part again when storage did not answer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"], shouldAdvanceTime: true, advanceTimeDelta: 500 });
    const { storage, objects } = memory();
    const uploadPart = storage.uploadPart.bind(storage);
    let failed = false;
    storage.uploadPart = (...args) => {
      if (failed) return uploadPart(...args);
      failed = true;
      return Promise.reject(new Error("busy"));
    };
    const { served } = await renew(storage, map, "2026-12-27");
    vi.useRealTimers();
    expect(objects.get(served.file)?.equals(map)).toBe(true);
  });
});

describe("maps fetch", () => {
  const now = new Date("2026-12-28T10:00:00Z");
  /** Yesterday's is the newest: today's is not built yet. */
  const published = ((url: string) =>
    Promise.resolve(new Response(null, { status: url.includes("20261227") ? 200 : 404 }))) as never;
  const deps = (bytes: Buffer) => {
    const { storage, objects } = memory();
    const { tool, calls } = toolWith(bytes);
    const lines: string[] = [];
    return {
      storage,
      objects,
      tool,
      calls,
      lines,
      fetchImpl: published,
      now,
      log: (m: string) => lines.push(m),
    };
  };

  it("cuts the area out of the newest published map and serves it", async () => {
    const d = deps(map);
    await fetchMap({ countries: [], bbox: "5,58,15,64", maxZoom: 15, dir }, d);
    expect(d.calls[0]).toMatchObject({
      source: "https://build.protomaps.com/20261227.pmtiles",
      area: { bbox: "5,58,15,64" },
      maxZoom: 15,
    });
    expect(await servedMap(d.storage)).toMatchObject({
      date: "2026-12-27",
      countries: [],
      previous: null,
      bytes: map.length,
    });
  });

  it("asks for the countries' outlines, and refuses a file without their capitals", async () => {
    const d = deps(map);
    await expect(fetchMap({ countries: ["SE", "NO"], maxZoom: 15, dir }, d)).rejects.toThrow(
      /no streets at 59\./,
    );
    const { area } = d.calls[0]!;
    const region = JSON.parse(readFileSync("region" in area ? area.region : "", "utf8")) as {
      type: string;
      coordinates: unknown[];
    };
    expect(region.type).toBe("MultiPolygon");
    expect(region.coordinates).toHaveLength(3);
    expect(d.objects.size).toBe(0);
  });

  it("only says how large it would be with --dry-run", async () => {
    const d = deps(map);
    await fetchMap({ countries: ["SE"], maxZoom: 13, dryRun: true, dir }, d);
    expect(d.calls).toEqual([]);
    expect(d.lines).toEqual([expect.stringContaining("2 MB for SE to zoom 13")]);
  });

  it("serves nothing when the cut-out broke off", async () => {
    const d = deps(map);
    d.tool.extract = ({ target }) => {
      writeFileSync(target, map);
      truncateSync(target, map.length - 500);
      return Promise.resolve();
    };
    await expect(
      fetchMap({ countries: [], bbox: "5,58,15,64", maxZoom: 15, dir }, d),
    ).rejects.toThrow(/cut off/);
    expect(d.objects.size).toBe(0);
  });

  it.each([
    [{ countries: ["DK"] }, /no area for DK/],
    [{ countries: [], bbox: "15,58,5,64" }, /west,south,east,north/],
  ])("refuses %o", async (options, reason) => {
    await expect(fetchMap({ maxZoom: 15, dir, ...options }, deps(map))).rejects.toThrow(reason);
  });
});
