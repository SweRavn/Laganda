// SPDX-License-Identifier: AGPL-3.0-only
// The mail server that operators changed in the console (P3.47, ADR 0108), made
// to count for the login service and for the apps, or for neither. Run on the
// server by its update service (scripts/server-updates.sh, `auth:mail` in the
// tools image), which has the right to change the login service that the API
// does not have. Takes no argument: what to do is in ops.mail_switches, and the
// settings are opened here and go to the login service only.
//
// Two systems cannot be changed in one transaction. A change is written down as
// `running` first, then the login service is changed, and then ours in the
// transaction that makes it `changed`. One that is found `running` was
// interrupted, and is taken back.
import { createDatabase, type Database, mailServer, type Tx } from "@laganda/db";
import type { Keyring } from "@laganda/server-kit/crypto";
import {
  keyringFrom,
  type MailSource,
  openSealedValue,
  parseMailServer,
  secretsFromEnv,
} from "@laganda/server-kit/installation-secrets";
import { LoginMail, LoginMailError, type LoginMailServer } from "@laganda/server-kit/login-mail";
import { resolvePublicAddress } from "@laganda/server-kit/safe-fetch";
import type { MailSwitchFailure } from "@laganda/shared";
import { PRODUCT_NAME } from "@laganda/shared/product-name";

export interface MailChangeDeps {
  db: Database;
  login: LoginMail;
  keyring: Keyring | null;
  /** `.env`'s mail server. */
  env: MailSource | null;
  /** Tests. */
  resolve?: typeof resolvePublicAddress;
}

export type MailChangeResult = "nothing" | "changed" | "tidied" | "taken_back";

/** Why it is not made, as the console tells it. */
class Refused extends Error {
  readonly failure: MailSwitchFailure;

  constructor(failure: MailSwitchFailure) {
    super(failure);
    this.failure = failure;
  }
}

/** Does what there is to do. Throws when the database or the login service does not answer: then it is run again. */
export async function changeMailServer(deps: MailChangeDeps): Promise<MailChangeResult> {
  const { db, login } = deps;
  const system = <T>(work: (tx: Tx) => Promise<T>) => db.withSystem("host:mail_server", {}, work);
  const found = await system(mailServer.nextSwitch);
  if (!found) return "nothing";
  const { id, target } = found;

  const tidy = async () => {
    await login.tidy();
    await system((tx) => mailServer.advance(tx, id, ["changed"], "done"));
  };
  /** Ours first, so that nobody finishes it meanwhile; then the login service. Can be done again. */
  const undo = async (before: string | null, failure: MailSwitchFailure) => {
    const mine = await system((tx) =>
      mailServer.advance(tx, id, ["running", "undoing"], "undoing", failure),
    );
    // Made after all: the answer to our commit was lost.
    if (!mine) return;
    await login.undo(id, before);
    await system((tx) => mailServer.advance(tx, id, ["undoing"], "undone"));
  };

  if (found.state === "changed") {
    await tidy();
    return "tidied";
  }
  if (found.state !== "waiting") {
    await undo(found.loginBefore, "interrupted");
    return "taken_back";
  }

  // Asked before anything is written: one that does not answer now is asked again in a minute.
  const before = await login.active();
  if (!(await system((tx) => mailServer.claim(tx, id, before)))) return "nothing";
  try {
    if (target !== "env") {
      const sealed = await system((tx) => mailServer.sealedMail(tx, target));
      await login.use(id, await typedServer(deps, sealed));
    } else if (!(await login.useEnv())) {
      await login.use(id, envServer(deps.env));
    }
    // As the operator who asked, who must still be allowed to.
    await db.withActor(
      { actorKind: "operator", personId: found.personId, requestId: `host:mail_server:${id}` },
      async (tx) => {
        await mailServer.lock(tx);
        if (!(await mailServer.advance(tx, id, ["running"], "changed"))) throw new Refused("other");
        await mailServer.apply(tx, target, deps.env !== null);
      },
    );
  } catch (error) {
    const failure =
      error instanceof Refused
        ? error.failure
        : error instanceof LoginMailError
          ? "login_service"
          : "other";
    await undo(before, failure);
    return "taken_back";
  }
  // Both are made. A login service that keeps a password nobody uses is asked again in a minute.
  await tidy().catch(() => undefined);
  return "changed";
}

async function typedServer(
  deps: MailChangeDeps,
  sealed: Awaited<ReturnType<typeof mailServer.sealedMail>>,
): Promise<LoginMailServer> {
  if (!sealed) throw new Refused("other");
  let server: LoginMailServer;
  try {
    server = { ...parseMailServer(openSealedValue(deps.keyring, sealed)), tls: true };
  } catch {
    // Not the error: it is about what is in the value.
    throw new Refused("other");
  }
  // The login service looks the name up itself: at least it is public now.
  await (deps.resolve ?? resolvePublicAddress)(server.host).catch(() => {
    throw new Refused("address");
  });
  return server;
}

/** `.env`'s server for the login service, where auth:configure has not made one. */
function envServer(mail: MailSource | null): LoginMailServer {
  if (mail?.from !== "env" || !mail.sender || !URL.canParse(mail.url)) throw new Refused("other");
  const url = new URL(mail.url);
  const user = decodeURIComponent(url.username);
  return {
    host: url.hostname,
    port: Number(url.port) || (url.protocol === "smtps:" ? 465 : 587),
    user,
    password: decodeURIComponent(url.password),
    from: mail.sender,
    tls: url.protocol === "smtps:" || user !== "",
  };
}

/** With the installation's settings, as the update service runs it. */
export async function changeMailServerOf(
  env: ReadonlyMap<string, string>,
  required: (name: string) => string,
): Promise<MailChangeResult> {
  const variables = Object.fromEntries(env);
  const db = createDatabase({
    url: required("DATABASE_URL"),
    max: 1,
    applicationName: "laganda-mail-server",
  });
  try {
    return await changeMailServer({
      db,
      login: new LoginMail({
        baseUrl: required("ZITADEL_URL"),
        token: required("ZITADEL_PAT"),
        senderName: env.get("PRODUCT_NAME") || PRODUCT_NAME,
      }),
      keyring: keyringFrom(variables),
      env: secretsFromEnv(variables).mail,
    });
  } finally {
    await db.close();
  }
}
