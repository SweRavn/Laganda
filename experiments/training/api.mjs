// SPDX-License-Identifier: AGPL-3.0-only
// The training app's part of the server (experiments/tournament/server): a
// bank for one person, with exercises, programmes made of them, and a log of
// the passes done, with comments, pictures and a chat. No accounts. Two links: the parent's makes programmes and
// sees everything, the athlete's logs. Without a key there is nothing to see.
// A bank nobody has opened for LIFE_DAYS is deleted.
//
// On the disk a bank is one file, `<id>.json`, and a directory `<id>` with its
// pictures.
import { createHash, scryptSync } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  allow,
  derivedKey,
  derivedKeyOk,
  hash,
  keyOk,
  log,
  openStream,
  parseObject,
  problem,
  readBytes,
  SECURITY_HEADERS,
  send,
  token,
} from "../tournament/server/http.mjs";
import { cleanAddress } from "../tournament/server/mail.mjs";
import { EXERCISES } from "./catalogue.js";
import { cleanJpeg } from "./jpeg.mjs";
import { withRows } from "./sets.js";

export const LIFE_DAYS = 365;
const DAY = 86400_000;
const LIFE_MS = LIFE_DAYS * DAY;

const env = process.env;
export const LIMITS = {
  banks: Number(env.TRAINING_MAX_BANKS ?? 2000),
  /** All banks together: they are also kept in memory. */
  totalBytes: 300e6,
  bankBytes: 3e6,
  exercises: 300,
  programs: 100,
  items: 40,
  logs: 2000,
  messages: 5000,
  pictures: 100,
  pictureBytes: 1e6,
  /** All banks' pictures together, on the disk only. */
  allPictureBytes: Number(env.TRAINING_MAX_PICTURE_BYTES ?? 2e9),
  streams: 30,
  // Per address. A whole family, or a team, may sit behind one.
  createPerHour: Number(env.CREATE_PER_HOUR ?? 30),
  writesPerMinute: Number(env.WRITES_PER_MINUTE ?? 600),
  readsPerMinute: 3000,
  // E-mails: asked for from one address on the net, to one mailbox, and all together.
  mailsAskedPerHour: 10,
  mailsPerBoxAndHour: 3,
  mailsPerHour: 200,
};

const here = fileURLToPath(new URL(".", import.meta.url));
const ID = /^[A-Za-z0-9_-]{16,32}$/;
/** An exercise, a programme or a pass: the browser makes the ID. */
const ITEM = /^[0-9a-f]{32}$/;
/** As Laganda's Markdown writes it: ![what it shows](picture:<id>). */
const PICTURE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const catalogue = new Map(EXERCISES.map((x) => [x.id, x]));

// --- what people write -----------------------------------------------------------

// Characters that draw nothing or turn the text around them, except line
// breaks and what joins letters and emoji.
// eslint-disable-next-line no-control-regex
const INVISIBLE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff]/g;

const bad = (title) => Object.assign(new Error(title), { status: 400 });

/** One line of at most `max` characters; an empty one only when it may be. */
function line(v, max, { empty = false } = {}) {
  if (typeof v !== "string") throw bad("Text missing");
  const s = v.replace(INVISIBLE, " ").replace(/\s+/g, " ").trim();
  if ((!s && !empty) || s.length > max) throw bad("Text empty or too long");
  return s;
}
/** Several lines, as they were written; may be empty. */
function text(v, max) {
  if (typeof v !== "string") throw bad("Text missing");
  const s = v
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, "  ")
    .replace(INVISIBLE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
  if (s.length > max) throw bad("Text too long");
  return s;
}
function date(v) {
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const d = new Date(v + "T00:00:00Z");
    if (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v) return v;
  }
  throw bad("Bad date");
}
function sets(v) {
  if (!Number.isInteger(v) || v < 1 || v > 20) throw bad("Bad number of sets");
  return v;
}
function weight(v) {
  if (v === null) return null;
  if (typeof v !== "number" || !(v >= 0 && v <= 1000)) throw bad("Bad weight");
  return Math.round(v * 100) / 100;
}
/** The sets of an exercise in a pass, each with its own amount and weight. */
function rows(item) {
  const all = list(withRows(item).rows, 20);
  sets(all.length);
  return all.map((r) => ({
    amount: line(r.amount, 40, { empty: true }),
    weight: weight(r.weight ?? null),
    done: r.done === true,
  }));
}
/**
 * What is kept of an e-mail address: enough to know it again when somebody
 * writes it, and a hint for the parent ("r…@example.se").
 */
