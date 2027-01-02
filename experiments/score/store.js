// SPDX-License-Identifier: AGPL-3.0-only
// What the score counter keeps, all of it in this browser and nowhere else:
// the match being played, the last setup made by hand and a few choices. A
// browser that refuses to keep anything (private browsing) still works: then
// it lasts while the page is open.
const memory = new Map();
const name = (key) => "poang-" + key;

export function read(key, otherwise = null) {
  try {
    const kept = localStorage.getItem(name(key));
    if (kept !== null) return JSON.parse(kept);
  } catch {
    // Refused, or not JSON: the page's own copy.
  }
  return memory.get(key) ?? otherwise;
}

/** True when the browser kept it, so that it is there after a reload. */
export function write(key, value) {
  memory.set(key, value);
  try {
    if (value === null) localStorage.removeItem(name(key));
    else localStorage.setItem(name(key), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** Lets the pages open without coverage. Nothing is lost where it can not be done. */
export const worksOffline = () =>
  navigator.serviceWorker?.register("/poang/sw.js", { scope: "/poang" }).catch(() => {});
