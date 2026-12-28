// SPDX-License-Identifier: AGPL-3.0-only
// Budget check (docs/performance.md): the JavaScript a member page loads
// initially, compressed, must stay under 150 KB. Reads each page's HTML from
// the running production build, collects every script it makes the browser
// load (script tags, and the client-component chunks named in the inline RSC
// payload, which the runtime loads before hydrating) and sums their gzip
// size: what the reverse proxy serves (Caddy compresses with zstd or gzip,
// which come out about the same). Inline scripts count too; `nomodule`
// polyfills do not (modern browsers skip them).
//
//   node apps/web/scripts/check-bundle.ts <baseUrl> "<cookie header>" <path>...

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

export const BUDGET_BYTES = 150 * 1024;
/**
 * A club's public page (P3.11) has no script of ours. React and Next.js alone
 * are about 130 KB (measured 134.3 KB in all, 2026-12-24).
 */
export const PUBLIC_BUDGET_BYTES = 138 * 1024;
export const budgetFor = (path: string): number =>
  path.startsWith("/c/") ? PUBLIC_BUDGET_BYTES : BUDGET_BYTES;

/** The style sheets that a page's first paint waits for: about 15 ms a kilobyte on a phone. */
export const STYLE_BUDGET_BYTES = 15 * 1024;
/** The clubs' public pages have a sheet of their own (6.4 KB, 2026-12-27). */
export const PUBLIC_STYLE_BUDGET_BYTES = 8 * 1024;
export const styleBudgetFor = (path: string): number =>
  path.startsWith("/c/") ? PUBLIC_STYLE_BUDGET_BYTES : STYLE_BUDGET_BYTES;

/**
 * The map (P3.30, ADR 0089): everything that is fetched when one is opened,
 * the library, its worker and our own, before the map's own pieces.
 */
export const MAP_BUDGET_BYTES = 430 * 1024;

const compressed = (text: string) => gzipSync(Buffer.from(text), { level: 6 }).length;

export async function initialJavaScript(
  baseUrl: string,
  cookie: string,
  path: string,
): Promise<{
  files: Map<string, number>;
  inline: number;
  pictures: string[];
  styles: number;
  refused: number;
}> {
  let policy = ""; // Of the page, which is fetched first.
  const get = async (url: string) => {
    const res = await fetch(new URL(url, baseUrl), { headers: { cookie }, redirect: "manual" });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    policy ||= res.headers.get("content-security-policy") ?? "";
    return res.text();
  };
  const html = await get(path);
  const skipped = new Set(
    [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*\bnomodule\b/gi)].map((m) => m[1]!),
  );
  const sources = new Set<string>();
  // The RSC payload names chunks without the /_next/ prefix.
  for (const match of html.matchAll(/(?:\/_next\/)?static\/chunks\/[A-Za-z0-9._~%()/-]+?\.js/g)) {
    const src = match[0].startsWith("/_next/") ? match[0] : `/_next/${match[0]}`;
    if (!skipped.has(src)) sources.add(src);
  }
  const files = new Map<string, number>();
  for (const src of sources) files.set(src, compressed(await get(src)));
  const inline = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => m[1]!)
    .join("\n");
  // React preloads a picture without fetchPriority="low" or loading="lazy"; it then takes the
  // phone's line from the style sheets that the first paint waits for. One may, when it is the
  // largest thing on the page and says so with fetchPriority="high" (PublicPostCards).
  const preloaded = [...html.matchAll(/<link\b[^>]*\bas="image"[^>]*>/g)].map((m) => m[0]);
  const chosen = preloaded.find((link) => /\bfetchPriority="high"/i.test(link));
  const pictures = preloaded.filter((link) => link !== chosen);
  // Fetched ones too, not only those in use: they share the phone's line.
  let styles = 0;
  const sheets = [...html.matchAll(/<link\b[^>]*\bhref="([^"]+\.css)"[^>]*>/g)].map((m) => m[1]!);
  for (const href of new Set(sheets)) styles += compressed(await get(href));
  // The build puts the page's own sheet in the document. The browser refuses it, and shows a page
  // without any look, unless the policy has its checksum.
  let refused = 0;
  for (const [, sheet = ""] of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)) {
    styles += compressed(sheet);
    const sum = createHash("sha256").update(sheet).digest("base64");
    if (!policy.includes(`'sha256-${sum}'`)) refused += 1;
    // Its typefaces and icons: next.config.ts corrects their addresses.
    if (/url\(["']?(?!["']?(?:\/_next\/|data:))/.test(sheet)) refused += 1;
  }
  return { files, inline: compressed(inline), pictures, styles, refused };
}

/**
 * Chunks of a build with Zod in them: a value imported from the root of
 * @laganda/shared in code for the browser brings every schema, about 170 KB.
 * All chunks, also those loaded later and by pages nobody measures.
 */
export function chunksWithSchemas(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".js"))
    .filter((f) => readFileSync(join(directory, f), "utf8").includes("ZodError"));
}

