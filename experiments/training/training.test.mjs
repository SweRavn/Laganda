// SPDX-License-Identifier: AGPL-3.0-only
// The training app's API: what each link may do, that a pass keeps the text
// it was done with, that nothing deleted comes back, new links, the year
// without use, and that it lives beside the other apps in the same server.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { createRecovery } from "../tournament/server/recovery.mjs";
import { createTraining, LIFE_DAYS } from "./api.mjs";
import { build, target } from "./build-markdown.mjs";
import { CATEGORIES, EXERCISES, PROGRAMS } from "./catalogue.js";
import { readExercises } from "./import.js";
import { cleanJpeg } from "./jpeg.mjs";
import { parseMarkdown } from "./markdown.js";

const cleanups = [];
after(async () => {
  for (const f of cleanups.reverse()) await f();
});
function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), "training-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
async function run({
  dataDir = tempDir(),
  clock = { now: Date.now() },
  limits,
  operator,
  backups,
  mail,
} = {}) {
  const recovery = createRecovery({ mail, site: "https://appar.example.se" });
  const app = createTraining({
    dataDir,
    now: () => clock.now,
    limits,
    operator,
    backups,
    recovery,
  });
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const answer =
      url.pathname === "/api/recover"
        ? recovery.recover(req, res, "test")
        : app.handle(req, res, url, "test");
    answer.catch((e) => {
      if (!res.headersSent) res.writeHead(e.status ?? 500).end();
      if (!e.status) console.error(e);
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    app.close();
    server.closeAllConnections();
    return new Promise((r) => server.close(r));
  };
  cleanups.push(stop);
  return { app, dataDir, clock, stop, base: `http://127.0.0.1:${server.address().port}` };
}
const newId = () => crypto.randomUUID().replaceAll("-", "");

async function bank(base) {
  const res = await fetch(base + "/api/traning", { method: "POST", body: '{"name":"Moa"}' });
  assert.equal(res.status, 201);
  const { id, key } = await res.json();
  const as = (auth) => async (method, path, body) => {
    const r = await fetch(`${base}/api/traning/${id}${path}`, {
      method,
      headers: auth ? { authorization: auth } : {},
      body: body === undefined || body instanceof Uint8Array ? body : JSON.stringify(body),
    });
    if (r.headers.get("content-type") === "image/jpeg")
      return { status: r.status, body: Buffer.from(await r.arrayBuffer()) };
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };
  /** Everything a link sees when it is opened. */
  const open = async (auth) => {
    const ctrl = new AbortController();
    const r = await fetch(`${base}/api/traning/${id}/events`, {
      headers: auth ? { authorization: auth } : {},
      signal: ctrl.signal,
    });
    if (!r.ok) return { status: r.status };
    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    while (!buffer.includes("\n\n")) buffer += (await reader.read()).value;
    ctrl.abort();
    return { status: 200, ...JSON.parse(buffer.slice(6, buffer.indexOf("\n\n"))) };
  };
  const parentAuth = "Parent " + key;
  const athleteAuth = "Athlete " + (await open(parentAuth)).bank.athleteKey;
  return {
    id,
    key,
    as,
    open,
    parentAuth,
    athleteAuth,
    parent: as(parentAuth),
    athlete: as(athleteAuth),
  };
}
const exercise = { name: "Draken", category: "Balans", text: "Stå **stilla**." };
const item = (id, v = 1, more = {}) => ({ exercise: id, v, sets: 3, amount: "10", ...more });
const rows = (id, all) => ({ exercise: id, v: 1, rows: all });
const pass = (items, more = {}) => ({ date: "2026-01-02", name: "Pass", items, ...more });

test("the parent writes, the athlete logs, and nobody else sees anything", async () => {
  const { base } = await run();
  const b = await bank(base);
  const e = newId();
  const p = newId();
  const l = newId();
  assert.equal((await b.parent("PUT", "/exercises/" + e, exercise)).status, 201);
  const program = {
    name: "Mitt",
    text: "",
    items: [{ ...item(e), note: "Lugnt" }, item("c-knaboj")],
  };
  assert.equal((await b.parent("PUT", "/programs/" + p, program)).status, 201);
  assert.equal((await b.athlete("PUT", "/exercises/" + newId(), exercise)).status, 403);
  assert.equal((await b.athlete("PUT", "/programs/" + p, program)).status, 403);
  assert.equal((await b.athlete("DELETE", "/programs/" + p)).status, 403);
  assert.equal((await b.parent("PUT", "/logs/" + l, pass([item(e)]))).status, 403);
  const sets = [
    { amount: "10", weight: 12.5, done: true },
    { amount: "8", weight: 15, done: false },
  ];
  const logged = await b.athlete(
    "PUT",
    "/logs/" + l,
    pass([{ ...rows(e, sets), comment: "Tungt" }]),
  );
  assert.equal(logged.status, 201);
  assert.deepEqual(logged.body.items[0].rows, sets);

  const seen = await b.open(b.parentAuth);
  assert.equal(seen.logs[0].items[0].comment, "Tungt");
  assert.equal(seen.programs[0].items[0].note, "Lugnt");
  const own = await b.open(b.athleteAuth);
  assert.equal(own.role, "athlete");
  assert.equal(own.bank.athleteKey, undefined);

  for (const auth of [
    undefined,
    "Parent wrongwrongwrongwrong",
    "Athlete x",
    b.parentAuth.replace("Parent", "Athlete"),
  ]) {
    assert.equal((await b.open(auth)).status, 403);
    assert.equal((await b.as(auth)("DELETE", "")).status, 403);
  }
  for (const [method, path] of [
    ["DELETE", ""],
    ["PATCH", ""],
    ["POST", "/new-athlete-link"],
    ["POST", "/new-parent-link"],
  ])
    assert.equal((await b.athlete(method, path, {})).status, 403);
});

test("the parent can let the athlete write exercises and programmes", async () => {
  const { base } = await run();
  const b = await bank(base);
  assert.equal((await b.parent("PATCH", "", { name: "Moa", athleteEdits: true })).status, 204);
  assert.equal((await b.athlete("PUT", "/exercises/" + newId(), exercise)).status, 201);
  await b.parent("PATCH", "", { name: "Moa", athleteEdits: false });
  assert.equal((await b.athlete("PUT", "/exercises/" + newId(), exercise)).status, 403);
});

test("a pass keeps the text it was done with, over changes, deletion and a restart", async () => {
  const first = await run();
  const b = await bank(first.base);
  const e = newId();
  const p = newId();
  const l = newId();
  await b.parent("PUT", "/exercises/" + e, exercise);
  await b.parent("PUT", "/programs/" + p, {
    name: "P",
    text: "",
    items: [item(e), item("c-knaboj")],
  });
  await b.athlete("PUT", "/logs/" + l, pass([item(e), item("c-knaboj")]));
  const again = await b.parent("PUT", "/exercises/" + e, { ...exercise, name: "Flygande draken" });
  assert.equal(again.body.v, 2);
  assert.equal(
    (await b.parent("PUT", "/exercises/" + e, { ...exercise, name: "Flygande draken" })).body.v,
    2,
  );
  assert.equal((await b.parent("DELETE", "/exercises/" + e)).status, 204);
  await first.stop();

  const { base } = await run({ dataDir: first.dataDir });
  const res = await fetch(`${base}/api/traning/${b.id}/events`, {
    headers: { authorization: b.parentAuth },
  });
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  const seen = JSON.parse((await reader.read()).value.split("\n\n")[0].slice(6));
  await reader.cancel();
  assert.equal(seen.versions[e + "@1"].name, "Draken");
  assert.equal(seen.versions[e + "@2"], undefined, "no pass was done with it");
  assert.equal(seen.versions["c-knaboj@1"].name, "Knäböj");
  assert.deepEqual(
    seen.programs[0].items.map((x) => x.exercise),
    ["c-knaboj"],
  );
  assert.equal(seen.logs[0].items.length, 2);
});

test("what was deleted does not come back, and its text goes with the last pass", async () => {
  const { base } = await run();
  const b = await bank(base);
  const e = newId();
  const l = newId();
  await b.parent("PUT", "/exercises/" + e, exercise);
  await b.athlete("PUT", "/logs/" + l, pass([item(e)]));
  await b.parent("DELETE", "/exercises/" + e);
  assert.equal((await b.athlete("DELETE", "/logs/" + l)).status, 204);
  assert.equal((await b.athlete("PUT", "/logs/" + l, pass([]))).status, 410);
  assert.equal((await b.parent("PUT", "/exercises/" + e, exercise)).status, 410);
  assert.deepEqual((await b.open(b.parentAuth)).versions, {});
});

test("both write in the chat and about a pass, and delete only their own", async () => {
  const { base } = await run();
  const b = await bank(base);
  const l = newId();
  const mine = newId();
  const about = newId();
  await b.athlete("PUT", "/logs/" + l, pass([]));
  const first = await b.parent("PUT", "/messages/" + mine, { text: " Hej ", log: null });
  assert.equal(first.status, 201);
  assert.deepEqual([first.body.text, first.body.by, first.body.n], ["Hej", "parent", 1]);
  // Sent again after a lost answer, and not changed by it or by anybody else.
  const again = await b.athlete("PUT", "/messages/" + mine, { text: "Annat", log: null });
  assert.deepEqual([again.body.text, again.body.by], ["Hej", "parent"]);
  assert.equal((await b.athlete("PUT", "/messages/" + about, { text: "Bra", log: l })).status, 201);
  assert.equal((await b.athlete("DELETE", "/messages/" + mine)).status, 403);
  assert.equal((await b.open(b.athleteAuth)).messages.length, 2);
  for (const bad of [
    { text: " ", log: null },
    { text: "x".repeat(1001) },
    { text: "x", log: newId() },
  ])
    assert.equal((await b.parent("PUT", "/messages/" + newId(), bad)).status, 400);
  assert.equal((await b.as()("PUT", "/messages/" + newId(), { text: "x" })).status, 403);
  // The pass takes its comments with it; the chat stays.
  await b.athlete("DELETE", "/logs/" + l);
  assert.deepEqual(
    (await b.open(b.parentAuth)).messages.map((m) => m.id),
    [mine],
  );
  assert.equal((await b.parent("DELETE", "/messages/" + mine)).status, 204);
  assert.equal((await b.parent("PUT", "/messages/" + mine, { text: "Hej" })).status, 410);
});

/** A JPEG as far as its segments go, with a place in it. */
const segment = (marker, data) =>
  Buffer.concat([Buffer.from([0xff, marker, 0, data.length + 2]), Buffer.from(data)]);
const jpeg = Buffer.concat([
  Buffer.from([0xff, 0xd8]),
  segment(0xe0, "JFIF"),
  segment(0xe1, "Exif GPS 57.7 11.9"),
  segment(0xfe, "taken by"),
  segment(0xdb, "table"),
  segment(0xda, "scan"),
  Buffer.from([1, 2, 0xff, 0, 3, 0xff, 0xd9]),
  Buffer.from("hidden after the end"),
]);

test("only the picture is kept of a JPEG, and nothing else is taken", () => {
  const clean = cleanJpeg(jpeg);
  for (const gone of ["GPS", "taken by", "hidden"]) assert.ok(!clean.includes(gone), gone);
  for (const kept of ["JFIF", "table", "scan"]) assert.ok(clean.includes(kept), kept);
  assert.deepEqual(cleanJpeg(clean), clean);
  for (let i = 0; i < clean.length; i++) assert.equal(cleanJpeg(clean.subarray(0, i)), null);
  assert.equal(cleanJpeg(Buffer.from("<svg onload=alert(1)>")), null);
});

test("pictures: the parent's, shown with a key, deleted when no text has them", async () => {
  const { app, base, clock, dataDir } = await run({ limits: { pictures: 2 } });
  const b = await bank(base);
  const [used, loose] = [crypto.randomUUID(), crypto.randomUUID()];
  assert.equal((await b.parent("PATCH", "", { name: "Moa", athleteEdits: true })).status, 204);
  assert.equal((await b.athlete("PUT", "/pictures/" + used, jpeg)).status, 403);
  assert.equal((await b.parent("PUT", "/pictures/" + used, Buffer.from("no"))).status, 400);
  assert.equal((await b.parent("PUT", "/pictures/..%2f" + used, jpeg)).status, 400);
  assert.equal((await b.parent("PUT", "/pictures/" + used, Buffer.alloc(1_000_001))).status, 413);
  assert.equal((await b.parent("PUT", "/pictures/" + used, jpeg)).status, 201);
  assert.equal((await b.parent("PUT", "/pictures/" + loose, jpeg)).status, 201);
  assert.equal((await b.parent("PUT", "/pictures/" + crypto.randomUUID(), jpeg)).status, 507);
  assert.deepEqual((await b.athlete("GET", "/pictures/" + used)).body, cleanJpeg(jpeg));
  assert.equal((await b.as()("GET", "/pictures/" + used)).status, 403);
  const other = await bank(base);
  assert.equal((await other.parent("GET", "/pictures/" + used)).status, 410, "another bank's");

  const text = `![Draken](picture:${used})`;
  await b.parent("PUT", "/exercises/" + newId(), { ...exercise, text });
  app.flush();
  assert.equal(
    (await b.parent("GET", "/pictures/" + loose)).status,
    200,
    "a text may be on its way",
  );
  clock.now += 2 * 86400_000;
  app.flush();
  assert.equal((await b.parent("GET", "/pictures/" + loose)).status, 410);
  assert.equal((await b.parent("GET", "/pictures/" + used)).status, 200);
  assert.deepEqual(readdirSync(join(dataDir, b.id)), [used + ".jpg"]);
  await b.parent("DELETE", "");
  assert.ok(!readdirSync(dataDir).some((x) => x.startsWith(b.id)));
});

test("a bank from before the chat and the pictures opens", async () => {
  const first = await run();
  const b = await bank(first.base);
  await first.stop();
  const file = join(first.dataDir, b.id + ".json");
  const old = JSON.parse(readFileSync(file, "utf8"));
  for (const key of ["messages", "n", "pictures"]) delete old[key];
  writeFileSync(file, JSON.stringify(old));
  const { base } = await run({ dataDir: first.dataDir });
  const res = await fetch(`${base}/api/traning/${b.id}/messages/${newId()}`, {
    method: "PUT",
    headers: { authorization: b.parentAuth },
    body: '{"text":"Hej"}',
  });
  assert.equal((await res.json()).n, 1);
});

test("the start page says who answers for the data, when the server knows", async () => {
  const read = async (base) => (await fetch(base + "/traning")).text();
  const plain = await read((await run()).base);
  assert.ok(!plain.includes("Ansvarig"));
  assert.ok(!plain.includes("Säkerhetskopior") && !/<!-- (operator|backups)/.test(plain));
  assert.match(
    await read((await run({ backups: true })).base),
    /Säkerhetskopior raderas efter högst 30 dagar/,
  );
  const operator = { name: "Bolag & <b>Co</b>", contact: "hej@example.se" };
  const named = await read((await run({ operator })).base);
  assert.ok(
    named.includes("<strong>Bolag &#38; &#60;b&#62;Co&#60;/b&#62;, hej@example.se</strong>"),
  );
});

test("a link becomes an app without telling its key, and opens without coverage", async () => {
  const { base } = await run();
  const b = await bank(base);
  for (const [as, name] of [
    ["p", "Egen träning – förälder"],
    ["u", "Egen träning"],
  ]) {
    const res = await fetch(`${base}/traning/${b.id}.webmanifest?as=${as}`);
    assert.match(res.headers.get("content-type"), /manifest/);
    const m = await res.json();
    assert.deepEqual([m.name, m.start_url], [name, `/traning/${b.id}?as=${as}`]);
  }
  const res = await fetch(base + "/traning/sw.js");
  assert.equal(res.headers.get("service-worker-allowed"), "/traning");
  const worker = await res.text();
  assert.match(worker, /VERSION = "[0-9a-f]{16}"/);
  const files = JSON.parse(/FILES = (\[.*\]);/.exec(worker)[1]);
  // Every file the pages ask for is there, or they would open half without coverage.
  const wanted = new Set();
  for (const file of files.filter((x) => x.startsWith("/traning"))) {
    const answer = await fetch(base + file);
    assert.equal(answer.status, 200, file);
    const text = await answer.text();
    for (const [, x] of text.matchAll(
      /<(?:script|link rel="(?:icon|stylesheet)")[^>]*(?:src|href)="([^"]+)"/g,
    ))
      wanted.add(x);
    for (const [, x] of text.matchAll(/from "\.\/([\w.]+)"/g)) wanted.add("/traning/" + x);
  }
  assert.ok(wanted.size > 8);
  assert.deepEqual(
    [...wanted].filter((x) => !files.includes(x)),
    [],
  );
});

