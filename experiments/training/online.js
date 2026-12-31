// SPDX-License-Identifier: AGPL-3.0-only
// The bank page's connection to the server (api.mjs): everything the link may
// see, kept up to date over a live stream, and passes and messages that wait
// for coverage and are sent again. No drawing here: bank.js listens to `onchange`.
import { EXERCISES } from "./catalogue.js";
import * as Store from "./store.js";

const id = location.pathname.split("/").pop();
const api = "/api/traning/" + id;

// The key stays in the address: a bookmark must open the same bank.
const link = new URLSearchParams(location.hash.slice(1));
const role = link.get("p") ? "parent" : link.get("u") ? "athlete" : null;
const key = link.get("p") ?? link.get("u");
// Another link to the same bank, opened in this tab.
addEventListener("hashchange", () => location.reload());

const headers = { authorization: (role === "parent" ? "Parent " : "Athlete ") + key };
const catalogue = new Map(EXERCISES.map((x) => [x.id, x]));

export const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");

export const B = {
  id,
  role,
  parent: role === "parent",
  /** "connecting", "online", "offline", "denied" (the link opens nothing) or "gone". */
  status: role ? "connecting" : "denied",
  bank: null,
  exercises: new Map(),
  programs: new Map(),
  logs: new Map(),
  messages: new Map(),
  versions: {},
  /** Why a pass or a message could not be saved, when trying again does not help. */
  refused: new Map(),
  onchange() {},

  mayEdit: () => B.parent || B.bank?.athleteEdits === true,
  waiting: () => own("logs").length + own("messages").length,
  /** The messages about a pass, or the chat (null), oldest first; those not sent yet last. */
  thread: (log) => [
    ...[...B.messages.values()].filter((m) => m.log === log).sort((a, b) => a.n - b.n),
    ...own("messages")
      .filter((m) => m.log === log && !B.messages.has(m.id))
      .sort((a, b) => a.at - b.at),
  ],
  unread: (log) => {
    const last = Store.readMarks(id, role)?.[log ?? "chat"] ?? 0;
    return B.thread(log).filter((m) => m.by !== role && m.n > last).length;
  },
  markRead(log) {
    const marks = Store.readMarks(id, role) ?? {};
    const last = Math.max(0, ...B.thread(log).map((m) => m.n ?? 0));
    if ((marks[log ?? "chat"] ?? 0) < last)
      Store.setReadMarks(id, role, { ...marks, [log ?? "chat"]: last });
  },
  exercise: (x) => B.exercises.get(x) ?? catalogue.get(x),
  allExercises: () => [...B.exercises.values(), ...EXERCISES],
  /** What an exercise said when the pass was done. */
  said: (item) =>
    B.versions[item.exercise + "@" + item.v] ??
    B.exercise(item.exercise) ?? { name: "Borttagen övning", category: "", text: "" },
  link: (as, k) => location.origin + location.pathname + "#" + (as === "parent" ? "p=" : "u=") + k,
  ownLink: () => B.link(role, key),
};

/** What this link has waiting: another link to the same bank may be open in the same browser. */
const own = (kind) => Object.values(Store.waiting(id, kind)).filter((x) => x.by === role);

const setStatus = (status) => {
  if (B.status === status || B.status === "gone" || B.status === "denied") return;
  B.status = status;
  if (status === "gone") Store.forgetBank(id);
  B.onchange("status");
};

/** A request with the key. Throws { status, message } when it is not done (status 0: no answer). */
export async function request(method, path, body) {
  let res;
  try {
    res = await fetch(api + path, {
      method,
      headers,
      body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(body instanceof Blob ? 60_000 : 20_000),
    });
  } catch {
    throw { status: 0, message: "Ingen anslutning. Försök igen om en stund." };
  }
  if (res.ok) return res.status === 204 ? null : res.json();
  if (res.status === 404) setStatus("gone");
  throw {
    status: res.status,
    message:
      {
        400: "Något är inte rätt ifyllt.",
        403: "Den här länken får inte göra det.",
        410: "Finns inte längre.",
        413: "Texten är för lång.",
        429: "För mycket på en gång. Vänta en minut.",
        507: "Övningsbanken är full.",
      }[res.status] ?? `Det gick inte (fel ${res.status}).`,
  };
}

/** Saves an exercise or a programme; throws when it did not work. */
export async function save(kind, item) {
  B[kind].set(item.id, await request("PUT", `/${kind}/${item.id}`, item));
}
export async function remove(kind, itemId) {
  if (kind === "logs" || kind === "messages") unwait(kind, itemId);
  await request("DELETE", `/${kind}/${itemId}`);
  B[kind].delete(itemId);
}

/** Pictures come with the key in a header, so an <img> can not fetch them itself. */
const pictures = new Map();
export function picture(pictureId) {
  if (!pictures.has(pictureId)) {
    const work = fetch(`${api}/pictures/${pictureId}`, { headers }).then(async (res) => {
      if (!res.ok) throw new Error(String(res.status));
      return URL.createObjectURL(await res.blob());
    });
    work.catch(() => pictures.delete(pictureId));
    pictures.set(pictureId, work);
  }
  return pictures.get(pictureId);
}
export async function addPicture(pictureId, blob) {
  await request("PUT", "/pictures/" + pictureId, blob);
}

// --- passes and messages: kept here until the server has them ---------------------------

const setOne = (kind, itemId, item) => {
  const all = Store.waiting(id, kind);
  if (item) all[itemId] = item;
  else delete all[itemId];
  Store.setWaiting(id, kind, all);
};
function unwait(kind, itemId) {
  setOne(kind, itemId, null);
  B.refused.delete(itemId);
}

