// SPDX-License-Identifier: AGPL-3.0-only
// Lets the training app open without coverage: its own files, nothing else.
// What is in a bank is kept by the page (store.js), and the API is never
// answered from here. The server fills in the two values (api.mjs), so a new
// version of any file gives a new worker, and pages opened with the one before are
// opened again.
const VERSION = "%VERSION%";
const FILES = ["%FILES%"];
const CACHE = "traning-files-" + VERSION;

addEventListener("install", (e) => {
  skipWaiting();
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(FILES.map((file) => new Request(file, { cache: "reload" })))),
  );
});
addEventListener("activate", (e) => {
  const old = (name) => name.startsWith("traning-files-") && name !== CACHE;
  e.waitUntil(
    (async () => {
      const before = (await caches.keys()).filter(old);
      await Promise.all(before.map((name) => caches.delete(name)));
      await clients.claim();
      if (!before.length) return;
      for (const page of await clients.matchAll({ type: "window" })) {
        const url = new URL(page.url);
        // Another address than the page has: the same one with a # would not load.
        url.searchParams.set("ny", VERSION);
        // Not waited for: the page is answered from here, once this is done.
        if (/^\/traning(\/|$)/.test(url.pathname)) page.navigate(url).catch(() => {});
      }
    })(),
  );
});
addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  let file = url.pathname;
  // Every bank is the same page; what is in it comes from the API.
  if (e.request.mode === "navigate" && /^\/traning\/[\w-]{16,32}$/.test(file))
    file = "/traning/bank.html";
  if (!FILES.includes(file)) return;
  e.respondWith(
    caches
      .open(CACHE)
      .then((c) => c.match(file))
      .then((kept) => kept ?? fetch(e.request)),
  );
});
