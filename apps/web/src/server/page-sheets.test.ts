// SPDX-License-Identifier: AGPL-3.0-only
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { hashesOf, readSheets, sheetOf, SHEETS_FILE } from "./page-sheets.ts";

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
    expect(sheets).toEqual({ globals: "body{}" });
    expect(hashesOf(sheets)).toEqual(["'sha256-fJgEClQWV1hGkK4qHMO0KotTsVnMYMXTq7/suurGyUo='"]);
  });

  it("has none without a build", () => {
    expect(readSheets(join(build, "missing"))).toEqual({});
  });

  it("gives the clubs' public pages theirs, and all others the common one", () => {
    expect(sheetOf("/c/strandvikens-vk/news?lang=en")).toBe("public");
    for (const path of ["/", "/clubs/1", "/training", "/c", "/unknown/c/x"])
      expect(sheetOf(path), path).toBe("globals");
  });
});
