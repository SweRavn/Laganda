// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { withoutSheets } from "./move-sheets.ts";

const manifest = (entryCSSFiles: object) =>
  `globalThis.M=(globalThis.M||{});globalThis.M["/x"]=${JSON.stringify({ entryCSSFiles, other: 1 })};`;
const sheet = (path: string) => [{ inlined: true, path, content: "body{}" }];

describe("the sheets in a page's manifest", () => {
  it("are taken out, and the files named", () => {
    const { text, files } = withoutSheets(
      manifest({ "/a/app/c/layout": sheet("p.css"), "/a/app/(app)/layout": sheet("g.css") }),
    );
    expect(text).toBe(manifest({ "/a/app/c/layout": [], "/a/app/(app)/layout": [] }));
    expect(Object.fromEntries(files)).toEqual({ public: "p.css", globals: "g.css" });
  });

  it("stops the build when Next.js no longer writes them as we know them", () => {
    expect(() =>
      withoutSheets(manifest({ "/a/app/x/layout": [{ inlined: false, path: "g.css" }] })),
    ).toThrow();
    expect(() =>
      withoutSheets(
        manifest({ "/a/app/x/layout": sheet("1.css"), "/a/app/y/layout": sheet("2.css") }),
      ),
    ).toThrow();
  });
});
