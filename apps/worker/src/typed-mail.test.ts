// SPDX-License-Identifier: AGPL-3.0-only
// A mail server that an operator typed in (ADR 0108): only public addresses,
// checked for every email and connected to as checked; the password only over
// an encrypted connection with a certificate for the name; and a change counts
// for the next email. The certificates are made with openssl for the test.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { type AddressInfo, createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer as createTlsServer } from "node:tls";

import type { MailSource } from "@laganda/server-kit/installation-secrets";
import { resolvePublicAddress } from "@laganda/server-kit/safe-fetch";
import type { MailServer } from "@laganda/shared";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { installationMailProvider, type MailError, typedMailProvider } from "./smtp.ts";

const settings: MailServer = {
  host: "mail.example.org",
  port: 465,
  user: "club",
  password: "planted-password",
  from: "club@example.org",
};
const message = { to: "nora@example.test", subject: "s", text: "t", messageId: "m1" };
const here = () => Promise.resolve({ address: "127.0.0.1", family: 4 as const });

let dir: string;
const pem = (name: string) => readFileSync(join(dir, name), "utf8");
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "typed-mail-"));
  for (const name of ["mail.example.org", "other.example.org"]) {
    execFileSync(
      "openssl",
      // prettier-ignore
      ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", `/CN=${name}`,
        "-addext", `subjectAltName=DNS:${name}`, "-keyout", `${name}.key`, "-out", `${name}.crt`],
      { cwd: dir, stdio: "ignore" },
    );
  }
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let server: Server | undefined;
afterEach(() => void server?.close());

/** A mail server; what it was sent, in the order it came. */
async function mailServer(name: string | null): Promise<{ port: number; heard: string[] }> {
  const heard: string[] = [];
  const talk = (socket: Socket) => {
    let data = false;
    socket.on("error", () => undefined);
    socket.write("220 mail.test ESMTP\r\n");
    socket.on("data", (chunk) => {
      for (const line of chunk.toString().split("\r\n").filter(Boolean)) {
        heard.push(line);
        if (data) {
          if (line === ".") {
            data = false;
            socket.write("250 queued\r\n");
          }
        } else if (line.startsWith("EHLO")) socket.write("250-mail.test\r\n250 AUTH PLAIN\r\n");
        else if (line.startsWith("AUTH")) socket.write("235 ok\r\n");
        else if (line === "DATA") {
          data = true;
          socket.write("354 go on\r\n");
        } else if (line === "QUIT") socket.end("221 bye\r\n");
        else if (line.startsWith("STARTTLS")) socket.write("502 no\r\n");
        else socket.write("250 ok\r\n");
      }
    });
  };
  server = name
    ? createTlsServer({ key: pem(`${name}.key`), cert: pem(`${name}.crt`) }, talk)
    : createServer(talk);
  server.on("tlsClientError", () => undefined);
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  return { port: (server.address() as AddressInfo).port, heard };
}
const failure = (sending: Promise<void>) =>
  sending.then(
    () => null,
    (error: unknown) => (error as MailError).failure,
  );

describe("a mail server that was typed in", () => {
  it("gets the email over an encrypted connection with a certificate for its name", async () => {
    const { port, heard } = await mailServer("mail.example.org");
    const ca = pem("mail.example.org.crt");
    await typedMailProvider(settings, { resolve: here, port, ca }).send(message);
    expect(heard).toContain("MAIL FROM:<club@example.org>");
    expect(heard.some((l) => l.startsWith("AUTH PLAIN"))).toBe(true);
  });

  it("gets no password without one: another's certificate, or no encryption", async () => {
    const other = await mailServer("other.example.org");
    const ca = pem("other.example.org.crt");
    expect(
      await failure(
        typedMailProvider(settings, { resolve: here, port: other.port, ca }).send(message),
      ),
    ).toBe("tls");
    expect(other.heard).toEqual([]);
    server?.close();
    const plain = await mailServer(null);
    const sending = typedMailProvider(
      { ...settings, port: 587 },
      { resolve: here, port: plain.port },
    ).send(message);
    expect(await failure(sending)).toBe("tls");
    expect(plain.heard.filter((l) => /AUTH|MAIL/.test(l))).toEqual([]);
  });

  it("is never one of ours: every address is checked, for every email", async () => {
    const { port, heard } = await mailServer("mail.example.org");
    const ca = pem("mail.example.org.crt");
    const through = (addresses: string[]) =>
      failure(
        typedMailProvider(settings, {
          port,
          ca,
          resolve: (host) =>
            resolvePublicAddress(host, () =>
              Promise.resolve(
                addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })),
              ),
            ),
        }).send(message),
      );
    for (const addresses of [
      ["127.0.0.1"],
      ["10.0.0.5"],
      ["172.18.0.3"],
      ["192.168.1.1"],
      ["169.254.169.254"],
      ["100.64.0.1"],
      ["0.0.0.0"],
      ["::1"],
      ["fd00::1"],
      ["fe80::1"],
      ["::ffff:127.0.0.1"],
      // One public beside one that is not.
      ["203.0.114.1", "127.0.0.1"],
      // No such name: the same answer.
      [],
    ]) {
      expect(await through(addresses), addresses.join()).toBe("dns");
    }
    expect(heard).toEqual([]);

    // A name that leads elsewhere the second time is looked up, and stopped, then too.
    let asked = 0;
    const provider = typedMailProvider(settings, {
      port,
      ca,
      resolve: (host) => {
        asked += 1;
        return asked === 1
          ? here()
          : resolvePublicAddress(host, () =>
              Promise.resolve([{ address: "127.0.0.1", family: 4 as const }]),
            );
      },
    });
    await provider.send(message);
    expect(await failure(provider.send(message))).toBe("dns");
    expect(asked).toBe(2);
  });
});

it("the mail server that counts is asked for with every email", async () => {
  const { port, heard } = await mailServer(null);
  let now: MailSource | null = null;
  const provider = installationMailProvider({ mail: () => now });
  expect(await failure(provider.send(message))).toBe("other");
  now = { from: "env", url: `smtp://127.0.0.1:${port}`, sender: "env@example.org" };
  await provider.send(message);
  now = { ...now, sender: "changed@example.org" };
  await provider.send(message);
  expect(heard.filter((l) => l.startsWith("MAIL"))).toEqual([
    "MAIL FROM:<env@example.org>",
    "MAIL FROM:<changed@example.org>",
  ]);
});
