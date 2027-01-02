// SPDX-License-Identifier: AGPL-3.0-only
// Writes built/page.json: the one HTML document that the app shows in its web
// view (P3.28 part D). It is in the repository, so that the app is built from
// it without a step before; a test fails when it is not what the source gives.
//   pnpm --filter @laganda/editor page
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
export const PAGE_FILE = at("../built/page.json");

const TARGET = ["es2022", "chrome100", "safari16.4"];

async function bundled(path: string): Promise<string> {
  const result = await build({
    entryPoints: [at(path)],
    bundle: true,
    write: false,
    minify: true,
    format: "iife",
    target: TARGET,
    // The same bytes for Hermes and the web view, whatever they take a text to be.
    charset: "ascii",
    legalComments: "none",
    // Nothing of the text may end in the phone's log.
    drop: ["console", "debugger"],
  });
  const text = result.outputFiles[0]!.text.trim();
  if (/<\/(script|style)/i.test(text)) throw new Error(`${path}: would end its element`);
  return text;
}

const checksum = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

export async function buildPage(): Promise<string> {
  const [script, style] = await Promise.all([
    bundled("../src/page/page.ts"),
    bundled("../src/page/page.css"),
  ]);
  const policy = [
    "default-src 'none'",
    `script-src ${checksum(script)}`,
    `style-src ${checksum(style)}`,
    "img-src data: blob:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
    '<meta name="referrer" content="no-referrer">',
    '<meta name="format-detection" content="telephone=no,date=no,address=no,email=no">',
    '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">',
    `<title>.</title><style>${style}</style></head><body>`,
    '<span id="label" hidden></span><textarea hidden></textarea><div></div>',
    `<script>${script}</script></body></html>`,
  ].join("");
}

/** As it is in the repository. */
export const pageFile = (html: string): string => `${JSON.stringify({ html })}\n`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const html = await buildPage();
  mkdirSync(dirname(PAGE_FILE), { recursive: true });
  writeFileSync(PAGE_FILE, pageFile(html));
  console.log(`built/page.json: ${(html.length / 1024).toFixed(1)} KB`);
}
