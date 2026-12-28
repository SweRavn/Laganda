// SPDX-License-Identifier: AGPL-3.0-only
// The API's internal addresses (/internal/*, called by Zitadel) are never
// served on its public host. Caddy runs every `handle` before a `respond`
// that stands alone, so beside a `handle` such a rule blocks nothing.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { dockerDir } from "./paths.ts";

/** The block that starts with `name {` at the left margin. */
function site(file: string, name: string): string {
  const text = readFileSync(join(dockerDir, "caddy", file), "utf8");
  const from = text.indexOf(`\n${name} {\n`);
  expect(from, `${file}: ${name}`).toBeGreaterThan(-1);
  return text.slice(from, text.indexOf("\n}\n", from));
}

describe.each([
  ["Caddyfile.dev", "api.{$APP_DOMAIN}"],
  ["Caddyfile.prod", "{$API_DOMAIN}"],
])("%s", (file, name) => {
  it("answers 404 for internal addresses before the API is reached", () => {
    const rules = site(file, name);
    const blocked = rules.indexOf("\thandle /internal/* {\n\t\trespond 404\n\t}");
    expect(blocked).toBeGreaterThan(-1);
    expect(blocked).toBeLessThan(rules.indexOf("\thandle {"));
  });
});
