// SPDX-License-Identifier: AGPL-3.0-only
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import nextConfig from "../../next.config.ts";
import { hasMap, proxy, sendsToStorage } from "../proxy.ts";
import { isSitePreviewPath, SITE_PREVIEW_SOURCE, sitePreviewPath } from "./public-path.ts";
import {
  contentSecurityPolicy,
  FRAMED_HEADERS,
  newNonce,
  SECURITY_HEADERS,
} from "./security-headers.ts";

const directives = (policy: string) =>
  new Map(
    policy.split("; ").map((d) => {
      const [name = "", ...values] = d.split(" ");
      return [name, values] as const;
    }),
  );

describe("content security policy", () => {
  const nonce = newNonce();
  const production = directives(
    contentSecurityPolicy({ nonce, development: false, formActions: ["https://auth.example"] }),
  );

  it("allows scripts and styles only with the request's nonce, never inline or eval", () => {
    expect(production.get("script-src")).toEqual([
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
    ]);
    expect(production.get("style-src")).toEqual(["'self'", `'nonce-${nonce}'`]);
    for (const values of production.values()) {
      expect(values).not.toContain("'unsafe-inline'");
      expect(values).not.toContain("'unsafe-eval'");
    }
  });

  it("allows the map's policy only on the pages with a map, and no other host there (P3.30)", () => {
    const options = { nonce, development: false, formActions: [] };
    const map = directives(contentSecurityPolicy({ ...options, map: true }));
    const without = directives(contentSecurityPolicy(options));
    expect(map.get("trusted-types")).toEqual([
      "nextjs",
      "nextjs#bundler",
      "ProseMirrorClipboard",
      "map",
      "'allow-duplicates'",
    ]);
    expect(without.get("trusted-types")).not.toContain("map");
    map.delete("trusted-types");
    without.delete("trusted-types");
    expect(map).toEqual(without);
    expect(map.get("connect-src")).toEqual(["'self'"]);
    expect(map.get("worker-src")).toEqual(["'self'"]);
    const publicPage = contentSecurityPolicy({ ...options, map: true, publicPage: true });
    expect(directives(publicPage).get("trusted-types")).not.toContain("map");

    const id = "0199a000-0000-7000-8001-000000000001";
    for (const path of [`/activities/${id}`, `/clubs/${id}/locations`])
      expect(hasMap(path), path).toBe(true);
    for (const path of ["/", `/activities/${id}/edit`, `/clubs/${id}`, "/c/strandvikens-vk"])
      expect(hasMap(path), path).toBe(false);
  });

  it("lets only the pages where a training programme is written send to the storage (P3.38)", () => {
    const id = "0199a000-0000-7000-8001-000000000001";
    const programmes = "/me/training/programmes";
    const given = `/groups/${id}/given-programmes`;
    for (const path of [
      `${programmes}/new`,
      `${programmes}/${id}/edit`,
      `${given}/new`,
      `${given}/${id}/edit`,
    ])
      expect(sendsToStorage(path), path).toBe(true);
    for (const path of [
      "/",
      programmes,
      `${programmes}/${id}`,
      given,
      `${given}/${id}`,
      `/activities/${id}/edit`,
    ])
      expect(sendsToStorage(path), path).toBe(false);
  });

  it("allows this build's style sheets in the page by their checksum", () => {
    const styles = ["'sha256-abc='"];
    const options = { nonce, styles, formActions: [] };
    expect(
      directives(contentSecurityPolicy({ ...options, development: false })).get("style-src"),
    ).toEqual(["'self'", `'nonce-${nonce}'`, "'sha256-abc='"]);
    // A checksum would turn 'unsafe-inline' off, which `next dev` needs.
    expect(
      directives(contentSecurityPolicy({ ...options, development: true })).get("style-src"),
    ).toEqual(["'self'", "'unsafe-inline'"]);
  });

  it("forbids framing, plugins and base changes; enforces Trusted Types", () => {
    expect(production.get("frame-ancestors")).toEqual(["'none'"]);
    expect(production.get("object-src")).toEqual(["'none'"]);
    expect(production.get("base-uri")).toEqual(["'none'"]);
    expect(production.get("form-action")).toEqual(["'self'", "https://auth.example"]);
    expect(production.get("require-trusted-types-for")).toEqual(["'script'"]);
  });

  it("lets this site alone frame the preview of a club's public page, and nothing else", async () => {
    const id = "0199a000-0000-7000-8001-000000000001";
    const framed = directives(
      contentSecurityPolicy({ nonce, development: false, formActions: [], framedBySelf: true }),
    );
    expect(framed.get("frame-ancestors")).toEqual(["'self'"]);
    framed.set("frame-ancestors", ["'none'"]);
    expect(framed).toEqual(
      directives(contentSecurityPolicy({ nonce, development: false, formActions: [] })),
    );

    expect(isSitePreviewPath(sitePreviewPath(id))).toBe(true);
    for (const path of [
      `/clubs/${id}/public-site`,
      `/clubs/${id}/public-site/content`,
      `/clubs/${id}/public-site/preview/more`,
      `/clubs/anything/public-site/preview`,
      `/c/${id}/public-site/preview`,
      "/",
    ])
      expect(isSitePreviewPath(path), path).toBe(false);
    const policyOf = (path: string) =>
      proxy(new NextRequest(`https://laganda.example${path}`)).headers.get(
        "content-security-policy",
      );
    expect(policyOf(sitePreviewPath(id))).toContain("frame-ancestors 'self'");
    expect(policyOf(`/clubs/${id}/public-site`)).toContain("frame-ancestors 'none'");

    // The older header says the same, for that page only; the last rule that matches decides.
    const rules = await (await nextConfig("phase-production-server")).headers!();
    expect(rules.map((r) => r.source)).toEqual(["/:path*", SITE_PREVIEW_SOURCE]);
    const frameOptions = (headers: readonly { key: string; value: string }[]) =>
      headers.filter((h) => h.key === "X-Frame-Options").map((h) => h.value);
    expect(frameOptions(rules[0]!.headers)).toEqual(["DENY"]);
    expect(frameOptions(rules[1]!.headers)).toEqual(["SAMEORIGIN"]);
    expect(FRAMED_HEADERS.filter((h) => h.key !== "X-Frame-Options")).toEqual(
      SECURITY_HEADERS.filter((h) => h.key !== "X-Frame-Options"),
    );
  });

  it("lets the text editor read what is pasted on signed-in pages only (ADR 0088)", () => {
    expect(production.get("trusted-types")).toContain("ProseMirrorClipboard");
    const open = directives(
      contentSecurityPolicy({ nonce, development: false, formActions: [], publicPage: true }),
    );
    expect(open.get("trusted-types")).toEqual(["nextjs", "nextjs#bundler", "'allow-duplicates'"]);
  });

  it("relaxes only next dev (eval and the error overlay's styles), never inline scripts", () => {
    const dev = directives(contentSecurityPolicy({ nonce, development: true, formActions: [] }));
    expect(dev.get("script-src")).toContain("'unsafe-eval'");
    expect(dev.get("script-src")).not.toContain("'unsafe-inline'");
    expect(dev.get("style-src")).toContain("'unsafe-inline'");
    expect(dev.has("require-trusted-types-for")).toBe(false);
  });

  it("uses a fresh 128-bit nonce", () => {
    expect(Buffer.from(nonce, "base64")).toHaveLength(16);
    expect(newNonce()).not.toBe(nonce);
  });

  it("sets the other security headers", () => {
    const names = SECURITY_HEADERS.map((h) => h.key);
    expect(names).toEqual(
      expect.arrayContaining(["X-Frame-Options", "X-Content-Type-Options", "Referrer-Policy"]),
    );
  });
});

describe("the chat's WebSocket (P2.1)", () => {
  it("lets scripts connect to the API's WebSocket origin only", () => {
    const csp = contentSecurityPolicy({
      nonce: "n",
      development: false,
      formActions: [],
      connectSources: ["wss://api.example"],
    });
    expect(csp).toContain("connect-src 'self' wss://api.example;");
  });
});

describe("profile pictures (P3.3)", () => {
  it("lets images load from the object storage's origin only", () => {
    const csp = contentSecurityPolicy({
      nonce: "n",
      development: false,
      formActions: [],
      imageSources: ["https://s3.example"],
      mediaSources: ["https://s3.example"],
    });
    expect(csp).toContain("img-src 'self' data: blob: https://s3.example;");
    expect(csp).toContain("media-src 'self' https://s3.example;");
  });
});