/** The build's files with the map's code in them, by their size as served. */
export function mapFiles(directory: string): Map<string, number> {
  if (!existsSync(directory)) return new Map();
  return new Map(
    readdirSync(directory, { recursive: true, encoding: "utf8" })
      .filter((f) => /\.m?js$/.test(f))
      .map((f) => [f, readFileSync(join(directory, f), "utf8")] as const)
      // The library's class names, the worker's sources, the file's format, and our own.
      .filter(([, code]) => /maplibregl|registerWorkerSource|PMTiles|place-map-canvas/.test(code))
      .map(([f, code]) => [f, compressed(code)]),
  );
}

if (import.meta.main) {
  const [baseUrl, cookie, ...paths] = process.argv.slice(2);
  if (!baseUrl || cookie === undefined || paths.length === 0) {
    throw new Error('usage: check-bundle.ts <baseUrl> "<cookie>" <path>...');
  }
  let failed = false;
  const schemas = chunksWithSchemas(join(import.meta.dirname, "../.next/static/chunks"));
  if (schemas.length > 0) {
    console.error(
      `Zod is in the browser's code (${schemas.join(", ")}): import from an entry of its own, as @laganda/shared/person-display (docs/performance.md).`,
    );
    failed = true;
  }
  const map = mapFiles(join(import.meta.dirname, "../.next/static"));
  const mapBytes = [...map.values()].reduce((a, b) => a + b, 0);
  console.log(
    `The map: ${(mapBytes / 1024).toFixed(1)} KB (${map.size} files) of ${MAP_BUDGET_BYTES / 1024} KB`,
  );
  if (mapBytes > MAP_BUDGET_BYTES || (existsSync(".next") && map.size === 0)) {
    console.error("The map is over its budget, or its files are not found (docs/performance.md).");
    failed = true;
  }
  for (const path of paths) {
    const { files, inline, pictures, styles, refused } = await initialJavaScript(
      baseUrl,
      cookie,
      path,
    );
    const total = [...files.values()].reduce((a, b) => a + b, 0) + inline;
    const budget = budgetFor(path);
    const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
    console.log(
      `${path}: ${kb(total)} (${files.size} files, inline ${kb(inline)}) of ${kb(budget)}`,
    );
    for (const [file, size] of [...files].sort((a, b) => b[1] - a[1]).slice(0, 5)) {
      console.log(`  ${kb(size).padStart(9)}  ${file}`);
    }
    if (total > budget) failed = true;
    const styleBudget = styleBudgetFor(path);
    console.log(`  ${kb(styles).padStart(9)}  style sheets, of ${kb(styleBudget)}`);
    if (styles > styleBudget) failed = true;
    if (styles === 0 || refused > 0) {
      console.error(
        `${path}: the browser gets no style sheet, refuses the one in the page, or cannot find its typefaces.`,
      );
      failed = true;
    }
    if ([...files.keys()].some((f) => map.has(f.replace("/_next/static/", "")))) {
      console.error(`${path}: the map's code is in the page. It is fetched when a map is opened.`);
      failed = true;
    }
    for (const picture of pictures) {
      console.error(`${path}: a picture is preloaded before the style sheet: ${picture}`);
      failed = true;
    }
  }
  if (failed) {
    console.error(
      "Initial JavaScript or style sheets over budget, or a line above (docs/performance.md).",
    );
    process.exit(1);
  }
}
