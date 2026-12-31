// SPDX-License-Identifier: AGPL-3.0-only
// Sends an e-mail as plain text over SMTP. SMTP_URL and MAIL_FROM_ADDRESS mean
// the same as for Laganda: smtps://user:password@host:465 is encrypted from the
// start and smtp://…:587 asks for encryption before anything is said (only a
// server on this machine may do without). Plain Node, no dependencies.
import { randomUUID } from "node:crypto";
import { connect, isIP } from "node:net";
import { connect as connectTls } from "node:tls";

const TIMEOUT = 15_000;
const encoded = (s) => `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=`;
const ADDRESS = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

/** The address as it is compared and sent to, or null when it is none. */
export function cleanAddress(v) {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  return s.length <= 254 && ADDRESS.test(s) ? s : null;
}

/** Says a line and waits for the answer. Errors carry the code only, never an address. */
function talk(socket) {
  let text = "";
  let error = null;
  let waiting = null;
  const answer = () => {
    if (!waiting) return;
    const whole = /^(?:\d{3}-.*\r?\n)*(\d{3})(?: .*)?\r?\n/.exec(text);
    if (!whole && !error) return;
    const { resolve, reject } = waiting;
    waiting = null;
    if (!whole) return reject(error);
    text = text.slice(whole[0].length);
    resolve({ code: Number(whole[1]), text: whole[0] });
  };
  const fail = (e) => {
    error ??= e;
    answer();
  };
  const hear = (data) => {
    text += data;
    answer();
  };
  const closed = () => fail(new Error("smtp closed"));
  socket.on("data", hear).on("error", fail).on("close", closed);
  socket.setTimeout(TIMEOUT, () => socket.destroy(new Error("smtp timeout")));
  return {
    async say(line, expected) {
      if (line !== null) socket.write(line + "\r\n");
      const a = await new Promise((resolve, reject) => {
        waiting = { resolve, reject };
        answer();
      });
      if (a.code !== expected) throw new Error("smtp " + a.code);
      return a.text;
    },
    /** Hands the socket over, to be encrypted. */
    leave() {
      socket.off("data", hear).off("error", fail).off("close", closed);
      // Said before the encryption: nothing of it may be trusted.
      if (text) throw new Error("smtp spoke too early");
    },
  };
}

/** Null when the server's settings have no e-mail. `tls` is for the tests. */
export function createMailer({ url, from, name, site, tls = {} }) {
  if (!url || !from || !site) return null;
  const { protocol, hostname, port, username, password } = new URL(url);
  const host = hostname.replace(/^\[|\]$/g, ""); // an IPv6 address
  const secure = protocol === "smtps:";
  const local = ["localhost", "127.0.0.1"].includes(host);
  const me = new URL(site).hostname;
  const options = { ...(isIP(host) ? {} : { servername: host }), ...tls };

  return {
    async send({ to, subject, text }) {
      const at = { host, port: Number(port) || (secure ? 465 : 587) };
      let socket = secure ? connectTls({ ...at, ...options }) : connect(at);
      try {
        let smtp = talk(socket);
        await smtp.say(null, 220);
        let offers = await smtp.say("EHLO " + me, 250);
        if (!secure && (!local || /STARTTLS/i.test(offers))) {
          await smtp.say("STARTTLS", 220);
          smtp.leave();
          socket = connectTls({ socket, ...options });
          smtp = talk(socket);
          offers = await smtp.say("EHLO " + me, 250);
        }
        if (username) {
          const who = `\0${decodeURIComponent(username)}\0${decodeURIComponent(password)}`;
          await smtp.say("AUTH PLAIN " + Buffer.from(who).toString("base64"), 235);
        }
        await smtp.say(`MAIL FROM:<${from}>`, 250);
        await smtp.say(`RCPT TO:<${to}>`, 250);
        await smtp.say("DATA", 354);
        const body = Buffer.from(text.replace(/\r?\n/g, "\r\n")).toString("base64");
        await smtp.say(
          [
            `From: ${encoded(name)} <${from}>`,
            `To: <${to}>`,
            `Subject: ${encoded(subject)}`,
            `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
            `Message-ID: <${randomUUID()}@${me}>`,
            "Auto-Submitted: auto-generated",
            "MIME-Version: 1.0",
            "Content-Type: text/plain; charset=utf-8",
            "Content-Transfer-Encoding: base64",
            "",
            ...body.match(/.{1,76}/g),
            ".",
          ].join("\r\n"),
          250,
        );
        socket.write("QUIT\r\n");
      } finally {
        socket.end();
        // One that does not hang up by itself.
        setTimeout(() => socket.destroy(), 2000).unref();
      }
    },
  };
}