test("bad input is refused", async () => {
  const { base } = await run();
  const b = await bank(base);
  const put = async (kind, body, as = b.parent) =>
    (await as("PUT", `/${kind}/${newId()}`, body)).status;
  assert.equal(await put("exercises", { ...exercise, name: " " }), 400);
  assert.equal(await put("exercises", { ...exercise, category: "" }), 400);
  assert.equal(await put("exercises", { ...exercise, text: "x".repeat(5001) }), 400);
  assert.equal(await put("programs", { name: "P", text: "", items: [item(newId())] }), 400);
  assert.equal(
    await put("programs", { name: "P", text: "", items: [{ ...item("c-knaboj"), sets: 0 }] }),
    400,
  );
  assert.equal(await put("programs", { name: "P", text: "", items: [null] }), 400);
  for (const bad of [
    pass([item("c-knaboj", 99)]),
    pass([item("__proto__")]),
    pass([item("c-knaboj", 1, { weight: -1 })]),
    pass([item("c-knaboj", 1, { weight: "10" })]),
    pass([item("c-knaboj", 1, { weights: [10, 10, -1] })]),
    pass([rows("c-knaboj", [])]),
    pass([rows("c-knaboj", Array(21).fill({ amount: "10" }))]),
    pass([rows("c-knaboj", [{ amount: "10", weight: "tung" }])]),
    pass([rows("c-knaboj", [{ amount: "x".repeat(41) }])]),
    pass([], { date: "2026-02-30" }),
    pass([], { date: "2999-01-01" }),
  ])
    assert.equal(await put("logs", bad, b.athlete), 400);
  assert.equal((await b.parent("PUT", "/exercises/nope", exercise)).status, 400);
  assert.equal((await b.parent("PUT", "/constructor/" + newId(), exercise)).status, 404);
});

