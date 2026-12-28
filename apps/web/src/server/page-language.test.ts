// SPDX-License-Identifier: AGPL-3.0-only
// The API writes some texts itself (consent texts, plugins, names of system
// roles) in the language of Accept-Language, and in English without it. The
// web server calls the API without the browser's headers, so each such call
// must ask for the page's language: this reads the API's controllers and
// fails for one that does not.

import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const API = join(import.meta.dirname, "../../../api/src/modules");
const read = (name: string) => readFileSync(join(import.meta.dirname, name), "utf8");

/** Every endpoint whose method reads the caller's language: "GET clubs/:/privacy". */
const endpoints = globSync("**/*.controller.ts", { cwd: API }).flatMap((file) => {
  const text = readFileSync(join(API, file), "utf8");
  const base = /@Controller\("([^"]*)"\)/.exec(text)?.[1] ?? "";
  return text
    .split("@Endpoint(")
    .slice(1)
    .filter((part) => /(localeOf|localeOfRequest|negotiateLocale)\(request/.test(part))
    .map((part) => ({
      method: /method: "(\w+)"/.exec(part)![1]!,
      path: [base, /path: "([^"]*)"/.exec(part)![1]].filter(Boolean).join("/"),
    }));
});

/** One call of the web server per part, IDs and queries as ":". */
const calls = (text: string, start: RegExp) =>
  text.split(start).map((part) => ({
    part,
    paths: [...part.matchAll(/\/api\/v1\/([^"`\n]*)/g)].map((m) =>
      m[1]!.replace(/\$\{[^}]*\}/g, ":").replace(/\?.*$/, ""),
    ),
  }));

const reads = calls(read("data.ts"), /\nexport const /);
const actions = calls(read("actions.ts"), /\n {2}"[a-z-]+": \{\n/);

describe("texts the API writes come in the page's language", () => {
  it("finds the endpoints", () => {
    expect(endpoints.map((e) => e.path)).toEqual(
      expect.arrayContaining([
        "me/consents",
        "clubs/:clubId/privacy-policy",
        "clubs/:clubId/background-checks/requirements",
        "clubs/:clubId/plugins",
      ]),
    );
  });

  it.each(endpoints)("$method $path", ({ method, path }) => {
    const wanted = path.replace(/:\w+/g, ":");
    const using = (method === "GET" ? reads : actions).filter((c) => c.paths.includes(wanted));
    for (const { part } of using) {
      if (method !== "GET" && !part.includes(`method: "${method}"`)) continue;
      expect(part, `the call to ${path}`).toMatch(/inLanguage: true|localizedGet\(/);
    }
  });
});
