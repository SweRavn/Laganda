// SPDX-License-Identifier: AGPL-3.0-only
// The feedback app's API: who sees what, that nothing is stored twice, the
// limits, deletion and the ten days, also over a restart, and that it lives
// beside the tournaments in the same server.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createFeedback, LIFE_DAYS } from "./api.mjs";

const cleanups = [];
after(async () => {
  for (const f of cleanups.reverse()) await f();
});
function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), "feedback-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** The app alone, in this process, with a clock of the test's own. */
async function run({ dataDir = tempDir(), clock = { now: Date.now() }, limits } = {}) {
  const app = createFeedback({ dataDir, now: () => clock.now, limits });
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    app.handle(req, res, url, "test").catch((e) => {
      if (!res.headersSent) res.writeHead(e.status ?? 500).end();
      if (!e.status) console.error(e);
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const stop = () => {
    app.close();
    server.closeAllConnections();
    return new Promise((r) => server.close(r));
  };
  let stopped = false;
  const once = () => (stopped ? undefined : ((stopped = true), stop()));
  cleanups.push(once);
  return {
    app,
    dataDir,
    clock,
    stop: once,
    base: `http://127.0.0.1:${server.address().port}`,
  };
}

const json = (body) => JSON.stringify(body);
const newId = () => crypto.randomUUID().replaceAll("-", "");

/** Requests as somebody: `as(headers)(method, path, body)` -> { status, body }. */
const caller = (base, id) => (auth) => async (method, path, body) => {
  const res = await fetch(`${base}/api/feedback/${id}${path}`, {
    method,
    headers: auth ? { authorization: auth } : {},
    body: body === undefined || body instanceof Uint8Array ? body : json(body),
  });
  const type = res.headers.get("content-type") ?? "";
  return {
    status: res.status,
    body:
      type.includes("json") && res.status !== 204
        ? await res.json()
        : Buffer.from(await res.arrayBuffer()),
  };
};

/** A live stream as a queue of events. */
async function listen(base, id, auth, rev = "") {
  const ctrl = new AbortController();
  cleanups.push(() => ctrl.abort());
  const res = await fetch(`${base}/api/feedback/${id}/events?rev=${rev}`, {
    headers: auth ? { authorization: auth } : {},
    signal: ctrl.signal,
  });
  if (!res.ok) return { status: res.status };
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  return {
    status: 200,
    stop: () => ctrl.abort(),
    async next() {
      for (;;) {
        const i = buffer.indexOf("\n\n");
        if (i >= 0) {
          const event = buffer.slice(0, i);
          buffer = buffer.slice(i + 2);
          if (event.startsWith("data: ")) return JSON.parse(event.slice(6));
          continue;
        }
        const { value, done } = await reader.read();
        if (done) return null;
        buffer += value;
      }
    },
  };
}

async function session(base, players = ["Moa", "Ali"]) {
  const res = await fetch(base + "/api/feedback", {
    method: "POST",
    body: json({ name: "Sommarläger", date: "2026-07-01", players }),
  });
  assert.equal(res.status, 201);
  const { id, key } = await res.json();
  const as = caller(base, id);
  const leaderAuth = "Leader " + key;
  const stream = await listen(base, id, leaderAuth);
  const init = await stream.next();
  stream.stop();
  return {
    id,
    key,
    init,
    leaderAuth,
    leader: as(leaderAuth),
    nobody: as(null),
    as,
    players: init.players.map((p) => ({
      ...p,
      auth: "Player " + p.key,
      call: as("Player " + p.key),
    })),
  };
}

// What a page from before 2026-12-28 sends for a picture.
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const withPicture = (head) => Buffer.concat([Buffer.from(json(head) + "\n"), jpeg]);

test("no pictures: refused, and those from before are deleted at the first start", async () => {
  const dataDir = tempDir();
  let r = await run({ dataDir });
  const s = await session(r.base);
  const [moa] = s.players;
  const path = `/players/${moa.id}/messages/`;
  const old = await s.leader("PUT", path + newId(), withPicture({ text: "Hej", name: "Eva" }));
  assert.equal(old.status, 400);
  const [kept, only] = [newId(), newId()];
  for (const id of [kept, only])
    assert.equal((await s.leader("PUT", path + id, { text: "Se här", name: "Eva" })).status, 201);
  await r.stop();

  // As an older version left it: a picture with a text, and one alone.
  const dir = join(dataDir, readdirSync(dataDir)[0]);
  const file = join(dir, "session.json");
  const v = JSON.parse(readFileSync(file, "utf8"));
  const messages = v.players.find((p) => p.id === moa.id).messages;
  for (const m of messages) m.picture = { w: 2, h: 1, bytes: 4 };
  messages.find((m) => m.id === only).text = "";
  writeFileSync(file, json(v));
  for (const id of [kept, only]) writeFileSync(join(dir, `${moa.id}.${id}.jpg`), jpeg);

  r = await run({ dataDir });
  assert.deepEqual(readdirSync(dir), ["session.json"]);
  const seen = (await (await listen(r.base, s.id, moa.auth)).next()).players[0].messages;
  assert.deepEqual(
    seen.map((m) => [m.id, m.text, m.picture]),
    [[kept, "Se här", undefined]],
  );
  const get = caller(r.base, s.id)(moa.auth);
  assert.notEqual((await get("GET", `/players/${moa.id}/pictures/${kept}`)).status, 200);
  await r.stop();
  assert.doesNotMatch(readFileSync(file, "utf8"), /picture/);
});

test("who sees and does what", async () => {
  const { base } = await run();
  const s = await session(base);
  const [moa, ali] = s.players;
  assert.equal(s.init.role, "leader");
  assert.equal(s.init.session.name, "Sommarläger");
  assert.equal(s.init.session.expires - s.init.session.created, LIFE_DAYS * 86400_000);

  // Without a key, or with a wrong one: nothing, not even the names.
  const page = await fetch(`${base}/feedback/${s.id}`);
  assert.equal(page.status, 200);
  assert.doesNotMatch(await page.text(), /Moa|Sommarläger/);
  assert.match(page.headers.get("content-security-policy"), /img-src 'self' data:;/);
  assert.equal((await fetch(base + "/feedback/" + "x".repeat(20))).status, 404);
  for (const auth of [
    null,
    "Leader " + "a".repeat(32),
    "Leader",
    "Player",
    "Player " + moa.id,
    `Player ${moa.id}.${ali.key.split(".")[1]}`,
    "Leader " + moa.key,
    "Player " + s.key,
    "Player __proto__.x",
  ]) {
    assert.equal((await listen(base, s.id, auth)).status, 403, String(auth));
    const res = await s.as(auth)("GET", "/players/" + moa.id);
    assert.equal(res.status, 403);
    assert.doesNotMatch(json(res.body), /Moa|Sommarläger/);
  }

  // A player: only themselves, and no key to anyone else.
  const moaLive = await listen(base, s.id, moa.auth);
  const aliLive = await listen(base, s.id, ali.auth);
  const leaderLive = await listen(base, s.id, s.leaderAuth);
  const seen = await moaLive.next();
  assert.equal(seen.role, "player");
  assert.deepEqual(seen.players, [{ id: moa.id, name: "Moa", messages: [] }]);
  assert.deepEqual((await aliLive.next()).players, [{ id: ali.id, name: "Ali", messages: [] }]);
  await leaderLive.next();

  // Leaders write with their name.
  const m1 = newId();
  const chat = (p, m) => `/players/${p.id}/messages/${m}`;
  assert.equal((await s.leader("PUT", chat(moa, m1), { text: "Hej" })).status, 400, "no name");
  const sent = await s.leader("PUT", chat(moa, m1), { text: "Se på armen", name: "Eva" });
  assert.equal(sent.status, 201);
  const heard = await moaLive.next();
  assert.equal(heard.message.text, "Se på armen");
  assert.equal(heard.message.name, "Eva");
  assert.equal((await leaderLive.next()).message.id, m1);

  // A player writes text in their own chat only; a name they send is not used.
  const m2 = newId();
  const own = await moa.call("PUT", chat(moa, m2), { text: " Tack!\n\n\n\nBra ", name: "Eva" });
  assert.equal(own.status, 201);
  assert.equal(own.body.by, "player");
  assert.equal(own.body.name, undefined);
  assert.equal(own.body.text, "Tack!\n\nBra");
  assert.equal((await moa.call("PUT", chat(ali, newId()), { text: "Hej" })).status, 403);
  // Ali has heard nothing of all this: the next event is his own.
  assert.equal((await ali.call("PUT", chat(ali, newId()), { text: "Hallå" })).status, 201);
  assert.equal((await aliLive.next()).message.text, "Hallå");

  // Everything else is for leaders.
  for (const [method, path, body] of [
    ["PATCH", "", { name: "X", date: "2026-07-01" }],
    ["DELETE", ""],
    ["POST", "/players", { players: ["X"] }],
    ["PATCH", "/players/" + moa.id, { name: "X" }],
    ["DELETE", "/players/" + moa.id],
    ["DELETE", chat(moa, m1)],
    ["DELETE", chat(ali, m1)],
    ["PATCH", "/players/" + ali.id, { name: "X" }],
  ]) {
    assert.equal((await moa.call(method, path, body)).status, 403, method + " " + path);
    assert.equal((await s.nobody(method, path, body)).status, 403, method + " " + path);
  }
  // A player takes back what they wrote themselves.
  assert.equal((await moa.call("DELETE", chat(moa, m2))).status, 204);

  // Another session's leader is nobody here.
  const other = await session(base, ["Kim"]);
  assert.equal((await listen(base, s.id, other.leaderAuth)).status, 403);
  assert.equal(
    (await s.leader("PATCH", "/players/" + other.players[0].id, { name: "X" })).status,
    410,
  );
});

test("sent twice is stored once, and deleted stays deleted", async () => {
  const { base, dataDir, app } = await run();
  const s = await session(base);
  const [moa] = s.players;
  const id = newId();
  const path = `/players/${moa.id}/messages/${id}`;
  const first = await moa.call("PUT", path, { text: "Hej" });
  const again = await moa.call("PUT", path, { text: "Hej" });
  assert.equal(first.status, 201);
  assert.equal(again.status, 200);
  assert.deepEqual(again.body, first.body);

  const live = await listen(base, s.id, moa.auth);
  assert.equal((await live.next()).players[0].messages.length, 1);
  assert.equal((await s.leader("DELETE", path)).status, 204);
  assert.equal((await live.next()).type, "message-gone");
  // The sender never got an answer and tries again.
  assert.equal((await moa.call("PUT", path, { text: "Hej" })).status, 410);
  app.flush();
  const stored = readFileSync(join(dataDir, readdirSync(dataDir)[0], "session.json"), "utf8");
  assert.doesNotMatch(stored, /Hej/);
});

test("a connection that missed nothing gets no copy of everything", async () => {
  const { base } = await run();
  const s = await session(base);
  const [moa, ali] = s.players;
  const live = await listen(base, s.id, moa.auth);
  const { rev } = await live.next();
  await ali.call("PUT", `/players/${ali.id}/messages/${newId()}`, { text: "Hallå" });
  assert.equal((await (await listen(base, s.id, moa.auth, rev)).next()).type, "same");
  await s.leader("PATCH", "", { name: "Höstläger", date: "2026-10-01" });
  const next = await (await listen(base, s.id, moa.auth, rev)).next();
  assert.equal(next.type, "init");
  assert.equal(next.session.name, "Höstläger");
  assert.equal((await live.next()).session.name, "Höstläger");
});

test("players are added, renamed and removed", async () => {
  const { base } = await run();
  const s = await session(base);
  const [moa] = s.players;
  const live = await listen(base, s.id, moa.auth);
  await live.next();
  await s.leader("PUT", `/players/${moa.id}/messages/${newId()}`, { text: "x", name: "Eva" });
  await live.next();
  const added = await s.leader("POST", "/players", { players: ["Kim", " Bo  Ek "] });
  assert.equal(added.status, 201);
  assert.equal(added.body.players.length, 2);
  await s.leader("PATCH", "/players/" + moa.id, { name: "Moa S" });
  const renamed = await live.next();
  assert.deepEqual(renamed.player, { id: moa.id, name: "Moa S" }, "no key to the player");
  assert.equal((await s.leader("DELETE", "/players/" + moa.id)).status, 204);
  assert.equal((await live.next()).type, "player-gone");
  assert.equal(await live.next(), null);
  assert.equal((await listen(base, s.id, moa.auth)).status, 403);
  const now = await (await listen(base, s.id, s.leaderAuth)).next();
  assert.deepEqual(
    now.players.map((p) => p.name),
    ["Ali", "Kim", "Bo Ek"],
  );
});

test("limits", async () => {
  const { base } = await run({
    limits: { players: 3, messages: 3, sessions: 2 },
  });
  const create = (body) => fetch(base + "/api/feedback", { method: "POST", body: json(body) });
  const good = { name: "A", date: "2026-07-01", players: ["Moa"] };
  for (const bad of [
    { ...good, name: " " },
    { ...good, name: "x".repeat(61) },
    { ...good, date: "2026-02-30" },
    { ...good, date: "i dag" },
    { ...good, players: "Moa" },
    { ...good, players: [""] },
    { ...good, players: [{}] },
    { ...good, players: ["a", "b", "c", "d"] },
  ])
    assert.equal((await create(bad)).status, 400, json(bad));
  const s = await session(base);
  const [moa] = s.players;
  assert.equal((await s.leader("POST", "/players", { players: ["a", "b"] })).status, 400);

  const put = (body, id = newId()) => s.leader("PUT", `/players/${moa.id}/messages/${id}`, body);
  assert.equal((await put({ text: "", name: "Eva" })).status, 400);
  assert.equal((await put({ text: "x".repeat(1001), name: "Eva" })).status, 400);
  assert.equal((await put({ text: "x", name: "Eva" }, "..%2f..%2fetc")).status, 400);
  assert.equal((await put({ text: "x", name: "Eva" }, "short")).status, 400);
  for (let i = 0; i < 3; i++) assert.equal((await put({ text: "x", name: "Eva" })).status, 201);
  assert.equal((await put({ text: "x", name: "Eva" })).status, 507);

  assert.equal((await create(good)).status, 201);
  assert.equal((await create(good)).status, 507);
});

test("a limit for all sessions' texts, and for requests from one address", async () => {
  const { base } = await run({ limits: { textBytes: 10, writesPerMinute: 1e6 } });
  const body = json({ name: "A", date: "2026-07-01", players: ["Moa"] });
  const make = () => fetch(base + "/api/feedback", { method: "POST", body });
  assert.equal((await make()).status, 201);
  assert.equal((await make()).status, 507);
  const strict = await run({ limits: { writesPerMinute: 1 } });
  const res = await fetch(strict.base + "/api/feedback", { method: "POST", body: "{}" });
  assert.equal(res.status, 429);
});

test("ten days, then nothing: also at once, over a restart and with a broken file", async () => {
  const dataDir = tempDir();
  const clock = { now: Date.UTC(2026, 6, 1) };
  let r = await run({ dataDir, clock });
  const s = await session(r.base);
  const [moa] = s.players;
  await s.leader("PUT", `/players/${moa.id}/messages/${newId()}`, { text: "Hej", name: "Eva" });
  await r.stop();

  // A restart keeps everything; a file that does not belong there is cleaned away.
  const dir = join(dataDir, readdirSync(dataDir)[0]);
  writeFileSync(join(dir, `${moa.id}.${newId()}.jpg`), "left behind");
  clock.now += LIFE_DAYS * 86400_000 - 1000;
  r = await run({ dataDir, clock });
  assert.equal(readdirSync(dir).length, 1);
  let as = caller(r.base, s.id);
  const live = await listen(r.base, s.id, moa.auth);
  assert.equal((await live.next()).players[0].messages[0].text, "Hej");
  // Use does not make it live longer.
  assert.equal(
    (await as(moa.auth)("PUT", `/players/${moa.id}/messages/${newId()}`, { text: "Hallå" })).status,
    201,
  );
  await live.next();

  // Not served from the very second, and the open page is told.
  clock.now += 1000;
  assert.equal((await listen(r.base, s.id, moa.auth)).status, 404);
  assert.equal((await live.next()).type, "gone");
  assert.equal(existsSync(dir), false);

  // Expired while the server was off, and one whose file can not be read.
  const second = await session(r.base);
  const third = await session(r.base);
  await r.stop();
  const broken = readdirSync(dataDir).find((d) => d.endsWith(third.id));
  writeFileSync(join(dataDir, broken, "session.json"), "{");
  clock.now += 5 * 86400_000;
  r = await run({ dataDir, clock });
  assert.equal((await listen(r.base, second.id, second.leaderAuth)).status, 200);
  assert.equal((await listen(r.base, third.id, third.leaderAuth)).status, 404);
  assert.equal(readdirSync(dataDir).length, 2);
  await r.stop();
  clock.now += 5 * 86400_000;
  r = await run({ dataDir, clock });
  assert.deepEqual(readdirSync(dataDir), []);
  as = caller(r.base, second.id);
  assert.equal((await as(second.leaderAuth)("DELETE", "")).status, 404);

  // The timer does it too, when nobody asks.
  await session(r.base);
  clock.now += LIFE_DAYS * 86400_000;
  r.app.flush();
  assert.deepEqual(readdirSync(dataDir), []);
});

test("a leader deletes the whole session at once", async () => {
  const { base, dataDir } = await run();
  const s = await session(base);
  const live = await listen(base, s.id, s.players[0].auth);
  await live.next();
  assert.equal((await s.leader("DELETE", "")).status, 204);
  assert.equal((await live.next()).type, "gone");
  assert.deepEqual(readdirSync(dataDir), []);
  assert.equal((await listen(base, s.id, s.leaderAuth)).status, 404);
});

test("in the same server as the tournaments, whose data stay as they were", async () => {
  const dataDir = tempDir();
  const script = fileURLToPath(new URL("../tournament/server/server.mjs", import.meta.url));
  let output = "";
  const start = async () => {
    const proc = spawn(process.execPath, [script], {
      env: { ...process.env, PORT: "0", DATA_DIR: dataDir },
    });
    cleanups.push(() => proc.kill("SIGKILL"));
    const base = await new Promise((resolve, reject) => {
      proc.stdout.on("data", (chunk) => {
        output += chunk;
        const m = /"listening","port":(\d+)/.exec(String(chunk));
        if (m) resolve("http://127.0.0.1:" + m[1]);
      });
      proc.on("exit", (code) => reject(new Error("exited " + code)));
    });
    const stop = async () => {
      proc.removeAllListeners("exit");
      const done = new Promise((r) => proc.once("exit", r));
      proc.kill("SIGTERM");
      await done;
    };
    return { base, stop };
  };
  let server = await start();
  const t = await (await fetch(server.base + "/api/tournaments", { method: "POST" })).json();
  const front = await (await fetch(server.base + "/")).text();
  assert.match(front, /href="\/feedback"/);
  assert.match(front, /href="\/turnering"/);
  for (const [path, type] of [
    ["/feedback", /html/],
    ["/feedback/style.css", /css/],
    ["/feedback/session.js", /javascript/],
    ["/qr.js", /javascript/],
  ]) {
    const res = await fetch(server.base + path);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get("content-type"), type);
  }
  const s = await session(server.base);
  const secret = "Hemlig text";
  await s.players[0].call("PUT", `/players/${s.players[0].id}/messages/${newId()}`, {
    text: secret,
  });
  // Stopped at once: what was answered is on the disk.
  await server.stop();
  assert.deepEqual(readdirSync(dataDir).sort(), [t.id + ".json", "feedback", "training"].sort());
  server = await start();
  assert.equal((await fetch(`${server.base}/t/${t.id}`)).status, 200);
  const again = await (await listen(server.base, s.id, s.leaderAuth)).next();
  assert.equal(again.players[0].messages[0].text, secret);
  await server.stop();
  // The log has IDs, but no names, texts or keys.
  assert.match(output, new RegExp(s.id));
  for (const x of ["Moa", "Sommarläger", secret, s.key, s.players[0].key])
    assert.ok(!output.includes(x), "in the log: " + x);
});

test("the pages ask no other company for anything, and every file is in the image", () => {
  const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
  const dockerfile = read("../tournament/server/Dockerfile");
  for (const file of ["start.html", "session.html"]) {
    const html = read(file);
    assert.match(html, /look\/laganda\.css/);
    assert.doesNotMatch(html, /https?:/);
  }
  const tests = /\.test\.mjs$|README/;
  for (const file of readdirSync(new URL(".", import.meta.url)))
    if (!tests.test(file)) assert.ok(dockerfile.includes("feedback/" + file), file);
});
