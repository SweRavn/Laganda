// SPDX-License-Identifier: AGPL-3.0-only
// After `next build`: with `inlineCss`, Next.js keeps the whole style sheet in
// every page's manifest and writes it into the page twice, once as data for
// the browser's JavaScript. This takes them out and notes which file is which
// part's sheet; the page gets it from components/page-sheet.tsx.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { type SheetName, SHEETS_FILE } from "../src/server/page-sheets.ts";

interface Sheet {
  inlined: boolean;
  path: string;
  content?: string;
}

/** A page's manifest with its sheets taken out, and the sheets' files by name. */
export function withoutSheets(manifest: string): { text: string; files: Map<SheetName, string> } {
  const start = manifest.indexOf("]=") + 2;
  const files = new Map<SheetName, string>();
  const data = JSON.parse(manifest.slice(start).replace(/;\s*$/, "")) as {
    entryCSSFiles: Record<string, Sheet[]>;
  };
  for (const [entry, sheets] of Object.entries(data.entryCSSFiles)) {
    for (const sheet of sheets) {
      if (!sheet.inlined || sheet.content === undefined) throw new Error(`${entry}: no sheet`);
      const name = entry.endsWith("/app/c/layout") ? "public" : "globals";
      if ((files.get(name) ?? sheet.path) !== sheet.path) throw new Error(`Two sheets: ${name}`);
      files.set(name, sheet.path);
    }
    data.entryCSSFiles[entry] = [];
  }
  return { text: `${manifest.slice(0, start)}${JSON.stringify(data)};`, files };
}

if (import.meta.main) {
  const build = join(import.meta.dirname, "../.next");
  const app = join(build, "server/app");
  const all = new Map<SheetName, string>();
  for (const file of readdirSync(app, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith("_client-reference-manifest.js")) continue;
    const { text, files } = withoutSheets(readFileSync(join(app, file), "utf8"));
    if (files.size === 0) continue;
    for (const [name, path] of files) {
      if ((all.get(name) ?? path) !== path) throw new Error(`Two sheets are called ${name}`);
      all.set(name, path);
    }
    writeFileSync(join(app, file), text);
  }
  if (all.size !== 2)
    throw new Error("Expected globals.css and c/public.css in the pages' manifests");
  writeFileSync(join(build, SHEETS_FILE), JSON.stringify(Object.fromEntries(all)));
}
