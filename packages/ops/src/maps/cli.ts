// SPDX-License-Identifier: AGPL-3.0-only
// `pnpm ops:maps <command>`: the installation's own map (P3.30, ADR 0089,
// docs/operations/maps.md).
import { mkdtempSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { type LngLat, MAP_AREAS, type MapArea } from "@laganda/country-packs/map-areas";
import { setupGarage } from "@laganda/devtools/garage";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";

import { type OpsEnv, required } from "../env.ts";
import { checkMap, MapError } from "./archive.ts";
import { INVENTED_PLACES, inventedMap } from "./invented.ts";
import { type MapStorage, renewMap, servedMap } from "./store.ts";
import { type Extraction, type MapTool, mapTool } from "./tool.ts";

export const MAPS_USAGE = `  maps fetch [--countries SE,NO | --bbox <west,south,east,north>] [--max-zoom <n>]
             [--source <URL or file>] [--dry-run] [--work-dir <directory>]
                    cut our countries out of the newest published map (Protomaps, made
                    from OpenStreetMap), check it, put it in object storage beside the
                    one that is served, and switch (docs/operations/maps.md)
  maps invented     a small map of streets that do not exist, for development and tests
  maps status       which map is served`;

const BUILDS = "https://build.protomaps.com";
/** A new build a day; the publisher keeps about a week. */
const NEWEST_BUILD_DAYS = 7;
const MAX_ZOOM = 15;

type Log = (message: string) => void;

function option(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new MapError(`${name}: a value is missing`);
  return value;
}

export function mapStorage(env: OpsEnv): ObjectStorage {
  for (const key of ["S3_ENDPOINT", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]) required(env, key);
  const config = objectStorageConfig({
    S3_ENDPOINT: env.get("S3_ENDPOINT"),
    S3_REGION: env.get("S3_REGION"),
    S3_BUCKET_FILES: env.get("S3_BUCKET_MAPS") ?? "laganda-maps",
    S3_ACCESS_KEY_ID: env.get("S3_ACCESS_KEY_ID"),
    S3_SECRET_ACCESS_KEY: env.get("S3_SECRET_ACCESS_KEY"),
  });
  return new ObjectStorage(config!);
}

/** The bucket, readable through the proxy: installations from before P3.30 have none. */
async function prepareBucket(env: OpsEnv, log: Log): Promise<void> {
  const token = env.get("GARAGE_ADMIN_TOKEN");
  const url =
    env.get("GARAGE_ADMIN_URL") ??
    (env.get("GARAGE_ADMIN_PORT") ? `http://127.0.0.1:${env.get("GARAGE_ADMIN_PORT")}` : undefined);
  // Another object storage: its bucket is made by hand (docs/operations/maps.md).
  if (!token || !url) return;
  const bucket = env.get("S3_BUCKET_MAPS") ?? "laganda-maps";
  const changes = await setupGarage({
    adminUrl: url,
    adminToken: token,
    accessKeyId: required(env, "S3_ACCESS_KEY_ID"),
    secretAccessKey: required(env, "S3_SECRET_ACCESS_KEY"),
    buckets: [bucket],
    publicBuckets: [bucket],
  });
  for (const change of changes) log(`Garage: ${change}`);
}

/** The newest build, by its day: 20261227. */
async function newestBuild(fetchImpl: typeof fetch, now: Date): Promise<string> {
  for (let days = 0; days < NEWEST_BUILD_DAYS; days++) {
    const day = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
    const url = `${BUILDS}/${day.replaceAll("-", "")}.pmtiles`;
    const response = await fetchImpl(url, { method: "HEAD" });
    if (response.ok) return url;
    if (response.status !== 404) throw new MapError(`${BUILDS}: HTTP ${response.status}`);
  }
  throw new MapError(`no published map from the last ${NEWEST_BUILD_DAYS} days at ${BUILDS}`);
}

export interface FetchOptions {
  countries: readonly string[];
  bbox?: string | undefined;
  maxZoom: number;
  source?: string | undefined;
  dryRun?: boolean;
  /** An empty directory for the cut-out; the caller removes it. */
  dir: string;
}

function areaOf({ countries, bbox, dir }: FetchOptions): {
  area: Extraction["area"];
  probes: LngLat[];
} {
  if (bbox) {
    const box = bbox.split(",").map(Number);
    const [w = NaN, s = NaN, e = NaN, n = NaN] = box;
    if (box.length !== 4 || !(w < e && s < n && w >= -180 && e <= 180 && s >= -85 && n <= 85))
      throw new MapError("--bbox: west,south,east,north in degrees");
    return { area: { bbox: [w, s, e, n].join(",") }, probes: [] };
  }
  const areas = countries.map((code): MapArea => {
    const area = MAP_AREAS[code];
    if (!area)
      throw new MapError(
        `no area for ${code}: use --bbox, or one of ${Object.keys(MAP_AREAS).join(", ")}`,
      );
    return area;
  });
  const region = join(dir, "area.geojson");
  writeFileSync(
    region,
    JSON.stringify({
      type: "MultiPolygon",
      coordinates: areas.flatMap((a) => a.polygons.map((ring) => [ring])),
    }),
  );
  return { area: { region }, probes: areas.map((a) => a.probe) };
}

export async function fetchMap(
  options: FetchOptions,
  deps: {
    storage: MapStorage;
    tool: MapTool;
    log: Log;
    fetchImpl?: typeof fetch;
    now?: Date;
  },
): Promise<void> {
  const { storage, tool, log } = deps;
  const now = deps.now ?? new Date();
  const { maxZoom, bbox, dir } = options;
  const { area, probes } = areaOf(options);
  const source = options.source ?? (await newestBuild(deps.fetchImpl ?? fetch, now));
  const day = /(\d{4})(\d{2})(\d{2})\.pmtiles$/.exec(source);
  const date = day ? `${day[1]}-${day[2]}-${day[3]}` : now.toISOString().slice(0, 10);
  const size = await tool.size({ source, area, maxZoom });
  log(`${source}: ${size} for ${bbox ?? options.countries.join(", ")} to zoom ${maxZoom}`);
  if (options.dryRun) return;

  const target = join(dir, "map.pmtiles");
  log("Cutting it out");
  await tool.extract({ source, target, area, maxZoom });
  log("Checking it");
  await tool.verify(target);
  const map = await checkMap(target, { maxZoom, probes });
  log("Putting it in object storage");
  const { served, deleted, changed } = await renewMap(storage, {
    path: target,
    map,
    date,
    countries: bbox ? [] : options.countries,
  });
  if (!changed) {
    log(`${served.file} is already served`);
    return;
  }
  log(`Now served: ${served.file} (${served.bytes} bytes). Open pages use it within minutes.`);
  if (served.previous) log(`Kept until the next renewal: ${served.previous}`);
  for (const file of deleted) log(`Deleted: ${file}`);
}

/** A directory of its own under `parent`, gone afterwards whatever happens. */
async function inWorkDir<T>(parent: string, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(parent, "laganda-maps-"));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function maps(env: OpsEnv, args: readonly string[]): Promise<number> {
  const [command, ...rest] = args;
  const log: Log = (message) => console.log(message);
  switch (command) {
    case "fetch": {
      const maxZoom = Number(option(rest, "--max-zoom") ?? MAX_ZOOM);
      if (!Number.isInteger(maxZoom) || maxZoom < 10 || maxZoom > MAX_ZOOM)
        throw new MapError(`--max-zoom: from 10 to ${MAX_ZOOM}`);
      const countries = (option(rest, "--countries") ?? Object.keys(MAP_AREAS).join(","))
        .toUpperCase()
        .split(",");
      const parent = option(rest, "--work-dir") ?? tmpdir();
      const dryRun = rest.includes("--dry-run");
      if (!dryRun) {
        await prepareBucket(env, log);
        const { bavail, bsize } = statfsSync(parent);
        log(
          `${parent}: ${((Number(bavail) * bsize) / 1e9).toFixed(1)} GB free (--work-dir chooses another place)`,
        );
      }
      await inWorkDir(parent, async (dir) =>
        fetchMap(
          {
            countries,
            bbox: option(rest, "--bbox"),
            maxZoom,
            source: option(rest, "--source"),
            dryRun,
            dir,
          },
          { storage: mapStorage(env), tool: await mapTool(env.get("PMTILES_BIN"), dir), log },
        ),
      );
      return 0;
    }
    case "invented": {
      const storage = mapStorage(env);
      await prepareBucket(env, log);
      const now = await servedMap(storage);
      // Never in the place of a real one.
      if (now && !now.invented)
        throw new MapError(`${now.file} is a real map; an invented one does not replace it`);
      await inWorkDir(tmpdir(), async (dir) => {
        const path = join(dir, "map.pmtiles");
        writeFileSync(path, inventedMap());
        const map = await checkMap(path, {
          maxZoom: MAX_ZOOM,
          probes: INVENTED_PLACES.map((p) => p.at),
        });
        const { served } = await renewMap(storage, {
          path,
          map,
          date: new Date().toISOString().slice(0, 10),
          countries: [],
          invented: true,
        });
        log(`Now served: ${served.file}, with streets that do not exist (${served.bytes} bytes)`);
      });
      return 0;
    }
    case "status": {
      const served = await servedMap(mapStorage(env));
      log(served ? JSON.stringify(served, null, 2) : "No map: places are shown without one.");
      return served ? 0 : 1;
    }
    default:
      console.error(MAPS_USAGE);
      return 1;
  }
}
