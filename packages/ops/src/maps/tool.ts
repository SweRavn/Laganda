// SPDX-License-Identifier: AGPL-3.0-only
// The `pmtiles` program (BSD-3-Clause, a separate process) cuts our area out
// of a published map without fetching the rest of it. One version, whose
// checksums are here; it is fetched when it is needed and deleted afterwards.
// PMTILES_BIN names one that is already installed (macOS, or no way out).
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { MapError } from "./archive.ts";

const VERSION = "1.31.2";
const DOWNLOADS: Readonly<Record<string, { name: string; sha256: string }>> = {
  x64: {
    name: `go-pmtiles_${VERSION}_Linux_x86_64.tar.gz`,
    sha256: "3ed7dbf4ec2e6dfe5e25b6f70d1ffc932729f93c86db353bf514dd71010a312f",
  },
  arm64: {
    name: `go-pmtiles_${VERSION}_Linux_arm64.tar.gz`,
    sha256: "f8bd47e7ea866863489cad588fbaf2f31f42e5821f7a03f009b3769f05801cb1",
  },
};

/** Runs a program and gives back what it wrote; its last lines when it failed. */
function run(command: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const keep = (chunk: Buffer) => (output = (output + chunk.toString()).slice(-20_000));
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("error", (error) => reject(new MapError(`${command}: ${error.message}`)));
    child.on("close", (code) =>
      code === 0
        ? resolve(output)
        : reject(
            new MapError(`${command} failed: ${output.trim().split("\n").slice(-3).join("\n")}`),
          ),
    );
  });
}

export interface Extraction {
  source: string;
  target: string;
  /** A GeoJSON file, or west,south,east,north. */
  area: { region: string } | { bbox: string };
  maxZoom: number;
}

export interface MapTool {
  /** Bytes the cut-out will be. Reads the directory of the published file only. */
  size(extraction: Omit<Extraction, "target">): Promise<string>;
  extract(extraction: Extraction): Promise<void>;
  verify(file: string): Promise<void>;
}

const argsOf = ({ source, area, maxZoom }: Omit<Extraction, "target">, target: string) => [
  "extract",
  source,
  target,
  "region" in area ? `--region=${area.region}` : `--bbox=${area.bbox}`,
  `--maxzoom=${maxZoom}`,
];

const toolAt = (binary: string): MapTool => ({
  async size(extraction) {
    const output = await run(binary, [...argsOf(extraction, "none.pmtiles"), "--dry-run"]);
    return /archive size of ([\d.]+ \w+)/.exec(output)?.[1] ?? "unknown";
  },
  async extract(extraction) {
    await run(binary, argsOf(extraction, extraction.target));
  },
  async verify(file) {
    await run(binary, ["verify", file]);
  },
});

export async function mapTool(binary: string | undefined, dir: string): Promise<MapTool> {
  if (binary) return toolAt(binary);
  const download = process.platform === "linux" ? DOWNLOADS[process.arch] : undefined;
  if (!download)
    throw new MapError(
      "install the pmtiles program (https://github.com/protomaps/go-pmtiles) and name it in PMTILES_BIN",
    );
  const response = await fetch(
    `https://github.com/protomaps/go-pmtiles/releases/download/v${VERSION}/${download.name}`,
  );
  if (!response.ok) throw new MapError(`the pmtiles program: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== download.sha256)
    throw new MapError("the pmtiles program is not the version we have checked");
  const archive = join(dir, download.name);
  writeFileSync(archive, bytes);
  await run("tar", ["-xzf", archive, "-C", dir, "pmtiles"]);
  return toolAt(join(dir, "pmtiles"));
}
