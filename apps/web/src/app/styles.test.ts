// SPDX-License-Identifier: AGPL-3.0-only
// The first paint waits for the style sheet (docs/performance.md), so the
// clubs' public pages have a small one (c/public.css) and all others
// globals.css. Each page gets exactly one of them, and the small one knows
// every component a public page shows.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const app = import.meta.dirname;
const read = (file: string) => readFileSync(file, "utf8");
const files = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" }).map((f) => join(dir, f));
/** The modules a file imports from this app, types aside. */
const imports = (file: string): string[] =>
  [...read(file).matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?["'](\.[^"']+)["'];/gm)].map((m) =>
    resolve(dirname(file), m[1]!),
  );
function reached(start: string[]): Set<string> {
  const seen = new Set<string>();
  const todo = [...start];
  for (let file = todo.pop(); file; file = todo.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    if (/\.tsx?$/.test(file)) todo.push(...imports(file));
  }
  return seen;
}

/** Parts of the address with pages of their own: `c`, `help`, `(app)`, … */
const parts = readdirSync(app, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .filter((d) => files(join(app, d)).some((f) => f.endsWith("/page.tsx")));

describe("style sheets", () => {
  it("each part has one, from its layout, and the root none", () => {
    expect(parts).toContain("(app)");
    for (const part of parts) {
      const sheets = [...reached([join(app, part, "layout.tsx")])]
        .filter((f) => f.endsWith(".css"))
        .map((f) => relative(app, f));
      expect(sheets, part).toEqual([part === "c" ? "c/public.css" : "globals.css"]);
    }
    // The built page carries that sheet: <StyledBy> says which one.
    for (const part of parts) {
      const layouts = [...reached([join(app, part, "layout.tsx")])].map(read);
      const named = layouts.flatMap((t) => [...t.matchAll(/<StyledBy sheet="(\w+)"/g)]);
      expect(
        named.map((m) => m[1]),
        part,
      ).toEqual([part === "c" ? "public" : "globals"]);
    }
    // Next.js sends these along with every page, with the sheets they import.
    for (const root of ["layout", "not-found", "forbidden", "unauthorized"]) {
      const sheets = [...reached([join(app, `${root}.tsx`)])].filter((f) => f.endsWith(".css"));
      expect(sheets, root).toEqual([]);
    }
  });

  it("the frame's icons are one picture", () => {
    // Each picture in a sheet is opened as a document before the first paint.
    const frame = read(resolve(app, "../../../../packages/ui/src/frame.css"));
    expect(frame.match(/url\("data:image/g)).toHaveLength(1);
  });

  it("a part whose pages can answer 404 has a 404 of its own, within its sheet", () => {
    for (const part of parts) {
      // The API's 404 becomes one in server/public-*.ts; server/data.ts is for signed-in pages.
      const answers = [...reached(files(join(app, part)).filter((f) => f.endsWith(".tsx")))].some(
        (f) =>
          (f.startsWith(join(app, part)) || /\/server\/public-/.test(f)) &&
          /\bnotFound\(\)/.test(read(f)),
      );
      if (answers) expect(existsSync(join(app, part, "not-found.tsx")), part).toBe(true);
    }
  });

  it("the public sheet reads every component the public pages show", () => {
    const sheet = join(app, "c/public.css");
    const sources = [...read(sheet).matchAll(/^@source "([^"]+)";/gm)].map((m) =>
      resolve(dirname(sheet), m[1]!),
    );
    expect(sources.filter((s) => !existsSync(s))).toEqual([]);
    // In the root layout, but not shown on a public page.
    const notShown = [join(app, "../components/footer.tsx")];
    const shown = [...reached(files(join(app, "c")).filter((f) => f.endsWith(".tsx")))]
      .concat(imports(join(app, "layout.tsx")))
      .filter((f) => f.endsWith(".tsx") && /className/.test(read(f)) && !notShown.includes(f));
    const missing = shown.filter((f) => !sources.some((s) => f === s || f.startsWith(`${s}/`)));
    expect(missing.map((f) => relative(app, f))).toEqual([]);
    // From @laganda/ui only the links, whose file is a source as well.
    const shared = shown
      .flatMap((f) => [...read(f).matchAll(/^import (?!type)[^;]*from "(@laganda\/ui[^"]*)";/gm)])
      .filter((m) => m[1] !== "@laganda/ui/links" && /[{,]\s*[A-Z]/.test(m[0]));
    expect(shared.map((m) => m[0])).toEqual([]);
  });
});
