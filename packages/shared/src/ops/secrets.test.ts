// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  ConfirmMailSchema,
  MailServerSchema,
  SECRET_VARIABLES,
  SetOpsSecretSchema,
} from "./secrets.ts";

const lines = readFileSync(new URL("../../../../.env.example", import.meta.url), "utf8")
  .split("\n")
  // Also those that are there as a comment.
  .flatMap((line) => {
    const found = /^(?:#\s?)?([A-Z][A-Z0-9_]+)=(.*)$/.exec(line);
    return found ? [{ name: found[1]!, value: found[2]! }] : [];
  });

/** Names that sound like a secret and are none, with why. */
const NOT_SECRET: Record<string, string> = {
  WATCH_FETCH_PRIVATE_HOSTS: "names of hosts",
  PASSWORD_BREACH_CHECK: "on or off",
  PASSWORD_BREACH_RANGE_URL: "a public address",
  VALKEY_PORT: "a port",
  VALKEY_URL: "no login: it is on the services' own network only",
  MAIL_ALLOWED_RECIPIENTS: "who gets email from a test server",
  ...Object.fromEntries(
    [
      "",
      "BACKUP_VAULT_",
      "BACKUP_",
      "FILES_SOURCE_",
      "FILES_REPLICA_",
      "AUDIT_STREAM_",
      "LOG_STREAM_",
      "UPDATES_",
    ].map((prefix) => [`${prefix}S3_ACCESS_KEY_ID`, "names the key; the secret is beside it"]),
  ),
};
const sounds = (name: string) =>
  /PASS|SECRET|TOKEN|KEY|CREDENTIAL|PRIVATE|CIPHER|RECIPIENTS|PEPPER|SALT|PAT$|PIN$/.test(name);
/** An address with a password in it. */
const holdsPassword = ({ name, value }: { name: string; value: string }) =>
  /^(DATABASE|HISTORY_DATABASE|SMTP).*_URL$/.test(name) || /:\/\/[^/\s:@]*:[^/\s@]+@/.test(value);

const grouped = [
  ...SECRET_VARIABLES.typed,
  ...SECRET_VARIABLES.replaced,
  ...Object.keys(SECRET_VARIABLES.stays),
];

describe("the secrets of .env.example", () => {
  it("are each in exactly one group: typed in, replaced by the server, or only on the server", () => {
    const secret = new Set(
      lines.filter((l) => sounds(l.name) || holdsPassword(l)).map((l) => l.name),
    );
    for (const name of Object.keys(NOT_SECRET)) secret.delete(name);
    // A new one that is in no group: put it in one, or above with why it is no secret.
    expect([...secret].filter((name) => !grouped.includes(name))).toEqual([]);
    expect(grouped.filter((name, i) => grouped.indexOf(name) !== i)).toEqual([]);
  });

  it("are all there: no group names one that has gone", () => {
    const names = new Set(lines.map((l) => l.name));
    expect([...grouped, ...Object.keys(NOT_SECRET)].filter((name) => !names.has(name))).toEqual([]);
  });
});

const server = {
  host: "mail.example.org",
  port: 587,
  user: "club",
  password: "made up",
  from: "club@example.org",
};

describe("a mail server that is typed in", () => {
  it("has a name on the internet and one of mail's ports", () => {
    expect(MailServerSchema.safeParse({ ...server, host: " Mail.Example.org " }).data?.host).toBe(
      "mail.example.org",
    );
    for (const host of [
      "localhost",
      "postgres",
      "127.0.0.1",
      "10.0.0.1",
      "2130706433",
      "0x7f.1",
      "[::1]",
      "::1",
      "mail.example.org:25",
      "mail.example.org/x",
      "user@mail.example.org",
      "mail.example.org\r\nRCPT TO",
      "",
    ]) {
      expect(MailServerSchema.safeParse({ ...server, host }).success, host).toBe(false);
    }
    for (const port of [22, 25, 80, 5432, 6379, 0, 70_000]) {
      expect(MailServerSchema.safeParse({ ...server, port }).success, String(port)).toBe(false);
    }
    expect(MailServerSchema.safeParse({ ...server, port: 2525 }).success).toBe(true);
  });

  it("has no line breaks that could add a command or a header", () => {
    for (const field of ["user", "password", "from"]) {
      const value = `${server[field as "user"]}\r\nBcc: x@example.org`;
      expect(MailServerSchema.safeParse({ ...server, [field]: value }).success).toBe(false);
    }
  });
});

it("a key is visible characters, and a code may be typed with a space", () => {
  expect(SetOpsSecretSchema.safeParse({ value: "a-made-up-key" }).success).toBe(true);
  for (const value of ["", "short", "two words here", "line\nbreak-in-it", "nyckel-med-å"]) {
    expect(SetOpsSecretSchema.safeParse({ value }).success).toBe(false);
  }
  expect(ConfirmMailSchema.parse({ code: " 1234 5678" }).code).toBe("12345678");
  expect(ConfirmMailSchema.safeParse({ code: "1234567" }).success).toBe(false);
});
