// SPDX-License-Identifier: AGPL-3.0-only
// The worker's part of a new mail server (P3.47, ADR 0108): the code goes
// through the new one to whoever asked; every operator is told through the
// present one before the code counts; a failure leaves a code and nothing
// else; and earlier settings are deleted after seven days.
import { dataKeyStore } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { encryptField } from "@laganda/server-kit/crypto";
import { keyringFrom, secretAad } from "@laganda/server-kit/installation-secrets";
import { MAIL_SECRET, type MailServer, mailTrialCodeInput, uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

import { notificationsHandler } from "../notifications/handler.ts";
import { MailError, type MailMessage, type MailProvider } from "../smtp.ts";
import { forgetMailServers, type MailServerOptions, mailServerTasks } from "./mail-server.ts";

const keyring = keyringFrom({
  ENCRYPTION_MASTER_KEYS: `m1:${Buffer.alloc(32, 7).toString("base64")}`,
  BLIND_INDEX_KEY: Buffer.alloc(32, 9).toString("base64"),
})!;
const server: MailServer = {
  host: "mail.example.org",
  port: 587,
  user: "planted-user",
  password: "planted-password",
  from: "club@example.org",
};

let t: TestDatabase;
let asker: string;
let colleague: string;
/** In order: through which server, to whom, and the trial's state just then. */
let sent: (MailMessage & { through: string; state: string })[];
let logs: unknown[];
let refuses: Partial<Record<"new" | "old", MailError>>;

const email = (id: string) => `${id}@example.test`;
async function person(operator: Parameters<typeof addOperator>[2] | null) {
  const id = uuidv7();
  await t.query(
    "admin",
    "INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Test', 'Test')",
    [id],
  );
  await t.query(
    "admin",
    "INSERT INTO accounts (person_id, email, email_verified_at, locale) VALUES ($1, $2, now(), 'sv')",
    [id, email(id)],
  );
  if (operator) await addOperator(t, id, operator);
  return id;
}

const provider = (through: "new" | "old"): MailProvider => ({
  async send(message) {
    const { rows } = await t.query<{ state: string }>(
      "admin",
      "SELECT state FROM ops.mail_trials ORDER BY id DESC LIMIT 1",
    );
    if (refuses[through]) throw refuses[through];
    sent.push({ ...message, through, state: rows[0]?.state ?? "" });
  },
});
const options = (change: Partial<MailServerOptions> = {}): MailServerOptions => ({
  keyring,
  current: () => provider("old"),
  env: null,
  allowed: () => true,
  webUrl: "https://laganda.test",
  typed: (given) => {
    expect(given).toEqual(server);
    return provider("new");
  },
  ...change,
});
const run = async (task: string, payload: object, change: Partial<MailServerOptions> = {}) => {
  const log = (message: string, meta?: unknown) => void logs.push([message, meta]);
  const logger = { debug: log, info: log, warn: log, error: log };
  const tasks = mailServerTasks(t.db, { email: true, push: false }, options(change));
  await tasks[task]!(payload, { logger } as never);
};

async function store(slot: "trial" | "previous", expires: string) {
  const id = uuidv7();
  await t.db.withSystem("test", {}, async (tx) => {
    let key: Buffer | undefined;
    const data = await dataKeyStore.getOrCreateActive(tx, null, (keyId) => {
      const made = keyring.generateDataKey(keyId);
      key = made.key;
      return made.wrapped;
    });
    key ??= keyring.unwrapDataKey(data.id, data.wrappedKey);
    const sealed = encryptField(key, data.id, JSON.stringify(server), secretAad(MAIL_SECRET, id));
    await t.query(
      "admin",
      `INSERT INTO ops.secret_values (id, name, slot, sealed, expires_at)
       VALUES ($1, $2, $3, $4, now() + $5::interval)`,
      [id, MAIL_SECRET, slot, sealed, expires],
    );
  });
  return id;
}
async function trial(): Promise<string> {
  const id = uuidv7();
  await t.query(
    "admin",
    `INSERT INTO ops.mail_trials (id, person_id, value_id, expires_at)
     VALUES ($1, $2, $3, now() + interval '15 minutes')`,
    [id, asker, await store("trial", "15 minutes")],
  );
  return id;
}
const count = async (table: string) =>
  (await t.query<{ n: number }>("admin", `SELECT count(*)::int AS n FROM ${table}`)).rows[0]!.n;

beforeAll(async () => {
  t = await createTestDatabase();
  asker = await person({ capabilities: ["secrets"] });
  colleague = await person({ capabilities: ["support"] });
  await person(null);
});
afterAll(() => t?.drop());
beforeEach(async () => {
  [sent, logs, refuses] = [[], [], {}];
  await t.query(
    "admin",
    `DELETE FROM ops.secret_values; DELETE FROM ops.mail_trials; DELETE FROM notifications`,
  );
});

it("sends the code through the new server, and tells every operator through the old one before it counts", async () => {
  const trialId = await trial();
  await run("ops:mail_trial", { trialId });
  expect(sent[0]).toMatchObject({ through: "new", to: email(asker), state: "sending" });
  const code = /\b(\d{4} \d{4})\b/.exec(sent[0]!.text)![1]!.replace(" ", "");
  const told = sent.slice(1);
  expect(told.map((m) => m.to).sort()).toEqual([email(asker), email(colleague)].sort());
  for (const message of told) {
    expect(message).toMatchObject({ through: "old", state: "sending" });
    expect(message.subject).toBe("En ny mejlserver provas");
    expect(message.text).toContain("https://laganda.test/ops/secrets");
    expect(message.text).not.toContain(code);
  }
  const { rows } = await t.query<{ state: string; code_hash: string; minutes: number }>(
    "admin",
    `SELECT state, code_hash, round(extract(epoch FROM expires_at - now()) / 60)::int AS minutes
     FROM ops.mail_trials`,
  );
  expect(rows[0]).toEqual({
    state: "sent",
    code_hash: keyring.blindIndex(...mailTrialCodeInput(trialId, code)),
    minutes: 15,
  });
  expect(
    (await t.query("admin", "SELECT 1 FROM notifications WHERE type = 'ops.mail.tried'")).rows,
  ).toHaveLength(2);
  // Without its email: that has gone.
  expect(await count("notification_deliveries")).toBe(0);
  expect(JSON.stringify(logs)).not.toMatch(new RegExp(`planted|example|${code}`));

  // The same job again sends nothing.
  await run("ops:mail_trial", { trialId });
  expect(sent).toHaveLength(3);
});

it("goes on where the old server is what is broken, or there is none", async () => {
  refuses = { old: new MailError("refused", null) };
  await run("ops:mail_trial", { trialId: await trial() });
  expect(sent).toHaveLength(1);
  expect(
    (await t.query<{ state: string }>("admin", "SELECT state FROM ops.mail_trials")).rows,
  ).toEqual([{ state: "sent" }]);
  expect(await count("notifications")).toBe(2);
});

it.each([
  [{ refuses: { new: new MailError("dns", null) } }, "address"],
  [{ refuses: { new: new MailError("login", 535) } }, "login"],
  [{ change: { allowed: () => false } }, "withheld"],
  [{ change: { keyring: null } }, "other"],
])(
  "keeps only why it failed, and nobody is told of a server that does not work",
  async (given, failure) => {
    const g = given as { refuses?: typeof refuses; change?: Partial<MailServerOptions> };
    refuses = g.refuses ?? {};
    await run("ops:mail_trial", { trialId: await trial() }, g.change);
    const { rows } = await t.query(
      "admin",
      "SELECT state, failure, code_hash FROM ops.mail_trials",
    );
    expect(rows).toEqual([{ state: "failed", failure, code_hash: null }]);
    expect(await count("ops.secret_values")).toBe(0);
    expect(sent).toEqual([]);
  },
);

it("tells the operators through the server that was just left", async () => {
  await store("previous", "7 days");
  await run("ops:mail_notice", { switchId: uuidv7(), via: "previous" });
  expect(sent.map((m) => [m.through, m.subject])).toEqual([
    ["new", "Mejlservern har bytts"],
    ["new", "Mejlservern har bytts"],
  ]);
});

it("deletes earlier settings after seven days, and what is left of a trial after one", async () => {
  await store("previous", "1 minute");
  const id = await trial();
  await t.query("admin", "UPDATE ops.mail_trials SET created_at = now() - interval '25 hours'");
  expect(await forgetMailServers(t.db)).toBe(0);
  expect([await count("ops.mail_trials"), await count("ops.secret_values")]).toEqual([0, 2]);
  await t.query("admin", "UPDATE ops.secret_values SET expires_at = now() - interval '1 second'");
  expect(await forgetMailServers(t.db)).toBe(2);
  expect(await count("ops.secret_values")).toBe(0);
  expect(id).toBeTruthy();
  // A change that the host never fetched goes too; one that it has begun does not.
  await t.query(
    "admin",
    `INSERT INTO ops.mail_switches (id, target, person_id, state, created_at)
     SELECT uuidv7(), 'env', $1, s, now() - interval '25 hours'
     FROM unnest(ARRAY['waiting', 'undone']) s`,
    [asker],
  );
  await forgetMailServers(t.db);
  expect(await count("ops.mail_switches")).toBe(0);
  await t.query(
    "admin",
    `INSERT INTO ops.mail_switches (id, target, person_id, state, created_at)
     VALUES (uuidv7(), 'env', $1, 'undoing', now() - interval '25 hours')`,
    [asker],
  );
  await forgetMailServers(t.db);
  expect(await count("ops.mail_switches")).toBe(1);
});

it("a change is told to every operator, whoever did it too, by email as well", async () => {
  const handler = notificationsHandler({
    channels: { email: true, push: false },
    mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
  });
  const event = {
    id: uuidv7(),
    type: "ops.secret.changed",
    payload: { name: "RIKSBANK_API_KEY", source: "console" },
    idempotencyKey: "one",
  };
  for (let i = 0; i < 2; i += 1) {
    await t.db.withSystem("test", {}, (tx) => handler.handle(event as never, tx));
  }
  const { rows } = await t.query<{ person: string; params: unknown; channel: string }>(
    "admin",
    `SELECT n.recipient_person_id AS person, n.params, d.channel FROM notifications n
     JOIN notification_deliveries d ON d.notification_id = n.id`,
  );
  expect(rows.map((r) => r.person).sort()).toEqual([asker, colleague].sort());
  expect(rows[0]).toMatchObject({
    channel: "email",
    params: { secret: "RIKSBANK_API_KEY", source: "console" },
  });
});
