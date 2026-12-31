// SPDX-License-Identifier: AGPL-3.0-only
// What the mailer says to a mail server, over the encryption the address asks for.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createSecureContext, createServer as createTlsServer, TLSSocket } from "node:tls";

import { cleanAddress, createMailer } from "./mail.mjs";

const dir = mkdtempSync(join(tmpdir(), "mail-"));
const cleanups = [() => rmSync(dir, { recursive: true, force: true })];
after(() => cleanups.forEach((f) => f()));
execFileSync(
  "openssl",
  [
    ..."req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1".split(" "),
    ...["-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"],
    ...["-keyout", join(dir, "key"), "-out", join(dir, "cert")],
  ],
  { stdio: "ignore" },
);
const key = readFileSync(join(dir, "key"));
const cert = readFileSync(join(dir, "cert"));

/** A mail server that writes down what it hears; `refuse` is a command it says no to. */
async function server({ secure = false, startTls = true, refuse, host = "localhost" } = {}) {
  const heard = [];
  const serve = (socket, encrypted) => {
    let buffer = "";
    let data = false;
    const say = (s) => socket.write(s + "\r\n");
    socket.on("error", () => {});
    socket.on("data", (d) => {
      buffer += d;
      for (;;) {
        const end = data ? "\r\n.\r\n" : "\r\n";
        const i = buffer.indexOf(end);
        if (i < 0) return;
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + end.length);
        heard.push(line);
        if (data) {
          data = false;
          say("250 queued");
        } else if (refuse && line.startsWith(refuse)) say("550 no");
        else if (line.startsWith("EHLO"))
          say(startTls && !encrypted ? "250-hello\r\n250 STARTTLS" : "250-hello\r\n250 AUTH PLAIN");
        else if (line === "STARTTLS") {
          say("220 go");
          socket.removeAllListeners("data");
          const context = createSecureContext({ key, cert });
          return serve(new TLSSocket(socket, { isServer: true, secureContext: context }), true);
        } else if (line.startsWith("AUTH")) say("235 ok");
        else if (line === "DATA") {
          data = true;
          say("354 go");
        } else say("250 ok");
      }
    });
    return say;
  };
  const s = secure
    ? createTlsServer({ key, cert }, (c) => serve(c, true)("220 hi"))
    : createServer((c) => serve(c, false)("220 hi"));
  await new Promise((r) => s.listen(0, host, r));
  cleanups.push(() => s.close());
  return { heard, port: s.address().port };
}
const mailer = (url, tls = { ca: cert }) =>
  createMailer({
    url,
    from: "noreply@example.se",
    name: "Träning",
    site: "https://a.example.se",
    tls,
  });
const letter = { to: "anna@example.se", subject: "Länkar", text: "Hej\n.\nåäö " + "x".repeat(200) };

for (const [name, secure] of [
  ["smtps", true],
  ["smtp", false],
])
  test(name + ": signs in and sends over encryption", async () => {
    const s = await server({ secure });
    await mailer(`${name}://me%40example.se:p%23ss@localhost:${s.port}`).send(letter);
    if (!secure) assert.deepEqual(s.heard.slice(0, 2), ["EHLO a.example.se", "STARTTLS"]);
    const auth = s.heard.find((x) => x.startsWith("AUTH PLAIN ")).slice(11);
    assert.equal(Buffer.from(auth, "base64").toString(), "\0me@example.se\0p#ss");
    assert.ok(s.heard.includes("RCPT TO:<anna@example.se>"));
    const [head, body] = s.heard.find((x) => x.startsWith("From: ")).split("\r\n\r\n");
    assert.match(head, /^To: <anna@example\.se>$/m);
    assert.equal(Buffer.from(body, "base64").toString(), letter.text.replaceAll("\n", "\r\n"));
  });

test("no encryption, a certificate nobody vouches for, or a no: nothing is sent", async () => {
  const wrong = await server({ secure: true });
  await assert.rejects(mailer(`smtps://a:b@localhost:${wrong.port}`, {}).send(letter));
  assert.deepEqual(wrong.heard, []);

  const no = await server({ refuse: "RCPT" });
  await assert.rejects(mailer(`smtp://localhost:${no.port}`).send(letter), { message: "smtp 550" });
  assert.ok(!no.heard.includes("DATA"));

  // Another machine that does not offer it: asked all the same, before the password.
  const plain = await server({ startTls: false, refuse: "STARTTLS", host: "127.0.0.2" });
  await assert.rejects(mailer(`smtp://a:b@127.0.0.2:${plain.port}`).send(letter));
  assert.deepEqual(plain.heard, ["EHLO a.example.se", "STARTTLS"]);
});

test("addresses, and a server without e-mail", () => {
  assert.equal(cleanAddress(" Anna.B+x@Example.SE "), "anna.b+x@example.se");
  for (const bad of [
    "",
    "anna",
    "a@b",
    "a b@example.se",
    "a@example.se>\r\nRCPT TO:<b@c.se",
    null,
    1,
  ])
    assert.equal(cleanAddress(bad), null);
  assert.equal(createMailer({ url: "", from: "a@b.se", site: "https://b.se" }), null);
});
