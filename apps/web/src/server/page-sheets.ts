// SPDX-License-Identifier: AGPL-3.0-only
// A built page carries its style sheet, because the first paint waits for it
// (docs/performance.md). scripts/move-sheets.ts says after the build which
// file is which part's sheet; components/page-sheet.tsx writes it into the
// page. The Content Security Policy names the sheets by their checksum: the
// browser takes those of this build and no other inline style.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** `globals.css`, or `c/public.css` for the clubs' public pages. */
export type SheetName = "globals" | "public";
export interface Sheet {
  /** Its address, for a page that comes without a document of its own. */
  href: string;
  css: string;
}
export type Sheets = Partial<Record<SheetName, Sheet>>;

/** Where the build writes the files' names, from `.next`. */
export const SHEETS_FILE = "server/page-sheets.json";

/** The sheets of a build; none in `next dev`, whose pages link to theirs. */
export function readSheets(build: string): Sheets {
  let files: Record<string, string>;
  try {
    files = JSON.parse(readFileSync(join(build, SHEETS_FILE), "utf8")) as Record<string, string>;
  } catch {
    return {};
  }
  return Object.fromEntries(
    Object.entries(files).map(([name, file]) => [
      name,
      { href: `/_next/${file}`, css: readFileSync(join(build, file), "utf8") },
    ]),
  );
}

export const hashesOf = (sheets: Sheets): string[] =>
  Object.values(sheets).map(
    ({ css }) => `'sha256-${createHash("sha256").update(css).digest("base64")}'`,
  );

/**
 * Those of the running build, read once. On `globalThis`, where the server's
 * rendering of components/page-sheet.tsx finds them: it has no file system.
 */
export const builtSheets = (): Sheets =>
  ((globalThis as { lagandaSheets?: Sheets }).lagandaSheets ??=
    // Not an old build's, beside `next dev`.
    process.env.NODE_ENV === "production" ? readSheets(join(process.cwd(), ".next")) : {});

let hashes: string[] | undefined;
export const styleHashes = (): string[] => (hashes ??= hashesOf(builtSheets()));
