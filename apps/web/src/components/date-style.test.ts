// SPDX-License-Identifier: AGPL-3.0-only
// One date style and one time style (P3.33, docs/architecture.md, "Locale"):
// "27 dec. 2026", with the weekday ("full") where something happens, and
// hours and minutes. A date on the server names its zone: without one it is
// shown in the server's.

import { globSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { formatDateTime } from "@laganda/ui";
import { describe, expect, it } from "vitest";

const src = join(import.meta.dirname, "..");
const files = readdirSync(src, { recursive: true, encoding: "utf8" })
  .filter((f) => /\.tsx?$/.test(f) && !f.includes(".test."))
  .map((f) => [f, readFileSync(join(src, f), "utf8")] as const);

describe("dates and times", () => {
  it("have one style each", () => {
    const odd = files.flatMap(([file, text]) =>
      [...text.matchAll(/(?:date|time)Style(?:: |=)"(\w+)".*/g)]
        .filter(
          ([line, style]) =>
            !(line.startsWith("date") ? ["medium", "full"] : ["short"]).includes(style!),
        )
        .map(([line]) => `${file}: ${line}`),
    );
    // The match log's clock shows seconds.
    expect(odd.filter((o) => !o.startsWith("components/match-log.tsx"))).toEqual([]);
  });

  it("have a 24-hour clock in every language, also in emails and files", () => {
    const root = join(src, "../../..");
    const without = globSync("{apps/{web,api,worker},packages/{ui,server-kit}}/src/**/*.{ts,tsx}", {
      cwd: root,
    })
      .filter((file) => !/\.test\.|\/(seed|testing)\//.test(file))
      .flatMap((file) =>
        [
          ...readFileSync(join(root, file), "utf8").matchAll(
            /(?:Intl\.DateTimeFormat|toLocale(?:Time)?String)\((?!"(?:sv-SE|en-US|en-CA)")[^)]{0,400}?(?:timeStyle|hour): [\s\S]{0,200}?\)/g,
          ),
        ]
          .filter(([call]) => !call.includes("hourCycle"))
          .map(() => file),
      );
    expect(without).toEqual([]);
    expect(
      formatDateTime("2026-12-28T15:30:00Z", {
        locale: "en",
        timeZone: "UTC",
        timeStyle: "short",
      }),
    ).toBe("15:30");
  });

  it("name their time zone", () => {
    const without = files.flatMap(([file, text]) =>
      [...text.matchAll(/new Intl\.DateTimeFormat\([\s\S]{0,200}?\.format/g)]
        .filter(([call]) => !call.includes("timeZone"))
        .map(() => file),
    );
    expect(without).toEqual([]);
  });
});
