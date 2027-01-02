// SPDX-License-Identifier: AGPL-3.0-only
// The page that the app carries (P3.28 part D): that it is the one the source
// gives, and the web view's rules that are in the document itself. What it
// does in a browser: apps/web/e2e/app-editor.spec.ts.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { buildPage, PAGE_FILE, pageFile } from "../scripts/build-page.ts";

const file = readFileSync(PAGE_FILE, "utf8");
const { html } = JSON.parse(file) as { html: string };
const between = (tag: string) => {
  const all = [...html.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))];
  expect(all, tag).toHaveLength(1);
  return all[0]![1]!;
};
const checksum = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

it("is what the source gives: run `pnpm --filter @laganda/editor page`", async () => {
  // Not compared by the matcher, which would print a quarter of a megabyte.
  expect(file === pageFile(await buildPage())).toBe(true);
});

describe("the document", () => {
  it("allows its own script and style, pictures handed in, and nothing else", () => {
    const policy = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1];
    expect(policy?.split("; ").toSorted()).toEqual(
      [
        "default-src 'none'",
        `script-src ${checksum(between("script"))}`,
        `style-src ${checksum(between("style"))}`,
        "img-src data: blob:",
        "base-uri 'none'",
        "form-action 'none'",
      ].toSorted(),
    );
    // Before anything that it is to stop.
    expect(html.indexOf("Content-Security-Policy")).toBeLessThan(html.indexOf("<style>"));
  });
  it("is one file: nothing is fetched", () => {
    const around = html.replace(between("script"), "").replace(between("style"), "");
    expect(around).not.toMatch(/<(link|img|iframe|object|embed|base)\b|\ssrc=/i);
    expect(between("style")).not.toMatch(/url\(|@import/);
  });
  it("writes nothing in the phone's log and keeps nothing", () => {
    expect(between("script")).not.toMatch(
      /console\.|localStorage|sessionStorage|indexedDB|document\.cookie/,
    );
  });
  it("stays small", () => {
    expect(html.length).toBeLessThan(320 * 1024);
  });
});
