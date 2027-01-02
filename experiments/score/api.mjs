// SPDX-License-Identifier: AGPL-3.0-only
// The score counter on the small apps' server: it only hands out the pages.
// A match lives in the phone that counts it (store.js); nothing about it is
// sent here, so there is nothing to store, log or delete.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { problem, send } from "../tournament/server/http.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));

/** The app: `owns(path)` says which addresses are its own and `handle` answers them. */
export function createScore() {
  const html = "text/html; charset=utf-8";
  const page = (file) => readFileSync(join(here, file));
  const assets = Object.fromEntries(
    ["score.js", "store.js", "start.js", "match.js", "style.css"].map((file) => [
      "/poang/" + file,
      {
        body: page(file),
        type: file.endsWith(".js") ? "text/javascript; charset=utf-8" : "text/css; charset=utf-8",
      },
    ]),
  );
  const pages = { "/poang": page("start.html"), "/poang/match": page("match.html") };

  /** What a phone needs to put the counter on the home screen. */
  const manifest = JSON.stringify({
    id: "/poang",
    start_url: "/poang",
    scope: "/poang",
    name: "Poängräknare",
    short_name: "Poäng",
    lang: "sv",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#7650ad",
    icons: [
      { src: "/look/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/look/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/look/icon-full-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  });

  // What the pages need to open without coverage (sw.js), and a name for exactly this version.
  const shared = {
    "/look/laganda.css": "look/laganda.css",
    "/look/icon.svg": "look/icon.svg",
    "/look/figtree.woff2": "look/figtree.woff2",
  };
  const files = [
    ...Object.keys(pages),
    ...Object.keys(assets),
    "/poang/app.webmanifest",
    ...Object.keys(shared),
  ];
  const version = createHash("sha256").update(manifest);
  for (const body of [...Object.values(pages), ...Object.values(assets).map((x) => x.body)])
    version.update(body);
  for (const file of Object.values(shared)) version.update(page("../tournament/" + file));
  const worker = page("sw.js")
    .toString()
    .replace("%VERSION%", version.digest("hex").slice(0, 16))
    .replace('["%FILES%"]', JSON.stringify(files));

  return {
    owns: (path) => path === "/poang" || path.startsWith("/poang/"),
    async handle(req, res, url) {
      const path = url.pathname;
      if (req.method !== "GET") return problem(res, 405, "Method not allowed");
      if (Object.hasOwn(pages, path)) return send(res, 200, pages[path], html);
      if (Object.hasOwn(assets, path)) return send(res, 200, assets[path].body, assets[path].type);
      if (path === "/poang/app.webmanifest")
        return send(res, 200, manifest, "application/manifest+json; charset=utf-8");
      if (path === "/poang/sw.js")
        return send(res, 200, worker, "text/javascript; charset=utf-8", {
          "service-worker-allowed": "/poang",
        });
      return problem(res, 404, "Not found");
    },
    close() {},
  };
}