/** Shows the change at once and sends it soon. */
export function saveLog(entry) {
  B.logs.set(entry.id, entry);
  B.refused.delete(entry.id);
  setOne("logs", entry.id, { ...entry, by: role });
  B.onchange("saving");
  clearTimeout(timer);
  timer = setTimeout(sendAll, 500);
}
export function sendMessage(text, log) {
  const message = { id: newId(), by: role, at: Date.now(), log, text };
  setOne("messages", message.id, message);
  B.onchange("message");
  void sendAll();
}
export function dropMessage(messageId) {
  unwait("messages", messageId);
  B.onchange("message");
}

let timer;
let sending = false;
async function sendAll() {
  if (sending || !B.bank || B.status === "gone" || B.status === "denied") return;
  sending = true;
  clearTimeout(timer);
  let wait = 0;
  try {
    // Passes first: a comment is about one.
    for (const kind of ["logs", "messages"]) {
      let next;
      while (!wait && (next = own(kind).find((x) => !B.refused.has(x.id)))) {
        const sent = JSON.stringify(next);
        try {
          const item = await request("PUT", `/${kind}/${next.id}`, next);
          // Changed while it was on its way: once more.
          if (JSON.stringify(Store.waiting(id, kind)[next.id]) === sent) {
            unwait(kind, next.id);
            if (kind === "messages" || B.logs.has(next.id)) B[kind].set(next.id, item);
          }
        } catch (e) {
          if (e.status === 410) {
            unwait(kind, next.id);
            B[kind].delete(next.id);
            B.onchange("data");
          } else if (e.status >= 400 && e.status !== 429 && (e.status < 500 || e.status === 507)) {
            B.refused.set(next.id, e.message);
          } else {
            wait = e.status === 429 ? 30_000 : 5000;
          }
        }
        if (kind === "messages") B.onchange("message");
      }
    }
  } finally {
    sending = false;
  }
  if (wait) timer = setTimeout(sendAll, wait);
  B.onchange("saving");
}

// --- what the server says ----------------------------------------------------------

const byId = (items) => new Map(items.map((x) => [x.id, x]));
const rememberBank = () =>
  Store.remember({ id, role, key, name: B.bank.name, expires: B.bank.expires });

function hear(e) {
  if (e.type === "gone") return setStatus("gone");
  if (e.type === "init") {
    B.bank = e.bank;
    B.exercises = byId(e.exercises);
    B.programs = byId(e.programs);
    B.logs = byId(e.logs);
    B.messages = byId(e.messages);
    B.versions = e.versions;
    // What was written here and has not arrived is newer.
    for (const x of own("logs")) B.logs.set(x.id, x);
    // The first visit with this link in this browser: nothing is new.
    if (!Store.readMarks(id, role)) {
      const marks = {};
      for (const m of e.messages) marks[m.log ?? "chat"] = m.n;
      Store.setReadMarks(id, role, marks);
    }
    rememberBank();
    void sendAll();
  } else if (e.type === "bank") {
    B.bank = e.bank;
    rememberBank();
  } else if (e.type === "put") {
    Object.assign(B.versions, e.versions);
    if (e.kind === "logs" && own("logs").some((x) => x.id === e.item.id)) return;
    if (e.kind === "messages") {
      unwait("messages", e.item.id);
      B.messages.set(e.item.id, e.item);
      return B.onchange("message");
    }
    const before = JSON.stringify(B[e.kind].get(e.item.id));
    B[e.kind].set(e.item.id, e.item);
    if (before === JSON.stringify(e.item)) return; // our own change, back again
  } else if (e.type === "gone-item") {
    if (e.kind === "logs") {
      unwait("logs", e.id);
      for (const m of B.messages.values()) if (m.log === e.id) B.messages.delete(m.id);
    }
    if (!B[e.kind].delete(e.id)) return;
    if (e.kind === "messages") return B.onchange("message");
  }
  if (B.status === "online") B.onchange("data");
  else setStatus("online");
}

// The live stream, read with fetch so that the key goes in a header.
let lastHeard = 0;
let abort = new AbortController();
let wake = () => {};
export async function start() {
  if (!role) return;
  let wait = 1000;
  while (B.status !== "gone" && B.status !== "denied") {
    abort = new AbortController();
    try {
      lastHeard = Date.now();
      const res = await fetch(api + "/events", {
        headers,
        cache: "no-store",
        signal: abort.signal,
      });
      if (res.status === 404) return setStatus("gone");
      if (res.status === 403) return setStatus("denied");
      if (!res.ok) throw new Error(String(res.status));
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        wait = 1000;
        lastHeard = Date.now();
        buffer += value;
        let i;
        while ((i = buffer.indexOf("\n\n")) >= 0) {
          const event = buffer.slice(0, i);
          buffer = buffer.slice(i + 2);
          if (event.startsWith("data: ")) hear(JSON.parse(event.slice(6)));
        }
      }
    } catch {
      // Lost: try again below.
    }
    setStatus("offline");
    await new Promise((r) => {
      wake = r;
      setTimeout(r, wait);
    });
    wait = Math.min(wait * 2, 15_000);
  }
}
// A phone that slept or changed network can keep a dead connection for
// minutes. The server is heard at least every 25 seconds, so silence means lost.
const check = (silence) => {
  if (Date.now() - lastHeard > silence) abort.abort();
  wake();
};
setInterval(() => check(60_000), 10_000);
addEventListener("online", () => {
  check(0);
  void sendAll();
});
addEventListener("offline", () => setStatus("offline"));
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") check(30_000);
});