const markOf = (address) => scryptSync(address, "laganda-traning", 32).toString("base64");
const hintOf = (address) => address[0] + "…" + address.slice(address.indexOf("@"));
function list(v, max) {
  if (!Array.isArray(v) || v.length > max) throw bad("Bad list");
  return v.map((x) => {
    if (x === null || typeof x !== "object") throw bad("Bad list");
    return x;
  });
}

/**
 * The app: `owns(path)` says which addresses are its own and `handle` answers
 * them. `now` and `limits` are for the tests.
 */
export function createTraining({
  dataDir,
  now = Date.now,
  limits = {},
  operator = {},
  backups = false,
  mail = null,
  site = "",
}) {
  const max = { ...LIMITS, ...limits };
  /**
   * id -> { id, keyHash, secret, turn, parentTurn, recovery, name, athleteEdits, created, touched,
   * exercises, programs, logs, messages (Maps), n, pictures, versions, gone,
   * bytes, clients, dirty }. `n` numbers the messages; a message with a `log`
   * is about that pass, the others are the chat. `pictures`: id -> { bytes, at }.
   * `versions`: "<exercise>@<v>" -> what the exercise said when it was logged
   * or before it was changed, so that a pass keeps the text it was done with.
   */
  const banks = new Map();

  // --- storage ----------------------------------------------------------------

  const fileOf = (id) => join(dataDir, id + ".json");
  const pictureDir = (id) => join(dataDir, id);
  const pictureFile = (id, picture) => join(pictureDir(id), picture + ".jpg");
  const byId = (items) => new Map(items.map((x) => [x.id, x]));

  mkdirSync(dataDir, { recursive: true });
  for (const name of readdirSync(dataDir)) {
    const id = name.endsWith(".json") ? name.slice(0, -5) : "";
    if (!ID.test(id)) continue;
    try {
      const v = JSON.parse(readFileSync(fileOf(id), "utf8"));
      banks.set(id, {
        ...v,
        id,
        keyHash: Buffer.from(v.keyHash, "base64"),
        secret: Buffer.from(v.secret, "base64"),
        exercises: byId(v.exercises),
        programs: byId(v.programs),
        logs: byId(v.logs.map((l) => ({ ...l, items: l.items.map(withRows) }))),
        // Banks from before the chat and the pictures have none.
        messages: byId(v.messages ?? []),
        n: v.n ?? 0,
        pictures: new Map(v.pictures ?? []),
        versions: new Map(v.versions),
        bytes: statSync(fileOf(id)).size,
        clients: new Set(),
        dirty: false,
      });
    } catch (e) {
      // The kind of error only: its text can quote the file, which has names in it.
      log("training: skipped unreadable bank", { id, error: e?.code ?? e?.name });
    }
  }
  log("training: loaded", { banks: banks.size });

  function persist(b) {
    if (!b.dirty) return;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- left out of the file
    const { id, bytes, clients, dirty, ...rest } = b;
    const body = JSON.stringify({
      ...rest,
      keyHash: b.keyHash.toString("base64"),
      secret: b.secret.toString("base64"),
      exercises: [...b.exercises.values()],
      programs: [...b.programs.values()],
      logs: [...b.logs.values()],
      messages: [...b.messages.values()],
      pictures: [...b.pictures],
      versions: [...b.versions],
    });
    writeFileSync(fileOf(id) + ".tmp", body);
    renameSync(fileOf(id) + ".tmp", fileOf(id));
    b.bytes = Buffer.byteLength(body);
    b.dirty = false;
  }

  function drop(b, why) {
    banks.delete(b.id);
    for (const c of b.clients) {
      c.res.write(`data: ${JSON.stringify({ type: "gone" })}\n\n`);
      c.res.end();
    }
    rmSync(fileOf(b.id), { force: true });
    rmSync(fileOf(b.id) + ".tmp", { force: true });
    rmSync(pictureDir(b.id), { recursive: true, force: true });
    log("training: " + why, { id: b.id });
  }

  /** A bank that still lives. Its time is checked here too, not only by the timer. */
  function find(id) {
    const b = banks.get(id);
    if (b && b.touched + LIFE_MS <= now()) {
      drop(b, "deleted, not opened for a year");
      return undefined;
    }
    return b;
  }

  function flush() {
    for (const b of banks.values()) {
      try {
        if (find(b.id)) persist(b);
      } catch (e) {
        // A full disk, say: kept in memory and tried again.
        log("training: could not write", { id: b.id, error: e?.code ?? e?.name });
      }
    }
  }
  const flushTimer = setInterval(flush, 1000);

  /**
   * Pictures that no text has: put in and taken out again, or their exercise
   * was deleted. A day old, so that a text still being written keeps its own.
   */
  function sweepPictures() {
    for (const b of banks.values()) {
      const old = [...b.pictures].filter(([, p]) => p.at + DAY <= now());
      if (!old.length) continue;
      const texts = [...b.exercises.values(), ...b.programs.values(), ...b.versions.values()]
        .map((x) => x.text)
        .join("\n");
      for (const [id] of old) {
        if (texts.includes("picture:" + id)) continue;
        b.pictures.delete(id);
        b.dirty = true;
        rmSync(pictureFile(b.id, id), { force: true });
      }
    }
  }
  const sweepTimer = setInterval(sweepPictures, 3600_000);
  sweepPictures();

  const totalBytes = () => [...banks.values()].reduce((sum, b) => sum + b.bytes, 0);
  const pictureBytes = () =>
    [...banks.values()].reduce((sum, b) => {
      for (const p of b.pictures.values()) sum += p.bytes;
      return sum;
    }, 0);
  const full = () => Object.assign(new Error("Full"), { status: 507 });

  // --- who is asking --------------------------------------------------------------

  // The key comes in the Authorization header ("Parent <key>", "Athlete
  // <key>"): Caddy leaves that header out of its access log. A new athlete's
  // link is the next `turn`; the ones before stop working.
  const athleteKey = (b) => derivedKey(b.secret, "athlete:" + b.turn);
  // The parent's too, so that it can be sent by e-mail to somebody who lost it.
  // Banks from before that have a first key of their own, known by its hash.
  const parentLabel = (b) => "parent:" + (b.parentTurn ?? 1);
  const parentKey = (b) => derivedKey(b.secret, parentLabel(b));
  function roleOf(b, req) {
    const [kind, value = ""] = String(req.headers.authorization ?? "").split(" ");
    if (
      kind === "Parent" &&
      (derivedKeyOk(b.secret, parentLabel(b), value) || keyOk(b.keyHash, value))
    )
      return "parent";
    if (kind === "Athlete" && derivedKeyOk(b.secret, "athlete:" + b.turn, value)) return "athlete";
    return null;
  }

  /** The bank itself as `role` may see it: only the parent gets the athlete's key. */
  const bankView = (b, role) => ({
    name: b.name,
    athleteEdits: b.athleteEdits,
    created: b.created,
    expires: b.touched + LIFE_MS,
    ...(role === "parent"
      ? { athleteKey: athleteKey(b), mail: mail !== null, recovery: b.recovery?.hint ?? null }
      : {}),
  });

  /** Opening a bank counts as using it. Written at most once a day. */
  function touch(b) {
    if (now() - b.touched < DAY) return;
    b.touched = now();
    b.dirty = true;
  }

  /** Tells every open page. `event` is the same for all, or a function of the role. */
  function changed(b, event) {
    b.dirty = true;
    b.touched = now();
    for (const c of b.clients) {
      const e = typeof event === "function" ? event(c.role) : event;
      c.res.write(`data: ${JSON.stringify(e)}\n\n`);
      // A phone that has stopped receiving: it gets everything when it is back.
      if (c.res.writableLength > 1e6) c.res.destroy();
    }
  }
  /** Closes the pages that an old link opened. */
  function shut(b, role) {
    for (const c of b.clients) {
      if (c.role !== role) continue;
      // Not a moment later: what is told next must not go to a closed page.
      b.clients.delete(c);
      c.res.end();
    }
  }

  // --- exercises, programmes and passes ----------------------------------------------

  const snapshot = ({ name, category, text }) => ({ name, category, text });
  const exerciseOf = (b, id) => b.exercises.get(id) ?? catalogue.get(id);

  /** Old wordings that no pass needs any longer; the newest stays while the exercise does. */
  function forgetVersions(b, exercise) {
    const used = new Set(
      [...b.logs.values()].flatMap((l) => l.items.map((x) => x.exercise + "@" + x.v)),
    );
    for (const ref of b.versions.keys())
      if (ref.startsWith(exercise + "@") && !used.has(ref)) b.versions.delete(ref);
  }

  const kinds = {
    exercises: {
      max: max.exercises,
      check(b, body, before) {
        const next = {
          name: line(body.name, 80),
          category: line(body.category, 40),
          text: text(body.text, 5000),
        };
        const same = before && JSON.stringify(snapshot(before)) === JSON.stringify(next);
        // A pass begun without coverage may still come with the wording before this one.
        if (before && !same) b.versions.set(before.id + "@" + before.v, snapshot(before));
        return { v: before ? before.v + (same ? 0 : 1) : 1, ...next };
      },
      removed(b, id) {
        forgetVersions(b, id);
        for (const p of b.programs.values()) {
          const items = p.items.filter((x) => x.exercise !== id);
          if (items.length === p.items.length) continue;
          p.items = items;
          changed(b, { type: "put", kind: "programs", item: p });
        }
      },
    },
    programs: {
      max: max.programs,
      check: (b, body) => ({
        name: line(body.name, 80),
        text: text(body.text, 2000),
        items: list(body.items, max.items).map((x) => {
          if (typeof x.exercise !== "string" || !exerciseOf(b, x.exercise))
            throw bad("No such exercise");
          return {
            exercise: x.exercise,
            sets: sets(x.sets),
            amount: line(x.amount, 40, { empty: true }),
            note: line(x.note ?? "", 200, { empty: true }),
          };
        }),
      }),
    },
    logs: {
      max: max.logs,
      check(b, body, before) {
        const day = date(body.date);
        // Tomorrow is today somewhere else.
        if (day > new Date(now() + DAY).toISOString().slice(0, 10)) throw bad("A day to come");
        const used = new Map();
        const items = list(body.items, max.items).map((x) => {
          const ref = String(x.exercise) + "@" + String(x.v);
          if (!b.versions.has(ref)) {
            const current = exerciseOf(b, x.exercise);
            if (!current || current.v !== x.v) throw bad("No such exercise");
            used.set(ref, snapshot(current));
          }
          return {
            exercise: x.exercise,
            v: x.v,
            note: line(x.note ?? "", 200, { empty: true }),
            rows: rows(x),
            comment: text(x.comment ?? "", 1000),
          };
        });
        const next = {
          date: day,
          name: line(body.name, 80),
          finished: body.finished === true,
          created: before?.created ?? now(),
          items,
        };
        for (const [ref, said] of used) b.versions.set(ref, said);
        return next;
      },
      removed(b, id, item) {
        for (const x of new Set(item.items.map((y) => y.exercise)))
          if (!b.exercises.has(x)) forgetVersions(b, x);
        // The pages take the comments away with the pass.
        for (const m of b.messages.values()) if (m.log === id) b.messages.delete(m.id);
      },
    },
    messages: {
      max: max.messages,
      check(b, body, before, role) {
        // Sent once more after a lost answer. What is written is not changed later.
        if (before) return before;
        const words = text(body.text, 1000).trim();
        if (!words) throw bad("Text missing");
        const about = body.log ?? null;
        if (about !== null && !b.logs.has(about)) throw bad("No such pass");
        return { n: ++b.n, at: now(), by: role, log: about, text: words };
      },
    },
  };
  /** The wordings a pass needs, for the pages that do not have them. */
  const saidIn = (b, item) =>
    Object.fromEntries(
      item.items.map((x) => [x.exercise + "@" + x.v, b.versions.get(x.exercise + "@" + x.v)]),
    );

  function mayWrite(b, role, kind) {
    if (kind === "messages") return role !== null;
    if (kind === "logs") return role === "athlete";
    return role === "parent" || b.athleteEdits;
  }

  async function put(req, res, b, kind, id) {
    const body = parseObject(await readBytes(req, 256 * 1024));
    // Things may have happened while the body was on its way.
    if (find(b.id) !== b) return problem(res, 404, "Not found");
    const role = roleOf(b, req);
    if (!mayWrite(b, role, kind)) return problem(res, 403, "Not allowed for this link");
    // Deleted while the sender was still trying: it stays deleted.
    if (b.gone.includes(id)) return problem(res, 410, "Deleted");
    const items = b[kind];
    const before = items.get(id);
    if (!before && items.size >= kinds[kind].max) throw full();
    if (b.bytes >= max.bankBytes || totalBytes() >= max.totalBytes) throw full();
    const item = { id, ...kinds[kind].check(b, body, before, role) };
    items.set(id, item);
    changed(b, {
      type: "put",
      kind,
      item,
      ...(kind === "logs" ? { versions: saidIn(b, item) } : {}),
    });
    return send(res, before ? 200 : 201, item);
  }

  function remove(res, b, role, kind, id) {
    const item = b[kind].get(id);
    if (kind === "messages" && item && item.by !== role)
      return problem(res, 403, "Only your own messages");
    if (item) {
      b[kind].delete(id);
      b.gone = [...b.gone, id].slice(-1000);
      kinds[kind].removed?.(b, id, item);
      changed(b, { type: "gone-item", kind, id });
    }
    return send(res, 204, "");
  }

  // --- pictures ------------------------------------------------------------------------

  async function addPicture(req, res, b, id) {
    if (b.pictures.has(id)) return send(res, 200, { id });
    const picture = cleanJpeg(await readBytes(req, max.pictureBytes));
    // Things may have happened while the body was on its way.
    if (find(b.id) !== b) return problem(res, 404, "Not found");
    if (roleOf(b, req) !== "parent") return problem(res, 403, "Only with the parent's link");
    if (!picture) return problem(res, 400, "Not a JPEG");
    if (b.pictures.size >= max.pictures || pictureBytes() + picture.length > max.allPictureBytes)
      throw full();
    mkdirSync(pictureDir(b.id), { recursive: true });
    writeFileSync(pictureFile(b.id, id), picture);
    b.pictures.set(id, { bytes: picture.length, at: now() });
    b.dirty = true;
    return send(res, 201, { id });
  }
  function showPicture(res, b, id) {
    if (!b.pictures.has(id)) return problem(res, 410, "No such picture");
    let picture;
    try {
      picture = readFileSync(pictureFile(b.id, id));
    } catch {
      return problem(res, 410, "No such picture");
    }
    // An ID always means the same picture.
    return send(res, 200, picture, "image/jpeg", {
      "cache-control": "private, max-age=2592000, immutable",
    });
  }

  function events(req, res, b, role) {
    if (b.clients.size >= max.streams) return problem(res, 503, "Too many open pages");
    touch(b);
    const client = { res, role };
    openStream(req, res, () => b.clients.delete(client));
    b.clients.add(client);
    const init = {
      type: "init",
      role,
      bank: bankView(b, role),
      exercises: [...b.exercises.values()],
      programs: [...b.programs.values()],
      logs: [...b.logs.values()],
      messages: [...b.messages.values()],
      versions: Object.fromEntries(b.versions),
    };
    res.write(`data: ${JSON.stringify(init)}\n\n`);
  }

  // --- links by e-mail ---------------------------------------------------------------

  // The name is somebody's own words, and goes to an address they chose: it
  // must not become a link in the e-mail.
  const inMail = (name) => name.replace(/[./:@\\]+/g, " ").trim() || "Utan namn";
  const linksTo = (address, theirs, why) =>
    mail.send({
      to: address,
      subject: "Dina länkar till Egen träning",
      text: [
        why,
        ...theirs.map((b) =>
          [
            inMail(b.name),
            "",
            "Förälderns länk. Den visar och ändrar allt. Ge den bara till en vuxen i familjen:",
            `${site}/traning/${b.id}#p=${parentKey(b)}`,
            "",
            "Länken för den som tränar. Med den loggar man sina pass:",
            `${site}/traning/${b.id}#u=${athleteKey(b)}`,
          ].join("\n"),
        ),
        "Den som har en länk kommer in utan lösenord. Skicka därför inte det här mejlet vidare.",
        "Har du inte bett om det här? Då kan du ta bort mejlet.",
      ].join("\n\n"),
    });
  const mayMail = (mark) =>
    allow("training-mail", mark, max.mailsPerBoxAndHour, 3600_000) &&
    allow("training-mail", "all", max.mailsPerHour, 3600_000);
  async function addressIn(req, ip) {
    if (!mail) throw Object.assign(new Error("No e-mail here"), { status: 404 });
    if (!allow("training-mail-asked", ip, max.mailsAskedPerHour, 3600_000))
      throw Object.assign(new Error("Too many e-mails"), { status: 429 });
    const address = cleanAddress(parseObject(await readBytes(req, 4096)).email);
    if (!address) throw bad("Not an e-mail address");
    return address;
  }

  /** Kept once an e-mail with the links has left, so that a mistyped address shows. */
  async function setRecovery(req, res, b, ip) {
    const address = await addressIn(req, ip);
    const mark = markOf(address);
    if (!mayMail(mark)) return problem(res, 429, "Too many e-mails");
    try {
      const why = `Den här adressen är nu återställningsadress för ${inMail(b.name)} i Laganda Egen träning. Tappar du bort länkarna kan du be om dem igen längst ner på ${site}/traning`;
      await linksTo(address, [b], why);
    } catch (e) {
      log("training: could not send e-mail", { id: b.id, error: e?.message });
      return problem(res, 502, "The e-mail could not be sent");
    }
    if (find(b.id) !== b) return problem(res, 404, "Not found");
    b.recovery = { mark, hint: hintOf(address) };
    changed(b, (to) => ({ type: "bank", bank: bankView(b, to) }));
    return send(res, 204, "");
  }

  /** The answer is the same whether the address is known here or not. */
  async function recover(req, res, ip) {
    const mark = await addressIn(req, ip).then((address) => ({ address, is: markOf(address) }));
    const theirs = [...banks.values()].filter((b) => b.recovery?.mark === mark.is && find(b.id));
    send(res, 202, {});
    if (!theirs.length || !mayMail(mark.is)) return;
    const why = "Här är länkarna som du bad om, från Laganda Egen träning.";
    await linksTo(mark.address, theirs, why).catch((e) =>
      log("training: could not send e-mail", { error: e?.message }),
    );
  }

  // --- requests ---------------------------------------------------------------------

  async function create(req, res, ip) {
    if (!allow("training-create", ip, max.createPerHour, 3600_000))
      return problem(res, 429, "Too many new banks");
    const name = line(parseObject(await readBytes(req, 4096)).name, 60);
    if (banks.size >= max.banks || totalBytes() >= max.totalBytes) throw full();
    const id = token(15);
    const secret = Buffer.from(token(32), "base64url");
    const key = parentKey({ secret });
    const b = {
      id,
      keyHash: hash(key),
      secret,
      turn: 1,
      parentTurn: 1,
      recovery: null,
      name,
      athleteEdits: false,
      created: now(),
      touched: now(),
      exercises: new Map(),
      programs: new Map(),
      logs: new Map(),
      messages: new Map(),
      n: 0,
      pictures: new Map(),
      versions: new Map(),
      gone: [],
      bytes: 0,
      clients: new Set(),
      dirty: true,
    };
    persist(b);
    banks.set(id, b);
    log("training: created", { id });
    return send(res, 201, { id, key });
  }

  async function api(req, res, url, ip) {
    const path = url.pathname;
    const write = req.method !== "GET";
    if (!allow("training-read", ip, max.readsPerMinute, 60_000))
      return problem(res, 429, "Too many requests");
    if (write && !allow("training-write", ip, max.writesPerMinute, 60_000))
      return problem(res, 429, "Too many writes");
    if (path === "/api/traning")
      return req.method === "POST" ? create(req, res, ip) : problem(res, 405, "Method not allowed");

    if (path === "/api/traning/recover")
      return req.method === "POST"
        ? recover(req, res, ip)
        : problem(res, 405, "Method not allowed");

    const [id, part, itemId, ...rest] = path.slice("/api/traning/".length).split("/");
    const b = ID.test(id) ? find(id) : undefined;
    if (!b || rest.length) return problem(res, 404, "Not found");
    const role = roleOf(b, req);
    if (!role) return problem(res, 403, "This link does not open the bank");

    if (req.method === "GET" && part === "events" && itemId === undefined)
      return events(req, res, b, role);

    if (part === "pictures" && itemId !== undefined) {
      if (!PICTURE.test(itemId)) return problem(res, 400, "Bad ID");
      if (req.method === "GET") return showPicture(res, b, itemId);
      if (req.method !== "PUT") return problem(res, 405, "Method not allowed");
      // Children's own pictures are not for this app: only the parent adds any.
      if (role !== "parent") return problem(res, 403, "Only with the parent's link");
      return addPicture(req, res, b, itemId);
    }

    if (Object.hasOwn(kinds, part ?? "") && itemId !== undefined) {
      if (!ITEM.test(itemId)) return problem(res, 400, "Bad ID");
      if (!mayWrite(b, role, part)) return problem(res, 403, "Not allowed for this link");
      if (req.method === "PUT") return put(req, res, b, part, itemId);
      if (req.method === "DELETE") return remove(res, b, role, part, itemId);
      return problem(res, 405, "Method not allowed");
    }

    if (role !== "parent") return problem(res, 403, "Only with the parent's link");
    if (itemId !== undefined) return problem(res, 404, "Not found");
    if (part === undefined && req.method === "PATCH") {
      const body = parseObject(await readBytes(req, 4096));
      const name = line(body.name, 60);
      if (typeof body.athleteEdits !== "boolean") throw bad("Bad settings");
      b.name = name;
      b.athleteEdits = body.athleteEdits;
      changed(b, (to) => ({ type: "bank", bank: bankView(b, to) }));
      return send(res, 204, "");
    }
    if (part === undefined && req.method === "DELETE") {
      drop(b, "deleted by the parent");
      return send(res, 204, "");
    }
    if (part === "new-athlete-link" && req.method === "POST") {
      b.turn++;
      shut(b, "athlete");
      changed(b, (to) => ({ type: "bank", bank: bankView(b, to) }));
      log("training: new athlete link", { id });
      return send(res, 200, { key: athleteKey(b) });
    }
    if (part === "new-parent-link" && req.method === "POST") {
      b.parentTurn = (b.parentTurn ?? 1) + 1;
      const key = parentKey(b);
      b.keyHash = hash(key);
      b.dirty = true;
      shut(b, "parent");
      log("training: new parent link", { id });
      return send(res, 200, { key });
    }
    if (part === "recovery" && req.method === "PUT") return setRecovery(req, res, b, ip);
    if (part === "recovery" && req.method === "DELETE") {
      b.recovery = null;
      changed(b, (to) => ({ type: "bank", bank: bankView(b, to) }));
      return send(res, 204, "");
    }
    return problem(res, 405, "Method not allowed");
  }

  // --- pages -------------------------------------------------------------------------

  const html = "text/html; charset=utf-8";
  const page = (file) => readFileSync(join(here, file));
  const assets = Object.fromEntries(
    [
      "catalogue.js",
      "markdown.js",
      "import.js",
      "sets.js",
      "view.js",
      "store.js",
      "online.js",
      "start.js",
      "bank.js",
      "style.css",
    ].map((file) => [
      "/traning/" + file,
      {
        body: page(file),
        type: file.endsWith(".js") ? "text/javascript; charset=utf-8" : "text/css; charset=utf-8",
      },
    ]),
  );
  // Who answers for the data is the server's own setting: anybody may run one.
  const escape = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const who = [operator.name, operator.contact].filter(Boolean).map(escape).join(", ");
  const startHtml = page("start.html")
    .toString()
    .replace(
      "<!-- operator -->",
      () => who && `<li>Ansvarig för uppgifterna är <strong>${who}</strong>.</li>`,
    )
    // Marked in the page: what is only there when the server can send e-mail.
    .replace(/<!-- mail -->([\s\S]*?)<!-- \/mail -->/g, (_, part) => (mail ? part : ""))
    .replace("<!-- backups -->", backups ? "Säkerhetskopior raderas efter högst 30 dagar." : "");
  const bankHtml = page("bank.html");
  const template = page("mall.md");
  // The page fetches its pictures with the key and shows them from memory.
  const bankHeaders = {
    "content-security-policy": SECURITY_HEADERS["content-security-policy"].replace(
      "img-src 'self'",
      "img-src 'self' blob:",
    ),
  };

  // What the page needs to open without coverage (sw.js), and a name for exactly this version.
  const shared = {
    "/qrcode.js": "vendor/qrcode.js",
    "/qr.js": "qr.js",
    "/look/laganda.css": "look/laganda.css",
    "/look/icon.svg": "look/icon.svg",
    "/look/figtree.woff2": "look/figtree.woff2",
  };
  const files = ["/traning", "/traning/bank.html", ...Object.keys(assets), ...Object.keys(shared)];
  const version = createHash("sha256");
  for (const body of [startHtml, bankHtml, ...Object.values(assets).map((x) => x.body)])
    version.update(body);
  for (const file of Object.values(shared)) version.update(page("../tournament/" + file));
  const worker = page("sw.js")
    .toString()
    .replace("%VERSION%", version.digest("hex").slice(0, 16))
    .replace('["%FILES%"]', JSON.stringify(files));

  /**
   * What an Android phone needs to put a link on the home screen. The key is not
   * in it: the browser may hand it to others to make the icon. The page has the
   * key already. (An iPhone keeps the whole address instead; see bank.js.)
   */
  const manifest = (id, as) => ({
    id: `/traning/${id}?as=${as}`,
    start_url: `/traning/${id}?as=${as}`,
    scope: "/traning",
    name: as === "p" ? "Egen träning – förälder" : "Egen träning",
    short_name: as === "p" ? "Förälder" : "Egen träning",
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

  return {
    owns: (path) =>
      path === "/traning" ||
      path.startsWith("/traning/") ||
      path === "/api/traning" ||
      path.startsWith("/api/traning/"),
    async handle(req, res, url, ip) {
      const path = url.pathname;
      if (path.startsWith("/api/")) return api(req, res, url, ip);
      if (req.method !== "GET") return problem(res, 405, "Method not allowed");
      if (path === "/traning") return send(res, 200, startHtml, html);
      if (Object.hasOwn(assets, path)) return send(res, 200, assets[path].body, assets[path].type);
      if (path === "/traning/bank.html") return send(res, 200, bankHtml, html, bankHeaders);
      if (path === "/traning/mall.md")
        return send(res, 200, template, "text/markdown; charset=utf-8", {
          "content-disposition": 'attachment; filename="mall-ovningar.md"',
        });
      if (path === "/traning/sw.js")
        return send(res, 200, worker, "text/javascript; charset=utf-8", {
          "service-worker-allowed": "/traning",
        });
      const [, app] = /^\/traning\/([\w-]{16,32})\.webmanifest$/.exec(path) ?? [];
      if (app) {
        const as = url.searchParams.get("as") === "p" ? "p" : "u";
        return send(res, 200, manifest(app, as), "application/manifest+json; charset=utf-8");
      }
      // The same page when there is no such bank: it says so itself.
      const id = path.slice("/traning/".length);
      if (ID.test(id)) return send(res, find(id) ? 200 : 404, bankHtml, html, bankHeaders);
      return problem(res, 404, "Not found");
    },
    /** What the timers do, at once (for the tests). */
    flush() {
      sweepPictures();
      flush();
    },
    close() {
      clearInterval(flushTimer);
      clearInterval(sweepTimer);
      flush();
      for (const b of banks.values()) for (const c of b.clients) c.res.end();
    },
  };
}
