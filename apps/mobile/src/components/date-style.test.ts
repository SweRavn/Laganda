// SPDX-License-Identifier: AGPL-3.0-only
// One date style and one time style, as on the web (P3.33): "27 dec. 2026",
// with the weekday ("full") where something happens, and hours and minutes.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const src = join(__dirname, "..");

it("dates and times have one style each", () => {
  const odd = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f) && !f.includes(".test."))
    .flatMap((file) =>
      [...readFileSync(join(src, file), "utf8").matchAll(/(date|time)Style: "(\w+)"/g)]
        .filter(([, kind, style]) =>
          kind === "date" ? !["medium", "full"].includes(style!) : style !== "short",
        )
        .map(([found]) => `${file}: ${found}`),
    );
  expect(odd).toEqual([]);
});
