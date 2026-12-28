// SPDX-License-Identifier: AGPL-3.0-only
// Every bundled plugin says what it is called (the Tillägg page shows it).

import { describe, expect, it } from "vitest";

import { bundledPlugins, localSystems } from "./plugins.ts";

describe("bundled plugins", () => {
  it.each(bundledPlugins(false).map((p) => [p.manifest.id, p] as const))(
    "%s has a name in every language",
    (_id, plugin) => {
      for (const texts of Object.values(plugin.manifest.texts)) {
        expect(
          Object.keys(texts).some((key) => key === "plugin.name" || key.endsWith(".scheme")),
        ).toBe(true);
      }
    },
  );

  it("are only real ones in production, and nothing is played in the process", () => {
    expect(bundledPlugins(true).filter((p) => /fake/.test(p.manifest.id))).toEqual([]);
    expect(localSystems(true)).toEqual([]);
    expect(bundledPlugins(false).filter((p) => /fake/.test(p.manifest.id))).toHaveLength(2);
  });
});
