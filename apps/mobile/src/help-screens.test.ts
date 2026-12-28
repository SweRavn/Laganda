// SPDX-License-Identifier: AGPL-3.0-only
// Every screen has a "?" (P3.14 part C), or is listed with a reason. For a
// new screen: its topic, short text and help page (docs/development.md).

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { hasHelp } from "@laganda/help";

import { HELP_NOT_NEEDED, HELP_OF_SCREEN } from "./help-screens.ts";

const APP = join(__dirname, "app", "(app)");
const screens = readdirSync(APP, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".tsx") && !file.endsWith("_layout.tsx"))
  .map((file) => file.slice(0, -".tsx".length));
const listed = [...Object.keys(HELP_OF_SCREEN), ...Object.keys(HELP_NOT_NEEDED)];

describe("the help of the app's screens", () => {
  it("is there for every screen, or a reason", () => {
    expect(screens.length).toBeGreaterThan(80);
    expect(screens.filter((s) => !listed.includes(s))).toEqual([]);
  });

  it("lists no screen that is gone, and none twice", () => {
    expect(listed.filter((s) => !screens.includes(s))).toEqual([]);
    expect(new Set(listed).size).toBe(listed.length);
  });

  it("has a text", () => {
    expect(Object.values(HELP_OF_SCREEN).filter((topic) => !hasHelp(topic))).toEqual([]);
  });

  it("is not lost where a screen makes its own header", () => {
    const lost = Object.keys(HELP_OF_SCREEN).filter((screen) => {
      const source = readFileSync(join(APP, `${screen}.tsx`), "utf8");
      return source.includes("headerRight") && !source.includes("<HelpButton");
    });
    expect(lost).toEqual([]);
  });
});
