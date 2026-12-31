// SPDX-License-Identifier: AGPL-3.0-only
// Lost links by e-mail, over all the apps in the real server, with a mail
// server that takes everything.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const cleanups = [];
after(async () => {
  for (const f of cleanups.reverse()) await f();
});

const mails = [];
async function mailServer() {
  const s = createServer((c) => {
    let buffer = "";
    let data = false;
    const say = (x) => c.write(x + "\r\n");
    c.on("error", () => {});
    say("220 hi");
    c.on("data", (d) => {
      buffer += d;
      for (;;) {
        const end = data ? "\r\n.\r\n" : "\r\n";
        const i = buffer.indexOf(end);
        if (i < 0) return;
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + end.length);
        if (data) mails.push(Buffer.from(line.split("\r\n\r\n")[1], "base64").toString());
        data = !data && line === "DATA";
        say(data ? "354 go" : "250 ok");
      }
    });
  });
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  cleanups.push(() => s.close());
  return `smtp://127.0.0.1:${s.address().port}`;
}
async function start(more = {}) {
  const dir = mkdtempSync(join(tmpdir(), "recovery-"));
  const child = spawn(process.execPath, [fileURLToPath(new URL("server.mjs", import.meta.url))], {
    env: { ...process.env, PORT: "0", DATA_DIR: dir, ...more },
  });
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  cleanups.push(() => child.kill());
  let out = "";
  const port = await new Promise((resolve) =>
    child.stdout.on("data", (d) => {
      out += d;
      const m = /"port":(\d+)/.exec(out);
      if (m) resolve(m[1]);
    }),
  );
  return { base: "http://127.0.0.1:" + port, dir };
}
const later = async (count) => {
  for (let i = 0; mails.length < count && i < 100; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(mails.length, count);
};

test("one address gets the links to everything it belongs to, in all the apps", async () => {
  const { base, dir } = await start({
    SMTP_URL: await mailServer(),
    MAIL_FROM_ADDRESS: "noreply@example.se",
    PUBLIC_URL: "https://appar.example.se/",
  });
  const call = async (method, path, { auth, body } = {}) => {
    const r = await fetch(base + path, {
      method,
      headers: auth ? { authorization: auth } : {},
      body: body && JSON.stringify(body),
    });
    const text = await r.text();
    return { status: r.status, body: text && JSON.parse(text) };
  };
  const make = async (path, body) => (await call("POST", path, { body })).body;
  const mine = { email: "Eva@example.se" };

  const t = await make("/api/tournaments");
  const tApi = "/api/tournaments/" + t.id;
  const leader = "Leader " + t.key;
  const state = { title: "Cup på www.example.com/x\nKlicka här" };
  assert.equal(
    (await call("PUT", tApi + "/docs/t/state", { auth: leader, body: state })).status,
    204,
  );
  assert.equal((await call("PUT", tApi + "/recovery", { body: mine })).status, 403);
  const team = (await call("GET", tApi + "/team-links?teams=t1", { auth: leader })).body.t1;
  assert.equal(
    (await call("PUT", tApi + "/recovery", { auth: "Team " + team, body: mine })).status,
    403,
  );
  const set = await call("PUT", tApi + "/recovery", { auth: leader, body: mine });
  assert.deepEqual(set.body, { recovery: "e…@example.se" });
  assert.equal(
    (await call("GET", tApi + "/access", { auth: leader })).body.recovery,
    "e…@example.se",
  );
  assert.deepEqual((await call("GET", tApi + "/access")).body, { role: "viewer" });

  const f = await make("/api/feedback", { name: "Läger", date: "2026-12-31", players: ["Moa"] });
  const fApi = "/api/feedback/" + f.id;
  assert.equal(
    (await call("PUT", fApi + "/recovery", { auth: "Leader " + f.key, body: mine })).status,
    204,
  );
  const b = await make("/api/traning", { name: "Moa" });
  assert.equal(
    (await call("PUT", `/api/traning/${b.id}/recovery`, { auth: "Parent " + b.key, body: mine }))
      .status,
    204,
  );
  await later(3);

  assert.equal((await call("POST", "/api/recover", { body: mine })).status, 202);
  assert.equal(
    (await call("POST", "/api/recover", { body: { email: "x@example.se" } })).status,
    202,
  );
  await later(4);
  const all = mails[3];
  const link = (path) =>
    new RegExp(`https://appar\\.example\\.se${path}=(\\S+)`).exec(all.replaceAll("\r", ""))[1];
  const tKey = "Leader " + link(`/t/${t.id}#key`);
  assert.equal((await call("GET", tApi + "/access", { auth: tKey })).body.role, "leader");
  const fKey = "Leader " + link(`/feedback/${f.id}#key`);
  assert.equal(
    (await call("PATCH", fApi, { auth: fKey, body: { name: "Nytt", date: "2026-12-31" } })).status,
    204,
  );
  assert.equal(link(`/traning/${b.id}#p`), b.key);
  // A title is somebody's own words: it is not a link, and not a line of its own.
  assert.match(all, /Turnering: Cup på www example com x Klicka här/);

  // Taken away: not sent again.
  assert.equal((await call("DELETE", tApi + "/recovery", { auth: tKey })).status, 200);
  assert.equal((await call("DELETE", fApi + "/recovery", { auth: fKey })).status, 204);
  await call("POST", "/api/recover", { body: mine });
  await later(5);
  assert.ok(!/\/t\/|\/feedback\//.test(mails[4]));

  // The address is on no disk.
  await new Promise((r) => setTimeout(r, 1300));
  for (const file of readdirSync(dir, { recursive: true }).filter((x) => x.endsWith(".json")))
    assert.ok(!/eva@/i.test(readFileSync(join(dir, file), "utf8")), file);

  for (const path of ["/", "/turnering", "/feedback", "/traning"])
    assert.match(await (await fetch(base + path)).text(), /id="recover"/, path);
  assert.equal((await fetch(base + "/recover.js")).status, 200);
});

test("without a mail server nothing is said about it", async () => {
  const { base } = await start({ SMTP_URL: "", MAIL_FROM_ADDRESS: "" });
  for (const path of ["/", "/turnering", "/feedback", "/traning"])
    assert.doesNotMatch(await (await fetch(base + path)).text(), /mejl|<!-- (mail|recover)/i, path);
  const r = await fetch(base + "/api/recover", { method: "POST", body: '{"email":"a@b.se"}' });
  assert.equal(r.status, 404);
});
