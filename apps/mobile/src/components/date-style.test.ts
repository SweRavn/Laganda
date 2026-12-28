// SPDX-License-Identifier: AGPL-3.0-only
// One date style and one time style, as on the web (P3.33): "27 dec. 2026",
// with the weekday ("full") where something happens, and hours and minutes.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { on24Hours } from "../i18n/use-formatter.ts";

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

it("times come from the formatter with a 24-hour clock", () => {
  const own = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f) && !f.includes(".test.") && !f.endsWith("use-formatter.ts"))
    .filter((f) =>
      /import \{[^}]*useFormatter[^}]*\} from "use-intl"/.test(readFileSync(join(src, f), "utf8")),
    );
  expect(own).toEqual([]);
  expect(on24Hours({ timeStyle: "short" })).toEqual({ timeStyle: "short", hourCycle: "h23" });
  expect(on24Hours({ dateStyle: "medium" })).toEqual({ dateStyle: "medium" });
});
