// SPDX-License-Identifier: AGPL-3.0-only
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { hashesOf, readSheets, SHEETS_FILE } from "./page-sheets.ts";

const build = mkdtempSync(join(tmpdir(), "sheets-"));
afterAll(() => {
  rmSync(build, { recursive: true });
});

describe("the style sheets of a build", () => {
  it("reads each and names it by its checksum", () => {
    mkdirSync(join(build, "server"));
    writeFileSync(join(build, "a.css"), "body{}");
    writeFileSync(join(build, SHEETS_FILE), JSON.stringify({ globals: "a.css" }));
    const sheets = readSheets(build);
    expect(sheets).toEqual({ globals: { href: "/_next/a.css", css: "body{}" } });
    expect(hashesOf(sheets)).toEqual(["'sha256-fJgEClQWV1hGkK4qHMO0KotTsVnMYMXTq7/suurGyUo='"]);
  });

  it("has none without a build", () => {
    expect(readSheets(join(build, "missing"))).toEqual({});
  });
});
