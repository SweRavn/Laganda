// SPDX-License-Identifier: AGPL-3.0-only
// Keys to services outside and the mail server, typed in in the console
// (P3.47, ADR 0108): who may; that a value counts at once in every process and
// `.env` again when it is taken back; that the mail server is only asked for
// where the login service has a copy (the host makes the change:
// packages/devtools/src/mail-server.integration.test.ts); and that nothing of a
// value is found anywhere afterwards.
import { sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import {
  type InstallationSecrets,
  keyringFrom,
  secretAad,
} from "@laganda/server-kit/installation-secrets";
import {
  type MailServer,
  mailTrialCodeInput,
  type OpsSecrets,
  type TypedSecret,
  uuidv7,
} from "@laganda/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { requireDatabase } from "../../platform/infra/database.ts";
import { DATABASE } from "../../platform/infra/database.ts";
import { SECRETS } from "../../platform/infra/secrets.ts";
import { buildPerson, type BuiltPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";
import { MailServerService } from "./mail-server.service.ts";
import { OpsSecretsService } from "./ops-secrets.service.ts";

const VALKEY_URL = process.env.VALKEY_URL ?? "redis://127.0.0.1:6379";
const KEYS = {
  ENCRYPTION_MASTER_KEYS: `m1:${Buffer.alloc(32, 7).toString("base64")}`,
  BLIND_INDEX_KEY: Buffer.alloc(32, 9).toString("base64"),
};
const ENV_KEY = "env-riksbank-key";

/** Planted: what must not be found anywhere, whole or in part. */
const PLANTED_KEY = "Plantedkey-7Qx2vLw9Zr4";
const PLANTED_PASSWORD = "Plantedword-8Hk3nTb6Yc5";
const PLANTED_USER = "planted-user-5Jd8";
const mailServer = (host = "planted-host-3gs7.example.org"): MailServer => ({
  host,
  port: 587,
  user: PLANTED_USER,
  password: PLANTED_PASSWORD,
  from: "planted-sender-2fp9@example.org",
});
const PLANTED = ["Plantedkey", "7Qx2vLw9Zr4", "Plantedword", "8Hk3nTb6Yc5", "5Jd8", "3gs7", "2fp9"];

let t: TestDatabase;
let operator: BuiltPerson;
let colleague: BuiltPerson;
/** Every capability but `secrets`. */
let other: BuiltPerson;
let one: TestApp;
let two: TestApp;

const start = (env: Record<string, string> = {}) =>
  createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    VALKEY_URL,
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
    ...KEYS,
    RIKSBANK_API_KEY: ENV_KEY,
    NOTIFICATION_TOKEN_KEY: "n".repeat(32),
    ...env,
  });

beforeAll(async () => {
  t = await createTestDatabase();
  const s = createCoreServices(t.db);
  [operator, colleague, other] = [await buildPerson(s), await buildPerson(s), await buildPerson(s)];
  await addOperator(t, operator.id, { label: "Drift", capabilities: ["secrets"] });
  await addOperator(t, colleague.id, { label: "Kollega", capabilities: ["secrets"] });
  await addOperator(t, other.id, {
    label: "Annan",
    capabilities: [
      "support",
      "clubs",
      "messages",
      "billing",
      "operators",
      "maintenance",
      "forum",
      "features",
    ],
  });
  one = await start();
  two = await start();
});

afterAll(async () => {
  for (const app of [one, two]) await app?.close();
  await t?.drop();
});

beforeEach(async () => {
  await t.query(
    "admin",
    `DELETE FROM ops.secret_values; DELETE FROM ops.mail_trials; DELETE FROM ops.mail_switches;
     DELETE FROM ops.host_state; DELETE FROM ops.installation_secrets; DELETE FROM outbox.events;
     DELETE FROM graphile_worker._private_jobs`,
  );
  for (const app of [one, two]) await app.app.get<InstallationSecrets>(SECRETS).refresh();
});

