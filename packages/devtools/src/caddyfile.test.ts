// SPDX-License-Identifier: AGPL-3.0-only
// The API's internal addresses (/internal/*, called by Zitadel) are never
// served on its public host. Caddy runs every `handle` before a `respond`
// that stands alone, so beside a `handle` such a rule blocks nothing.
// Also the ways on from the login pages (ADR 0005).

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

describe.each([
  ["Caddyfile.dev", "{$PUBLIC_WEB_URL}", "compose.dev.yml"],
  ["Caddyfile.prod", "{$REDIRECT_TARGET}", "compose.prod.yml"],
])("the login pages in %s", (file, web, compose) => {
  const rules = site(file, "{$AUTH_DOMAIN}");

  it("lead on to the web app where they end in an error or in nothing", () => {
    expect(rules).toContain(`\timport login_ways_on ${web}\n`);
    expect(rules).toContain(`redir ${web}/auth/login/again?from=lost 303`);
    // Before the rule that hands everything to the login UI.
    expect(rules.indexOf("handle @login_page {")).toBeLessThan(
      rules.indexOf("handle /ui/v2/login* {"),
    );
    const ways = site(file, "(login_ways_on)");
    expect(ways).toContain("handle /ui/v2/login/again {");
    expect(ways).toContain("handle /ui/v2/login/verify/success {");
    expect(ways).toContain("not path /ui/v2/login/_next/*");
  });

  it("have our own page for when nothing answers", () => {
    expect(rules).toContain("\timport away\n");
    const services = readFileSync(join(dockerDir, compose), "utf8");
    expect(services).toContain("./caddy/away.html:/srv/away/away.html:ro");
    expect(services).toContain(`${web.slice(2, -1)}:`);
    const page = readFileSync(join(dockerDir, "caddy/away.html"), "utf8");
    for (const lang of ["sv", "nb", "en"]) expect(page).toContain(`<section lang="${lang}">`);
    // Nothing that would have to be fetched, and nobody's name.
    expect(page).not.toMatch(/src=|url\(|href="[^"]/);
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
    expect(logged("/ui/v2/login/verify?code=secret&userId=1")).toBe("/ui/v2/login/verify?-");
    expect(logged("/auth/callback?code=secret&state=1")).toBe("/auth/callback?-");
    expect(logged("/api/v1/me?x=1")).toBe("/api/v1/me?x=1");
  });
});
