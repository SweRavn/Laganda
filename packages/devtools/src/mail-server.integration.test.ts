// SPDX-License-Identifier: AGPL-3.0-only
// A mail server changed in the console (P3.47, ADR 0108), as the host's service
// makes it: for the login service and for the apps, or for neither, wherever it
// stops; only as the operator who asked; and without a word of the settings.
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { dataKeyStore, mailServer } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { encryptField } from "@laganda/server-kit/crypto";
import { keyringFrom, secretAad } from "@laganda/server-kit/installation-secrets";
import { LoginMail } from "@laganda/server-kit/login-mail";
import { MAIL_SECRET, type MailServer, uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { changeMailServer, type MailChangeDeps } from "./mail-server.ts";

const keyring = keyringFrom({
  ENCRYPTION_MASTER_KEYS: `m1:${Buffer.alloc(32, 7).toString("base64")}`,
  BLIND_INDEX_KEY: Buffer.alloc(32, 9).toString("base64"),
})!;
const typed = (host: string): MailServer => ({
  host,
  port: 587,
  user: "planted-user",
  password: "planted-password",
  from: "club@example.org",
});

let t: TestDatabase;
let operator: string;

// --- A login service ------------------------------------------------------------------

interface Config {
  id: string;
  description: string;
  state: string;
  password?: string;
  host?: string;
}
const zitadel = {
  configs: [] as Config[],
  /** Requests that fail, as `METHOD /path` with a prefix. */
  failing: [] as string[],
  /** Called before a request is answered: what happens meanwhile. */
  during: null as null | ((request: string) => Promise<void> | void),
  requests: [] as string[],
  next: 100,
};
const inUse = () => zitadel.configs.filter((c) => c.state === "SMTP_CONFIG_ACTIVE");
const bodyOf = async (req: IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString() || "{}") as Record<string, string>;
};
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  t = await createTestDatabase();
  operator = uuidv7();
  await t.query(
    "admin",
    "INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Test', 'Test')",
    [operator],
  );
  server = createServer((req, res) => {
    void (async () => {
      const body = await bodyOf(req);
      const request = `${req.method} ${req.url}`;
      zitadel.requests.push(request);
      await zitadel.during?.(request);
      const answer = (status: number, value: unknown) =>
        res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      if (zitadel.failing.some((f) => request.startsWith(f))) {
        // As a careless one would: the request in its answer.
        return answer(500, { message: `failed: ${JSON.stringify(body)}` });
      }
      const id = /\/admin\/v1\/smtp\/([^/]+)/.exec(request)?.[1];
      if (request.endsWith("/smtp/_search")) {
        return answer(200, { result: zitadel.configs.map(({ password: _password, ...c }) => c) });
      }
      if (request === "POST /admin/v1/smtp") {
        const made = { ...body, id: String(zitadel.next++), state: "SMTP_CONFIG_INACTIVE" };
        zitadel.configs.push(made as unknown as Config);
        return answer(200, { id: made.id });
      }
      if (request.endsWith("/_activate")) {
        for (const c of zitadel.configs) {
          c.state = c.id === id ? "SMTP_CONFIG_ACTIVE" : "SMTP_CONFIG_INACTIVE";
        }
        return answer(200, {});
      }
      if (req.method === "DELETE") {
        zitadel.configs = zitadel.configs.filter((c) => c.id !== id);
        return answer(200, {});
      }
      return answer(404, {});
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server?.close();
  await t?.drop();
});

beforeEach(async () => {
  await t.query(
    "admin",
    `DELETE FROM ops.secret_values; DELETE FROM ops.mail_trials; DELETE FROM ops.mail_switches;
     DELETE FROM ops.installation_secrets; DELETE FROM outbox.events;
     DELETE FROM public.platform_operator_capabilities; DELETE FROM public.platform_operators;
     DELETE FROM graphile_worker._private_jobs`,
  );
  await addOperator(t, operator, { label: "Drift", capabilities: ["secrets"] });
  Object.assign(zitadel, {
    configs: [
      { id: "1", description: "auth:configure abc", state: "SMTP_CONFIG_ACTIVE" },
    ] satisfies Config[],
    failing: [],
    during: null,
    requests: [],
  });
});

const run = (change: Partial<MailChangeDeps> = {}) =>
  changeMailServer({
    db: t.db,
    login: new LoginMail({ baseUrl, token: "x", senderName: "Klubben" }),
    keyring,
    env: { from: "env", url: "smtp://mail.test:1025", sender: "noreply@example.org" },
    resolve: () => Promise.resolve({ address: "192.0.2.1", family: 4 }),
    ...change,
  });
const ask = (target: mailServer.MailTarget) =>
  t.db.withActor({ actorKind: "operator", personId: operator }, (tx) =>
    mailServer.askHost(tx, target),
  );

async function store(host: string) {
  const id = uuidv7();
  const sealed = await t.db.withSystem("test", {}, async (tx) => {
    let key: Buffer | undefined;
    const data = await dataKeyStore.getOrCreateActive(tx, null, (keyId) => {
      const made = keyring.generateDataKey(keyId);
      key = made.key;
      return made.wrapped;
    });
    key ??= keyring.unwrapDataKey(data.id, data.wrappedKey);
    return encryptField(key, data.id, JSON.stringify(typed(host)), secretAad(MAIL_SECRET, id));
  });
  await t.query(
    "admin",
    `WITH v AS (
       INSERT INTO ops.secret_values (id, name, slot, sealed, expires_at)
       VALUES ($1, 'MAIL_SERVER', 'trial', $2, now() + interval '10 minutes'))
     INSERT INTO ops.mail_trials (person_id, value_id, state, code_hash, expires_at)
     VALUES ($3, $1, 'sent', 'x', now() + interval '10 minutes')`,
    [id, sealed, operator],
  );
}
const tryAndAsk = async (host = "new.example.org") => {
  await store(host);
  await ask("trial");
};
const last = async () =>
  (
    await t.query<{ state: string; failure: string | null }>(
      "admin",
      "SELECT state, failure FROM ops.mail_switches ORDER BY id DESC LIMIT 1",
    )
  ).rows[0];
const slots = async () =>
  (
    await t.query<{ slot: string }>("admin", "SELECT slot FROM ops.secret_values ORDER BY slot")
  ).rows.map((r) => r.slot);
const source = async () =>
  (await t.query<{ source: string }>("admin", "SELECT source FROM ops.installation_secrets"))
    .rows[0]?.source ?? "env";
const hostHasWork = async () =>
  (await t.query<{ yes: boolean }>("admin", "SELECT ops.host_mail() AS yes")).rows[0]!.yes;

const expectUntouched = async () => {
  expect(zitadel.configs.map((c) => [c.id, c.state])).toEqual([["1", "SMTP_CONFIG_ACTIVE"]]);
  expect([await source(), await slots()]).toEqual(["env", ["trial"]]);
};

describe("a change of mail server", () => {
  it("is made for the login service and for the apps, and can be made back", async () => {
    expect([await hostHasWork(), await run()]).toEqual([false, "nothing"]);
    await tryAndAsk();
    expect(await hostHasWork()).toBe(true);
    expect(await run()).toBe("changed");
    expect(inUse()).toMatchObject([
      { host: "new.example.org:587", password: "planted-password", tls: true },
    ]);
    expect([await source(), await slots(), await last()]).toEqual([
      "console",
      ["current"],
      { state: "done", failure: null },
    ]);
    expect([await hostHasWork(), await run()]).toEqual([false, "nothing"]);
    // It is the operator who has done it.
    const { rows } = await t.query<{ actor: string; fields: string[] }>(
      "admin",
      `SELECT actor_person_id AS actor, changed_fields AS fields FROM audit.events
       WHERE action = 'platform.mail_server.changed' ORDER BY id DESC LIMIT 1`,
    );
    expect(rows).toEqual([{ actor: operator, fields: ["from:env", "to:console"] }]);

    const first = inUse()[0]!.id;
    await tryAndAsk("second.example.org");
    expect(await run()).toBe("changed");
    // The one that is not used any longer is gone from the login service, with its password.
    expect(zitadel.configs.map((c) => c.id)).toEqual(["1", inUse()[0]!.id]);
    expect(inUse()[0]!.id).not.toBe(first);
    await ask("previous");
    await run();
    expect(inUse()).toMatchObject([{ host: "new.example.org:587" }]);
    // `.env`'s is the one that `pnpm auth:configure` made, or else it is made from SMTP_URL.
    await ask("env");
    await run();
    expect([inUse()[0]!.id, zitadel.configs.length, await source()]).toEqual(["1", 1, "env"]);
    await ask("previous");
    await run();
    zitadel.configs = zitadel.configs.filter((c) => c.id !== "1");
    await ask("env");
    await run();
    expect(zitadel.configs).toMatchObject([{ host: "mail.test:1025", tls: false }]);
  });

  it.each([
    ["has nothing yet", (r: string) => r === "POST /admin/v1/smtp"],
    ["has the new one", (r: string) => r.endsWith("/_activate")],
  ])("leaves both as they were when the login service fails and %s", async (_when, fails) => {
    await tryAndAsk();
    zitadel.during = (r) => {
      zitadel.failing = fails(r) && !r.includes("/1/") ? [r] : [];
    };
    expect(await run()).toBe("taken_back");
    await expectUntouched();
    expect(await last()).toEqual({ state: "undone", failure: "login_service" });
    // What was typed in lives no longer than its trial.
    const { rows } = await t.query(
      "admin",
      "SELECT 1 FROM ops.secret_values WHERE expires_at > now() + interval '11 minutes'",
    );
    expect(rows).toEqual([]);
    zitadel.during = null;
    zitadel.failing = [];
    await ask("trial");
    expect(await run()).toBe("changed");
  });

  it("waits while the login service does not answer, for an hour", async () => {
    await tryAndAsk();
    zitadel.failing = ["POST /admin"];
    await expect(run()).rejects.toThrow();
    expect(await last()).toEqual({ state: "waiting", failure: null });
    await t.query(
      "admin",
      "UPDATE ops.mail_switches SET created_at = now() - interval '61 minutes'",
    );
    zitadel.failing = [];
    // Also when the host's function has not been asked since.
    expect(await run()).toBe("nothing");
    expect(await hostHasWork()).toBe(false);
    expect(await last()).toEqual({ state: "undone", failure: "expired" });
    await expectUntouched();
  });

  it("that was interrupted is taken back the next time, and again until it works", async () => {
    await tryAndAsk();
    // As if the machine stopped when the login service had been changed.
    const { rows } = await t.query<{ id: string }>(
      "admin",
      "UPDATE ops.mail_switches SET state = 'running', login_before = '1' RETURNING id",
    );
    await new LoginMail({ baseUrl, token: "x", senderName: "K" }).use(rows[0]!.id, {
      ...typed("new.example.org"),
      tls: true,
    });
    expect(inUse()[0]!.id).not.toBe("1");
    zitadel.failing = ["POST /admin"];
    await expect(run()).rejects.toThrow();
    expect(await last()).toEqual({ state: "undoing", failure: "interrupted" });
    zitadel.failing = [];
    expect(await run()).toBe("taken_back");
    await expectUntouched();
    expect(await last()).toEqual({ state: "undone", failure: "interrupted" });
  });

  it("is not finished when somebody else has given it up meanwhile", async () => {
    await tryAndAsk();
    zitadel.during = async (r) => {
      if (!r.endsWith("/_activate")) return;
      zitadel.during = null;
      await t.query("admin", "UPDATE ops.mail_switches SET state = 'undoing'");
    };
    expect(await run()).toBe("taken_back");
    await expectUntouched();
  });

  it("is not made for somebody who may no longer make it", async () => {
    await tryAndAsk();
    await t.query(
      "admin",
      "DELETE FROM public.platform_operator_capabilities WHERE capability = 'secrets'",
    );
    expect(await run()).toBe("taken_back");
    await expectUntouched();
    expect(await last()).toEqual({ state: "undone", failure: "other" });
  });

  it("is not made to an address on a network here, or with settings that do not open", async () => {
    await tryAndAsk();
    expect(await run({ resolve: () => Promise.reject(new Error("private")) })).toBe("taken_back");
    expect(await last()).toEqual({ state: "undone", failure: "address" });
    await ask("trial");
    expect(await run({ keyring: null })).toBe("taken_back");
    expect(await last()).toEqual({ state: "undone", failure: "other" });
    await expectUntouched();
    expect(zitadel.requests).not.toContain("POST /admin/v1/smtp");
  });

  it("is made although the login service keeps the old one, which goes later", async () => {
    await tryAndAsk();
    await run();
    await tryAndAsk("second.example.org");
    zitadel.failing = ["DELETE /admin"];
    expect(await run()).toBe("changed");
    expect([(await last())!.state, zitadel.configs.length]).toEqual(["changed", 3]);
    expect(await hostHasWork()).toBe(true);
    zitadel.failing = [];
    expect(await run()).toBe("tidied");
    expect([(await last())!.state, zitadel.configs.length]).toEqual(["done", 2]);
  });

  it("says nothing of the settings when it fails", async () => {
    await tryAndAsk();
    zitadel.during = (r) => {
      // The login service repeats them in its answer, and does not take it back either.
      if (r === "POST /admin/v1/smtp") zitadel.failing = ["POST /admin"];
    };
    const error = await run().catch((e: unknown) => e as Error);
    expect(error).toBeInstanceOf(Error);
    expect(`${(error as Error).message} ${(error as Error).stack}`).not.toContain("planted");
  });
});
