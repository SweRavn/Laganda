// SPDX-License-Identifier: AGPL-3.0-only
// The message namespaces metro-transformer.js leaves out of the app bundle
// must exist and must not be used by the app: a key from one of them would
// show as the bare key.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { HELP_TOPICS } from "@laganda/help";
import { catalogues } from "@laganda/i18n";

import { HELP_OF_SCREEN } from "../help-screens.ts";
import webOnlyTopics from "./web-only-help-topics.json";
import webOnly from "./web-only-namespaces.json";

const SRC = join(__dirname, "..");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("web-only message namespaces", () => {
  it("are namespaces of the catalogues", () => {
    // "facilities.setup" names a part of a namespace.
    for (const namespace of webOnly) {
      const [name = "", part] = namespace.split(".");
      const found = (catalogues.en as Record<string, Record<string, unknown>>)[name];
      expect(part ? found?.[part] : found).toBeDefined();
    }
  });

  it("are not used by the app", () => {
    // help-screens.ts names help topics (`helpTopics.account.language`), not messages.
    const files = sources(SRC).filter((file) => file !== join(SRC, "help-screens.ts"));
    const used = files.flatMap((file) => {
      const text = readFileSync(file, "utf8");
      return webOnly
        .filter((namespace) =>
          new RegExp(`["'\`]${namespace}\\.|enumKey\\(\\s*["'\`]${namespace}["'\`]`).test(text),
        )
        .map((namespace) => `${namespace} in ${file.slice(SRC.length + 1)}`);
    });
    expect(used).toEqual([]);
  });
});

describe("web-only help topics", () => {
  const used = new Set<string>([
    ...Object.values(HELP_OF_SCREEN),
    ...sources(SRC).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/<HelpButton topic="([^"]+)"/g)].map((m) => m[1]!),
    ),
  ]);

  it("are exactly those that no screen of the app has", () => {
    expect(webOnlyTopics).toEqual(Object.keys(HELP_TOPICS).filter((topic) => !used.has(topic)));
  });

  it("leave at most 20 KB of short texts per language in the bundle", () => {
    for (const catalogue of Object.values(catalogues)) {
      const topics = (catalogue as unknown as { helpTopics: Record<string, object> }).helpTopics;
      const texts = Object.entries(topics).flatMap(([area, names]) =>
        Object.entries(names).filter(([name]) => used.has(`${area}.${name}`)),
      );
      expect(texts.length).toBeGreaterThan(50);
      expect(Buffer.byteLength(JSON.stringify(texts))).toBeLessThan(20 * 1024);
    }
  });
});
