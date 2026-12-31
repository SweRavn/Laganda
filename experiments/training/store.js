// SPDX-License-Identifier: AGPL-3.0-only
// What the training app keeps in this browser: the banks opened here, a copy of
// what is in them, and
// passes and messages the server has not answered for yet. Works without storage too
// (private browsing): then it lasts while the page is open.
const memory = new Map();
const read = (key, otherwise) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? otherwise;
  } catch {
    return memory.get(key) ?? otherwise;
  }
};
const write = (key, value) => {
  memory.set(key, value);
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // No storage, or it is full.
  }
};
const waitingKey = (id, kind) => `traning-waiting-${kind}:${id}`;
const readKey = (id, role) => `traning-read-${role}:${id}`;

/** Banks opened here: { id, role, key, name, expires, saved? }, newest first. */
export const banks = () => read("traning-banks", []);
const same = (a) => (b) => a.id === b.id && a.role === b.role;
export function remember(entry) {
  const list = banks();
  const i = list.findIndex(same(entry));
  if (i >= 0) list[i] = { ...list[i], ...entry };
  else list.unshift(entry);
  write("traning-banks", list.slice(0, 50));
}
export function forgetLink(entry) {
  void dropCopy(entry.id, entry.role);
  write(
    "traning-banks",
    banks().filter((x) => !same(entry)(x)),
  );
}
export const linkOf = (id, role) => banks().find((x) => same({ id, role })(x));

/** What the server has not answered for yet, by kind ("logs", "messages"): ID -> the item. */
export const waiting = (id, kind) => read(waitingKey(id, kind), {});
export const setWaiting = (id, kind, items) =>
  write(waitingKey(id, kind), Object.keys(items).length ? items : null);

/** "chat" or a pass's ID -> the number of the last message read here; null before the first visit. */
export const readMarks = (id, role) => read(readKey(id, role), null);
export const setReadMarks = (id, role, marks) => write(readKey(id, role), marks);

/** The bank is gone: so is everything about it here. */
export function forgetBank(id) {
  void quietly(() => caches.delete(copies(id)));
  for (const kind of ["logs", "messages"]) write(waitingKey(id, kind), null);
  for (const role of ["parent", "athlete"]) write(readKey(id, role), null);
  write(
    "traning-banks",
    banks().filter((x) => x.id !== id),
  );
}

// --- a copy of the bank, to open it without coverage --------------------------------------
// In the browser's cache: it takes more than localStorage does, and pictures as they are.

const copies = (id) => "traning-bank-" + id;
const stateAt = (role) => "/traning/copy/" + role;
const pictureAt = (picture) => "/traning/copy/picture/" + picture;
/** Null when the browser does not let us keep anything, or it is full. */
async function quietly(work) {
  try {
    return (await work()) ?? null;
  } catch {
    return null;
  }
}
const put = (id, at, body) =>
  quietly(async () => (await caches.open(copies(id))).put(at, new Response(body)));
const get = (id, at) => quietly(() => caches.match(at, { cacheName: copies(id) }));

/** `state` has the key that showed it: another key may not open it. */
export const keepCopy = (id, role, state) => put(id, stateAt(role), JSON.stringify(state));
export const copyOf = async (id, role) =>
  quietly(async () => (await get(id, stateAt(role)))?.json());
/** The link is taken from the list, or replaced by the parent. */
export const dropCopy = (id, role) =>
  quietly(async () => {
    const other = role === "parent" ? "athlete" : "parent";
    if (!(await get(id, stateAt(other)))) return caches.delete(copies(id));
    return (await caches.open(copies(id))).delete(stateAt(role));
  });

export const keepPicture = (id, picture, blob) => put(id, pictureAt(picture), blob);
export const keptPicture = async (id, picture) =>
  quietly(async () => (await get(id, pictureAt(picture)))?.blob());
/** Takes away pictures that no text has any longer. */
export const keepOnlyPictures = (id, used) =>
  quietly(async () => {
    const cache = await caches.open(copies(id));
    for (const { url } of await cache.keys()) {
      const [, picture] = url.split("/copy/picture/");
      if (picture && !used.has(picture)) await cache.delete(url);
    }
  });