test("a pass from before every set had its own row", async () => {
  const { base, dataDir, stop } = await run();
  const b = await bank(base);
  const each = item("c-knaboj", 1, { weights: [10, null, 12.5], done: true });
  const sent = await b.athlete("PUT", "/logs/" + newId(), pass([each]));
  const want = [10, null, 12.5].map((weight) => ({ amount: "10", weight, done: true }));
  assert.deepEqual(sent.body.items[0].rows, want);
  await stop();

  const file = join(dataDir, b.id + ".json");
  const kept = JSON.parse(readFileSync(file, "utf8"));
  kept.logs[0].items = [
    item("c-knaboj", 1, { weight: 20, weights: null, comment: "Bra", done: false }),
  ];
  // Nor did it have these.
  delete kept.parentTurn;
  delete kept.recovery;
  writeFileSync(file, JSON.stringify(kept));
  const again = await run({ dataDir });
  const r = await fetch(`${again.base}/api/traning/${b.id}/events`, {
    headers: { authorization: b.parentAuth },
  });
  const first = new TextDecoder().decode((await r.body.getReader().read()).value);
  const [x] = JSON.parse(first.slice(6, first.indexOf("\n\n"))).logs[0].items;
  assert.deepEqual(x.rows, Array(3).fill({ amount: "10", weight: 20, done: false }));
  assert.equal(x.comment, "Bra");
});

