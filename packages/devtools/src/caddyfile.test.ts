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

describe.each(["Caddyfile.dev", "Caddyfile.prod"])("the log of %s", (file) => {
  const text = readFileSync(join(dockerDir, "caddy", file), "utf8");
  const [, pattern = "", to = ""] = /request>uri regexp "([^"]+)" "([^"]+)"/.exec(text) ?? [];
  const logged = (uri: string) => uri.replace(new RegExp(pattern), to);

  it("leaves out the page somebody came from, whose address can hold a key (P4.1)", () => {
    expect(text).toContain("request>headers>Referer delete");
  });

  it("never holds what makes an address to a film or a file work (P4.1)", () => {
    const films = "/laganda-films/films/1.mp4?";
    expect(logged(`${films}X-Amz-Algorithm=a&X-Amz-Signature=secret`)).toBe(`${films}X-Amz--`);
    expect(logged(`${films}partNumber=1&X-Amz-Signature=secret`)).not.toContain("secret");
    expect(logged("/film-answer/secret/send")).toBe("/film-answer/-");
    expect(logged("/film-answer/secret/remove")).toBe("/film-answer/-");
    expect(logged("/api/v1/public/film-agreements/secret")).not.toContain("secret");
    expect(logged("/match-move/secret/send")).toBe("/match-move/-");
    expect(logged("/api/v1/public/match-moves/secret")).not.toContain("secret");
    expect(logged("/maps/files/14/3.pbf")).toBe("/maps/files/-");
    expect(logged("/api/v1/me?x=1")).toBe("/api/v1/me?x=1");
  });
});
