// SPDX-License-Identifier: AGPL-3.0-only
// Lets the score counter open without coverage: its own files, nothing else.
// The match is kept by the page (store.js) and never comes here. The server
// fills in the two values (api.mjs), so a new version of any file gives a new
// worker. A page that is open keeps the files it has until it is opened again:
// nobody's board is loaded again in the middle of a match.
const VERSION = "%VERSION%";
const FILES = ["%FILES%"];
const CACHE = "poang-files-" + VERSION;

addEventListener("install", (e) => {
  skipWaiting();
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(FILES.map((file) => new Request(file, { cache: "reload" })))),
  );
});
addEventListener("activate", (e) => {
  const old = (name) => name.startsWith("poang-files-") && name !== CACHE;
  e.waitUntil(
    (async () => {
      const before = (await caches.keys()).filter(old);
      await Promise.all(before.map((name) => caches.delete(name)));
      await clients.claim();
    })(),
  );
});
addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (!FILES.includes(url.pathname)) return;
  e.respondWith(
    caches
      .open(CACHE)
      .then((c) => c.match(url.pathname))
      .then((kept) => kept ?? fetch(e.request)),
  );
});