test("links that were lost come by e-mail, to the address the parent wrote", async () => {
  const sent = [];
  let broken = false;
  const mail = {
    send: async (m) => {
      if (broken) throw new Error("smtp 550");
      sent.push(m);
    },
  };
  const { base, dataDir, stop } = await run({ mail });
  const b = await bank(base);
  const recover = (email) =>
    fetch(base + "/api/recover", { method: "POST", body: JSON.stringify({ email }) });
  const later = async (count) => {
    for (let i = 0; sent.length < count && i < 50; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(sent.length, count);
  };

  assert.equal((await b.athlete("PUT", "/recovery", { email: "a@example.se" })).status, 403);
  assert.equal((await b.parent("PUT", "/recovery", { email: "a@example.se\r\nX: y" })).status, 400);
  broken = true;
  assert.equal((await b.parent("PUT", "/recovery", { email: "fel@example.se" })).status, 502);
  assert.equal((await b.open(b.parentAuth)).bank.recovery, null, "not kept when it did not leave");
  broken = false;
  assert.equal((await b.parent("PUT", "/recovery", { email: " Anna@Example.se " })).status, 204);
  await later(1);
  assert.equal(sent[0].to, "anna@example.se");
  assert.equal((await b.open(b.parentAuth)).bank.recovery, "a…@example.se");
  assert.equal((await b.open(b.athleteAuth)).bank.recovery, undefined);

  // The same answer whether the address is known or not.
  const unknown = await recover("nagon@example.se");
  const known = await recover("ANNA@example.se");
  assert.deepEqual([unknown.status, await unknown.text()], [known.status, await known.text()]);
  await later(2);
  const link = (as, from = sent.at(-1).text) =>
    new RegExp(`https://appar\\.example\\.se/traning/${b.id}#${as}=(\\S+)`).exec(from)[1];
  assert.equal(link("p"), b.key);
  assert.equal("Athlete " + link("u"), b.athleteAuth);

  // A new parent's link: the one before is closed, and the e-mail has the new one.
  const { body } = await b.parent("POST", "/new-parent-link");
  assert.equal((await b.open(b.parentAuth)).status, 403);
  await recover("anna@example.se");
  await later(3);
  assert.equal(link("p"), body.key);
  assert.equal((await b.open("Parent " + body.key)).status, 200);

  // At most so many to one mailbox (six; one of them did not leave, to another).
  for (let i = 0; i < 4; i++) assert.equal((await recover("anna@example.se")).status, 202);
  await later(6);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(sent.length, 6);

  await stop();
  const kept = readFileSync(join(dataDir, b.id + ".json"), "utf8");
  assert.ok(!/anna/i.test(kept), "the address is not on the disk");
});

test("no e-mail on the server: nothing about it on the pages", async () => {
  const { base } = await run();
  const b = await bank(base);
  assert.equal((await b.open(b.parentAuth)).bank.mail, false);
  assert.equal((await b.parent("PUT", "/recovery", { email: "a@example.se" })).status, 404);
  assert.ok(!/mejl/i.test(await (await fetch(base + "/traning")).text()));
  const { base: other } = await run({ mail: { send: async () => {} } });
  assert.match(await (await fetch(other + "/traning")).text(), /Tappat bort en länk/);
});

test("exercises from a Markdown file", async () => {
  const { exercises, problems } = readExercises(
    readFileSync(new URL("./mall.md", import.meta.url), "utf8"),
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(
    exercises.map(({ name, category, sets, amount }) => [name, category, sets, amount]),
    [
      ["Utfallssteg", "Ben", 3, "10 per ben"],
      ["Sidoplanka", "Bål", 2, "20 s per sida"],
    ],
  );
  assert.match(exercises[0].text, /^Ta ett långt.*## Lättare\n\nHåll i en stolsrygg\.$/s);

  const other = readExercises(
    "\ufeffMina övningar\r\n## **Tåhävning** ##\r\n- **Reps:** 15\r\nStå på tå.\r\n## Sitt\n\nTid: 1 min\n## sitt\n## Fel\nSet: många\n",
  );
  assert.deepEqual(other.exercises.slice(0, 2), [
    { name: "Tåhävning", category: "", text: "Stå på tå.", sets: null, amount: "15" },
    { name: "Sitt", category: "", text: "", sets: null, amount: "1 min" },
  ]);
  assert.equal(other.problems.length, 2);
  assert.deepEqual(readExercises("Bara text.").exercises, []);

  const { base } = await run();
  const file = await fetch(base + "/traning/mall.md");
  assert.match(file.headers.get("content-disposition"), /attachment/);
  assert.match(await file.text(), /^# Utfallssteg$/m);
});

test("limits", async () => {
  const { base } = await run({ limits: { banks: 1, exercises: 1 } });
  const b = await bank(base);
  assert.equal(
    (await fetch(base + "/api/traning", { method: "POST", body: '{"name":"A"}' })).status,
    507,
  );
  const e = newId();
  assert.equal((await b.parent("PUT", "/exercises/" + e, exercise)).status, 201);
  assert.equal((await b.parent("PUT", "/exercises/" + newId(), exercise)).status, 507);
  assert.equal((await b.parent("PUT", "/exercises/" + e, exercise)).status, 200);
});

test("a new link closes the old one, and only that one", async () => {
  const { base } = await run();
  const b = await bank(base);
  // A page open with the old link is closed, and nothing more is sent to it.
  const page = await fetch(`${base}/api/traning/${b.id}/events`, {
    headers: { authorization: b.athleteAuth },
  });
  const { key } = (await b.parent("POST", "/new-athlete-link")).body;
  assert.doesNotMatch(await page.text(), /"type":"bank"/);
  assert.equal((await b.open(b.athleteAuth)).status, 403);
  assert.equal((await b.open("Athlete " + key)).status, 200);
  const parent = (await b.parent("POST", "/new-parent-link")).body.key;
  assert.equal((await b.open(b.parentAuth)).status, 403);
  assert.equal((await b.open("Parent " + parent)).bank.athleteKey, key);
});

test("deleted after a year without use, or at once by the parent", async () => {
  const { app, base, clock, dataDir } = await run();
  const b = await bank(base);
  const other = await bank(base);
  const day = 86400_000;
  clock.now += (LIFE_DAYS - 1) * day;
  assert.equal((await b.open(b.athleteAuth)).status, 200);
  clock.now += 2 * day;
  assert.equal((await b.open(b.parentAuth)).status, 200, "opening it was use");
  assert.equal((await other.open(other.parentAuth)).status, 404);
  assert.equal((await b.parent("DELETE", "")).status, 204);
  app.flush();
  assert.deepEqual(readdirSync(dataDir), []);
});

test("an unreadable file is skipped and left alone", async () => {
  const dataDir = tempDir();
  writeFileSync(join(dataDir, "abcdefghijklmnopqrst.json"), "{");
  await run({ dataDir });
  assert.equal(readdirSync(dataDir).length, 1);
});

test("the catalogue holds together", () => {
  const ids = new Set(EXERCISES.map((x) => x.id));
  assert.equal(ids.size, EXERCISES.length);
  for (const x of EXERCISES) {
    assert.ok(CATEGORIES.includes(x.category), x.name);
    assert.ok(parseMarkdown(x.text).length, x.name);
  }
  for (const p of PROGRAMS) for (const x of p.items) assert.ok(ids.has(x.exercise), x.exercise);
});

test("the Markdown is Laganda's (node build-markdown.mjs when it fails)", () => {
  assert.equal(readFileSync(target, "utf8"), build());
});

test("it runs in the same server as the other small apps", async () => {
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("../tournament/server/server.mjs", import.meta.url))],
    { env: { ...process.env, PORT: "0", DATA_DIR: tempDir() } },
  );
  cleanups.push(() => child.kill());
  let out = "";
  const port = await new Promise((resolve) =>
    child.stdout.on("data", (d) => {
      out += d;
      const m = /"port":(\d+)/.exec(out);
      if (m) resolve(m[1]);
    }),
  );
  const base = "http://127.0.0.1:" + port;
  const front = await (await fetch(base + "/")).text();
  for (const path of ["/turnering", "/feedback", "/traning"]) {
    assert.ok(front.includes(`href="${path}"`), path);
    assert.equal((await fetch(base + path)).status, 200);
  }
  const html = await (await fetch(base + "/traning")).text();
  for (const [, file] of html.matchAll(/(?:src|href)="(\/traning\/[^"]+)"/g))
    assert.equal((await fetch(base + file)).status, 200, file);
  assert.equal((await fetch(base + "/traning/abcdefghijklmnopqrst")).status, 404);
  const b = await bank(base);
  assert.equal((await fetch(`${base}/traning/${b.id}`)).status, 200);
});
