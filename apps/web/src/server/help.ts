// SPDX-License-Identifier: AGPL-3.0-only
// The help's pages (P3.14) as built from packages/help, with the name this
// installation gives the product. The same for everyone: nothing here
// knows who is reading.

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { type HelpBuild, type HelpIndex, type HelpPage, PROBLEMS } from "@laganda/help";
import built from "@laganda/help/built" with { type: "json" };
import { type Locale, SUPPORTED_LOCALES } from "@laganda/i18n";

import { webProductName } from "./config.ts";
import { named } from "./product-texts.ts";
import { solutions } from "./solutions.ts";

let cached: { from: HelpBuild; help: HelpBuild } | undefined;
function help(): HelpBuild {
  // `next dev` loads a changed build as a new object.
  if (cached?.from !== built) cached = { from: built, help: named(built, webProductName()) };
  return cached.help;
}

export const helpLocale = (value: string): Locale | null =>
  SUPPORTED_LOCALES.find((l) => l === value) ?? null;

export const helpIndex = (locale: Locale): HelpIndex => help()[locale].index;

export function helpPage(locale: Locale, id: string): HelpPage | null {
  const { pages } = help()[locale];
  return Object.hasOwn(pages, id) ? pages[id]! : null;
}

const etagOf = (body: string | Uint8Array): string =>
  `"${createHash("sha256").update(body).digest("base64url").slice(0, 27)}"`;

function answer(request: Request, body: string | Uint8Array<ArrayBuffer>, type: string): Response {
  const etag = etagOf(body);
  const headers = {
    // Shared caches too: the same for everyone. Asked again after an update of the server.
    "cache-control": "public, max-age=300, stale-while-revalidate=86400",
    etag,
    // The page itself is what search engines should find.
    "x-robots-tag": "noindex",
  };
  const has = request.headers.get("if-none-match");
  if (has?.split(",").some((t) => t.trim().replace(/^W\//, "") === etag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(body, { headers: { ...headers, "content-type": type } });
}

const fileOf = (locale: Locale, file: string): object | null => {
  if (file === "index") return helpIndex(locale);
  if (file === PROBLEMS) return { locale, solutions: solutions(locale) };
  return helpPage(locale, file);
};

/**
 * GET /help/<locale>/<page>.json, /help/<locale>/index.json, and
 * /help/<locale>/problems.json with every solution (P3.45).
 */
export function helpFile(request: Request, locale: string, file: string): Response {
  const known = helpLocale(locale);
  const content = known && fileOf(known, file);
  if (!content) return new Response(null, { status: 404 });
  return answer(request, JSON.stringify(content), "application/json; charset=utf-8");
}

/** Where the screenshots are: beside the web app, in the container too (Dockerfile). */
const PICTURES = join(process.cwd(), "..", "..", "packages", "help", "screenshots");

/** GET /help/<locale>/pictures/<id>.webp: only pictures that a page shows. */
export async function helpPictureFile(
  request: Request,
  locale: string,
  id: string,
): Promise<Response> {
  const known = helpLocale(locale);
  const shown =
    known &&
    Object.values(help()[known].pages).some((page) =>
      page.blocks.some((b) => b.type === "picture" && b.id === id),
    );
  if (!shown) return new Response(null, { status: 404 });
  const file = await readFile(
    /* turbopackIgnore: true */ join(PICTURES, known, `${id}.webp`),
  ).catch(() => null);
  if (!file) return new Response(null, { status: 404 });
  return answer(request, new Uint8Array(file), "image/webp");
}