interface Options {
  body?: unknown;
  person?: BuiltPerson;
  mfa?: boolean;
  app?: TestApp;
  authAgeSeconds?: number;
}
async function api(method: "GET" | "PUT" | "POST" | "DELETE", url: string, options: Options = {}) {
  const { body, person = operator, mfa = true, app = one, authAgeSeconds } = options;
  const token = await devToken(person.id, { mfa, ...(authAgeSeconds ? { authAgeSeconds } : {}) });
  const res = await app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1/ops/secrets${url}`,
      headers: { authorization: `Bearer ${token}` },
      ...(body ? { payload: body } : {}),
    });
  return { status: res.statusCode, body: res.body, json: res.json<OpsSecrets>() };
}
const valueIn = (app: TestApp, name: TypedSecret) =>
  app.app.get<InstallationSecrets>(SECRETS).get(name);
const mailIn = (app: TestApp) => {
  const mail = app.app.get<InstallationSecrets>(SECRETS).mail();
  return mail?.from === "console" ? mail.server.host : (mail?.from ?? null);
};
const waitFor = async (holds: () => boolean) => {
  const began = Date.now();
  while (!holds()) {
    if (Date.now() - began > 5_000) throw new Error("not in time");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};
const jobs = async (task: string) =>
  (
    await t.query<{ payload: Record<string, string>; max_attempts: number }>(
      "admin",
      `SELECT j.payload, j.max_attempts FROM graphile_worker._private_jobs j
       JOIN graphile_worker._private_tasks k ON k.id = j.task_id
       WHERE k.identifier = $1 ORDER BY j.id`,
      [task],
    )
  ).rows;

// --- The worker's part of a trial, as ops:mail_trial leaves it --------------------------

const CODE = "12345678";
async function sent(app: TestApp = one): Promise<void> {
  const trialId = (await jobs("ops:mail_trial")).at(-1)!.payload.trialId!;
  const hash = FieldEncryption.fromConfig(app.app.get<ApiConfig>(API_CONFIG)).blindIndex(
    ...mailTrialCodeInput(trialId, CODE),
  );
  await t.query(
    "admin",
    "UPDATE ops.mail_trials SET state = 'sent', code_hash = $2 WHERE id = $1",
    [trialId, hash],
  );
}

/** With a login service: the app itself has none, as in development. */
function withLogin(app: TestApp = one) {
  const config = app.app.get<ApiConfig>(API_CONFIG);
  const db = requireDatabase(app.app.get(DATABASE));
  const secrets = app.app.get<InstallationSecrets>(SECRETS);
  const encryption = FieldEncryption.fromConfig(config);
  const mail = new MailServerService(db, {
    secrets,
    encryption,
    keyring: keyringFrom(config),
    loginService: true,
    canWrite: true,
  });
  const list = new OpsSecretsService(db, { secrets, encryption, mail });
  const actor = { personId: operator.id, actorKind: "operator" as const };
  return {
    mail,
    actor,
    view: async () => (await list.list(actor)).mail,
    try: async (host?: string) => {
      await mail.try(actor, mailServer(host));
      await sent(app);
    },
    confirm: () => mail.confirm(actor, CODE),
  };
}
/** The host's update service looked `minutes` ago. */
const hostLooked = (minutes: number) =>
  t.query(
    "admin",
    `INSERT INTO ops.host_state (reported_at, on_hold, version)
     VALUES (now() - make_interval(mins => $1), false, 'v1.0.0')
     ON CONFLICT (one) DO UPDATE SET reported_at = excluded.reported_at`,
    [minutes],
  );
const switches = async () =>
  (
    await t.query<{ target: string; state: string }>(
      "admin",
      "SELECT target, state FROM ops.mail_switches ORDER BY id",
    )
  ).rows;

describe("who changes the installation's secrets", () => {
  it("is nobody without `secrets`, a second factor or a recent login", async () => {
    const requests = [
      ["PUT", "/RIKSBANK_API_KEY", { value: "a-made-up-key" }],
      ["DELETE", "/RIKSBANK_API_KEY", undefined],
      ["POST", "/mail/trial", mailServer()],
      ["POST", "/mail/confirm", { code: CODE }],
      ["POST", "/mail/restore", { to: "env" }],
    ] as const;
    for (const options of [{ person: other }, { mfa: false }]) {
      expect((await api("GET", "", options)).status).toBe(403);
      for (const [method, url, body] of requests) {
        expect((await api(method, url, { ...options, body })).status, url).toBe(403);
      }
    }
    for (const [method, url, body] of requests) {
      const late = await api(method, url, { body, authAgeSeconds: 3600 });
      expect([late.status, late.body]).toEqual([403, expect.stringContaining("reauthentication")]);
    }
    await api("PUT", "/RIKSBANK_API_KEY", { body: { value: PLANTED_KEY } });
    // Nor past the API, for an operator without it.
    const seen = await t.db.withActor(
      { personId: other.id, actorKind: "operator" },
      async (tx) =>
        (
          await tx.execute(sql`
            SELECT 1 FROM ops.secret_values UNION ALL SELECT 1 FROM ops.installation_secrets
            UNION ALL SELECT 1 FROM ops.mail_trials UNION ALL SELECT 1 FROM ops.mail_switches`)
        ).rows,
    );
    expect(seen).toEqual([]);
  });

  it("changes only what is typed in: not the server's own, nor what stays there", async () => {
    for (const name of ["ENCRYPTION_MASTER_KEYS", "DB_APP_PASSWORD", "MAIL_SERVER", "PATH"]) {
      expect((await api("PUT", `/${name}`, { body: { value: PLANTED_KEY } })).status).toBe(400);
    }
  });
});

describe("a key to a service outside", () => {
  it("counts at once here and in the other process, and `.env` again when it is taken back", async () => {
    const before = (await api("GET", "")).json;
    const untouched = { source: "env", changedAt: null, changedBy: null };
    expect(before.items.map((i) => [i.name, i.set])).toEqual([
      ["BILLING_CARD_SECRET_KEY", false],
      ["BILLING_CARD_WEBHOOK_SECRET", false],
      ["EXPO_ACCESS_TOKEN", false],
      ["RIKSBANK_API_KEY", true],
    ]);
    expect(before.items[3]).toMatchObject(untouched);
    expect(before.mail).toMatchObject({ set: true, env: true, blocked: null, ...untouched });
    expect(valueIn(two, "RIKSBANK_API_KEY")).toBe(ENV_KEY);

    const changed = await api("PUT", "/RIKSBANK_API_KEY", { body: { value: PLANTED_KEY } });
    expect(changed.json.items[3]).toMatchObject({
      set: true,
      source: "console",
      changedBy: "Drift",
    });
    expect(valueIn(one, "RIKSBANK_API_KEY")).toBe(PLANTED_KEY);
    await waitFor(() => valueIn(two, "RIKSBANK_API_KEY") === PLANTED_KEY);

    const back = await api("DELETE", "/RIKSBANK_API_KEY", { person: colleague });
    expect(back.json.items[3]).toMatchObject({ set: true, source: "env", changedBy: "Kollega" });
    expect(valueIn(one, "RIKSBANK_API_KEY")).toBe(ENV_KEY);
    await waitFor(() => valueIn(two, "RIKSBANK_API_KEY") === ENV_KEY);
    expect((await t.query("admin", "SELECT 1 FROM ops.secret_values")).rows).toEqual([]);

    const { rows } = await t.query<{ fields: string[] }>(
      "admin",
      `SELECT changed_fields AS fields FROM audit.events
       WHERE action = 'platform.secret.changed' ORDER BY id DESC LIMIT 2`,
    );
    expect(rows.map((r) => r.fields)).toEqual([
      ["RIKSBANK_API_KEY", "from:console", "to:env"],
      ["RIKSBANK_API_KEY", "from:env", "to:console"],
    ]);
    const { rows: events } = await t.query<{ payload: unknown }>(
      "admin",
      "SELECT payload FROM outbox.events WHERE type = 'ops.secret.changed' ORDER BY id",
    );
    expect(events.map((e) => e.payload)).toEqual([
      { name: "RIKSBANK_API_KEY", source: "console" },
      { name: "RIKSBANK_API_KEY", source: "env" },
    ]);
    // Back again is no change.
    await api("DELETE", "/RIKSBANK_API_KEY");
    expect((await t.query("admin", "SELECT 1 FROM outbox.events")).rows).toHaveLength(2);
  });

  it("is `.env`'s where it cannot be opened, with a warning that only names it", async () => {
    await api("PUT", "/RIKSBANK_API_KEY", { body: { value: PLANTED_KEY } });
    const otherKeys = await start({
      ENCRYPTION_MASTER_KEYS: `m1:${Buffer.alloc(32, 1).toString("base64")}`,
    });
    expect(valueIn(otherKeys, "RIKSBANK_API_KEY")).toBe(ENV_KEY);
    const warning = otherKeys.logs.find((l) => l.variable === "RIKSBANK_API_KEY");
    expect(warning).toMatchObject({ uses: "env", level: expect.anything() as unknown });
    expect(warning).not.toHaveProperty("err");
    await otherKeys.close();
    // And moved to another row it does not open: it is bound to where it was written.
    await t.query("admin", "UPDATE ops.secret_values SET id = $1", [uuidv7()]);
    const moved = await start();
    expect(valueIn(moved, "RIKSBANK_API_KEY")).toBe(ENV_KEY);
    await moved.close();
    // Without keys nothing can be typed in.
    const none = await start({ ENCRYPTION_MASTER_KEYS: "", BLIND_INDEX_KEY: "" }).catch(() => null);
    if (none) {
      expect((await api("GET", "", { app: none })).json).toMatchObject({
        storable: false,
        mail: { blocked: "encryption" },
      });
      await none.close();
    }
  });
});

describe("a new mail server", () => {
  it("counts once the code is entered by whoever asked, and the one before can be taken back", async () => {
    const tried = await api("POST", "/mail/trial", { body: mailServer() });
    expect(tried.status).toBe(200);
    expect(tried.json.mail).toMatchObject({
      source: "env",
      trial: { state: "sending", own: true, attemptsLeft: 5 },
    });
    expect((await jobs("ops:mail_trial"))[0]!.max_attempts).toBe(1);
    // Not before it is sent, not with a wrong code, and not by somebody else.
    expect((await api("POST", "/mail/confirm", { body: { code: CODE } })).body).toContain(
      "mail_trial_none",
    );
    await sent();
    const wrong = await api("POST", "/mail/confirm", { body: { code: "00000000" } });
    expect(wrong.body).toContain("mail_code_wrong");
    expect((await api("GET", "")).json.mail.trial).toMatchObject({ attemptsLeft: 4 });
    const colleagues = await api("POST", "/mail/confirm", {
      body: { code: CODE },
      person: colleague,
    });
    expect(colleagues.body).toContain("mail_trial_none");
    expect(mailIn(one)).toBe("env");

    const confirmed = await api("POST", "/mail/confirm", { body: { code: "1234 5678" } });
    expect(confirmed.json.mail).toMatchObject({
      source: "console",
      trial: null,
      previousUntil: null,
      change: null,
    });
    expect(mailIn(one)).toBe(mailServer().host);
    await waitFor(() => mailIn(two) === mailServer().host);

    // The next one: now there is one before it.
    await api("POST", "/mail/trial", { body: mailServer("second.example.org") });
    await sent();
    const second = await api("POST", "/mail/confirm", { body: { code: CODE } });
    const days = (Date.parse(second.json.mail.previousUntil!) - Date.now()) / (24 * 60 * 60 * 1000);
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.01);
    expect(mailIn(one)).toBe("second.example.org");
    expect(await jobs("ops:mail_notice")).toEqual([]);

    await api("POST", "/mail/restore", { body: { to: "previous" } });
    expect(mailIn(one)).toBe(mailServer().host);
    // The operators are told through the one that was left.
    expect((await jobs("ops:mail_notice")).at(-1)!.payload.via).toBe("previous");
    const env = await api("POST", "/mail/restore", { body: { to: "env" } });
    expect(env.json.mail).toMatchObject({
      source: "env",
      previousUntil: expect.any(String) as unknown,
    });
    expect(mailIn(one)).toBe("env");

    // After seven days there is nothing to go back to.
    await t.query(
      "admin",
      "UPDATE ops.secret_values SET expires_at = now() WHERE slot = 'previous'",
    );
    expect((await api("POST", "/mail/restore", { body: { to: "previous" } })).body).toContain(
      "mail_previous_gone",
    );
  });

  it("is over after five wrong codes, and what was typed in is deleted", async () => {
    await api("POST", "/mail/trial", { body: mailServer() });
    await sent();
    // At once as one after the other: every one is counted.
    const answers = await Promise.all(
      Array.from({ length: 8 }, () => api("POST", "/mail/confirm", { body: { code: "00000000" } })),
    );
    expect(answers.filter((a) => a.body.includes("mail_code_wrong"))).toHaveLength(4);
    expect(answers.filter((a) => a.body.includes("mail_code_used_up"))).toHaveLength(1);
    expect((await api("POST", "/mail/confirm", { body: { code: CODE } })).body).toContain(
      "mail_trial_none",
    );
    expect((await t.query("admin", "SELECT 1 FROM ops.secret_values")).rows).toEqual([]);
  });

  it("is not accepted too late, and can be tried six times an hour", async () => {
    await api("POST", "/mail/trial", { body: mailServer() });
    await sent();
    await t.query("admin", "UPDATE ops.mail_trials SET expires_at = now()");
    expect((await api("POST", "/mail/confirm", { body: { code: CODE } })).status).toBe(409);
    for (let i = 0; i < 5; i += 1) {
      expect((await api("POST", "/mail/trial", { body: mailServer() })).status).toBe(200);
    }
    const seventh = await api("POST", "/mail/trial", { body: mailServer(), person: colleague });
    expect([seventh.status, seventh.body]).toEqual([
      429,
      expect.stringContaining("mail_trial_limit"),
    ]);
    // Only the last one waits for a code, and only its settings are kept.
    expect((await t.query("admin", "SELECT 1 FROM ops.secret_values")).rows).toHaveLength(1);
  });

  it("has no address of a network here, and no other port", async () => {
    for (const change of [
      { host: "localhost" },
      { host: "127.0.0.1" },
      { host: "169.254.169.254" },
      { host: "postgres" },
      { port: 5432 },
      { port: 25 },
      { password: `${PLANTED_PASSWORD}\r\nRCPT TO:<x@example.org>` },
    ]) {
      const refused = await api("POST", "/mail/trial", { body: { ...mailServer(), ...change } });
      expect(refused.status).toBe(400);
      expect(PLANTED.filter((p) => refused.body.includes(p))).toEqual([]);
    }
  });
});

describe("where the login service has a copy", () => {
  it("is not changed without the host's service: nothing is tried, and the page says why", async () => {
    const l = withLogin();
    for (const silent of [null, 30]) {
      if (silent) await hostLooked(silent);
      expect((await l.view()).blocked).toBe("host");
      await expect(l.mail.try(l.actor, mailServer())).rejects.toThrow("mail_host_off");
      await expect(l.mail.restore(l.actor, "env")).rejects.toThrow("mail_host_off");
    }
    expect((await t.query("admin", "SELECT 1 FROM ops.secret_values")).rows).toEqual([]);
    await hostLooked(1);
    expect((await l.view()).blocked).toBeNull();
  });

  it("is asked for, and nothing counts or can be changed until the host has made it", async () => {
    await hostLooked(1);
    const l = withLogin();
    await l.try();
    await l.confirm();
    expect(await switches()).toEqual([{ target: "trial", state: "waiting" }]);
    expect(mailIn(one)).toBe("env");
    expect(await l.view()).toMatchObject({ source: "env", change: { state: "waiting" } });
    await expect(l.confirm()).rejects.toThrow("mail_switch_open");
    await expect(l.mail.try(l.actor, mailServer())).rejects.toThrow("mail_switch_open");
    // What was typed in is there for as long as the host may fetch it.
    const { rows } = await t.query(
      "admin",
      "SELECT 1 FROM ops.secret_values WHERE expires_at > now() + interval '1 hour'",
    );
    expect(rows).toHaveLength(1);

    for (const state of ["running", "undoing"]) {
      await t.query("admin", "UPDATE ops.mail_switches SET state = $1", [state]);
      expect((await l.view()).change).toEqual({ state, failure: null });
      await expect(l.confirm()).rejects.toThrow("mail_switch_open");
    }
    await t.query("admin", "UPDATE ops.mail_switches SET state = 'changed'");
    expect((await l.view()).change).toBeNull();
  });

  it("can be asked for again when it was not made, with the same code", async () => {
    await hostLooked(1);
    const l = withLogin();
    await l.try();
    await l.confirm();
    await t.query(
      "admin",
      "UPDATE ops.mail_switches SET state = 'undone', failure = 'login_service'",
    );
    expect((await l.view()).change).toEqual({ state: "failed", failure: "login_service" });
    await l.confirm();
    // Nobody fetched this one within the hour.
    await t.query(
      "admin",
      "UPDATE ops.mail_switches SET created_at = now() - interval '61 minutes' WHERE state = 'waiting'",
    );
    expect((await l.view()).change).toEqual({ state: "failed", failure: "expired" });
    await l.confirm();
    expect((await switches()).map((s) => s.state)).toEqual(["undone", "undone", "waiting"]);
  });
});

describe("nothing of a value", () => {
  it("is in an answer, a log, the database or its history", async () => {
    const answers: string[] = [];
    const call = async (...args: Parameters<typeof api>) => {
      const res = await api(...args);
      answers.push(res.body);
      return res;
    };
    await call("PUT", "/RIKSBANK_API_KEY", { body: { value: PLANTED_KEY } });
    await call("PUT", "/EXPO_ACCESS_TOKEN", { body: { value: PLANTED_KEY } });
    await call("PUT", "/EXPO_ACCESS_TOKEN", { body: { value: `${PLANTED_KEY}-2` } });
    await call("DELETE", "/EXPO_ACCESS_TOKEN");
    // What is refused is not repeated either.
    await call("PUT", "/EXPO_ACCESS_TOKEN", { body: { value: `${PLANTED_KEY} å` } });
    await call("PUT", "/EXPO_ACCESS_TOKEN", { body: { value: PLANTED_KEY, [PLANTED_KEY]: 1 } });
    await call("PUT", "/EXPO_ACCESS_TOKEN", { body: { wrong: PLANTED_KEY } });
    await call("POST", "/mail/trial", { body: { ...mailServer(), port: 1 } });
    await hostLooked(1);
    const l = withLogin();
    await l.try();
    await l.confirm();
    await t.query("admin", "UPDATE ops.mail_switches SET state = 'undone', failure = 'other'");
    answers.push(JSON.stringify(await l.view()));
    // And changed at once, where there is no login service.
    for (const host of ["planted-host-3gs7.example.org", "planted-host-3gs7.example.net"]) {
      await call("POST", "/mail/trial", { body: mailServer(host) });
      await sent();
      await call("POST", "/mail/confirm", { body: { code: CODE } });
    }
    await call("POST", "/mail/trial", { body: mailServer() });
    await call("GET", "");

    const found = (text: string) => PLANTED.filter((p) => text.includes(p));
    expect(found(answers.join("\n"))).toEqual([]);
    expect(found(one.rawLogs() + two.rawLogs())).toEqual([]);

    // Every table there is, the history's and the queue's too, as text.
    const { rows: tables } = await t.query<{ name: string }>(
      "admin",
      `SELECT format('%I.%I', n.nspname, c.relname) AS name FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE c.relkind IN ('r', 'm') AND n.nspname NOT IN ('pg_catalog', 'information_schema')
         AND n.nspname NOT LIKE 'pg_toast%'`,
    );
    expect(tables.length).toBeGreaterThan(200);
    const { rows: sealed } = await t.query<{ sealed: string }>(
      "admin",
      "SELECT sealed FROM ops.secret_values",
    );
    expect(sealed.length).toBeGreaterThanOrEqual(3);
    const hits: string[] = [];
    for (const { name } of tables) {
      const { rows } = await t.query<{ n: number }>(
        "admin",
        `SELECT count(*)::int AS n FROM ${name} x WHERE x::text ~* $1`,
        [PLANTED.join("|")],
      );
      if (rows[0]!.n > 0) hits.push(name);
      // What is stored is encrypted, and only where it is used: not in the history.
      if (name === "ops.secret_values") continue;
      for (const value of sealed) {
        const copy = await t.query<{ n: number }>(
          "admin",
          `SELECT count(*)::int AS n FROM ${name} x WHERE position($1 in x::text) > 0`,
          [value.sealed.slice(0, 120)],
        );
        if (copy.rows[0]!.n > 0) hits.push(`${name} (encrypted)`);
      }
    }
    expect(hits).toEqual([]);
    const { rows: history } = await t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM history.record_changes WHERE table_name LIKE '%secret_values%'",
    );
    expect(history[0]!.n).toBe(0);

    // And the search itself works: it finds what is planted in the clear.
    await t.query("admin", "UPDATE ops.mail_switches SET login_before = $1", [PLANTED_KEY]);
    const { rows: check } = await t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM ops.mail_switches x WHERE x::text ~* $1",
      [PLANTED.join("|")],
    );
    expect(check[0]!.n).toBeGreaterThan(0);
  }, 120_000);

  it("is opened with the name it was stored under only", () => {
    expect(secretAad("RIKSBANK_API_KEY", "1")).not.toBe(secretAad("EXPO_ACCESS_TOKEN", "1"));
  });
});
