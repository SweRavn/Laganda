// SPDX-License-Identifier: AGPL-3.0-only
// The mail server, changed in the console (P3.47, ADR 0108): it is tried with a
// code to the operator who asks, and then counts for the apps and for the login
// service, or for neither.
//
// Two systems cannot be changed in one transaction, so a change is written down
// first (`started`), then the login service is changed, and then ours in the
// transaction that makes it `done`. Whatever does not get that far is taken
// back: at once here, or within minutes by ops:mail_switch_recover, which is
// queued together with `started` and so is there even if this process dies.
// Whoever changes `started` first decides: a change is never both.
import { timingSafeEqual } from "node:crypto";

import {
  type ActorContext,
  audit,
  type Database,
  operatorActions,
  outbox,
  type Tx,
} from "@laganda/db";
import type { Keyring } from "@laganda/server-kit/crypto";
import {
  type InstallationSecrets,
  type MailSource,
  openSealedValue,
  parseMailServer,
  secretAad,
} from "@laganda/server-kit/installation-secrets";
import { resolvePublicAddress } from "@laganda/server-kit/safe-fetch";
import {
  MAIL_PREVIOUS_DAYS,
  MAIL_SECRET,
  MAIL_TRIAL_ATTEMPTS,
  MAIL_TRIAL_MINUTES,
  MAIL_TRIALS_PER_HOUR,
  type MailBlock,
  type MailServer,
  mailTrialCodeInput,
  type OpsMail,
  uuidv7,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { type LoginMail, LoginMailError, type LoginMailServer } from "./login-mail.ts";
import * as repo from "./ops-secrets.repository.ts";

/** Longer than a request and its calls to the login service can take. */
const RECOVER_AFTER_SECONDS = 120;

type Target = "trial" | "previous" | "env";

export interface MailServerDeps {
  secrets: InstallationSecrets;
  encryption: FieldEncryption;
  keyring: Keyring | null;
  /** Null without a login service (DEV_AUTH): only ours is changed. */
  login: LoginMail | null;
  /** NOTIFICATION_TOKEN_KEY: no email can be made without it. */
  canWrite: boolean;
  /** MAIL_FROM_ADDRESS, for the login service's copy of `.env`'s server. */
  sender: string | undefined;
  logger: { warn(fields: object, message: string): void };
  /** Tests. */
  resolve?: typeof resolvePublicAddress;
}

const sameHash = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export class MailServerService {
  private readonly db: Database;
  private readonly deps: MailServerDeps;

  constructor(db: Database, deps: MailServerDeps) {
    this.db = db;
    this.deps = deps;
  }

  /** Why it cannot be changed here, or null (also when the login service does not answer just now). */
  async blocked(): Promise<MailBlock | null> {
    if (!this.deps.encryption.available) return "encryption";
    if (!this.deps.canWrite) return "key";
    return (await this.deps.login?.access()) === "forbidden" ? "login_service" : null;
  }

  trialView(trial: repo.TrialRow): NonNullable<OpsMail["trial"]> {
    return {
      state: trial.state,
      failure: trial.failure,
      own: trial.own,
      expiresAt: trial.expiresAt,
      attemptsLeft: Math.max(0, MAIL_TRIAL_ATTEMPTS - trial.attempts),
    };
  }

  /** Keeps what was typed in and has the worker send a code through it. */
  async try(operator: ActorContext, server: MailServer): Promise<void> {
    await this.mayChange();
    await this.db.withActor(operator, async (tx) => {
      await repo.lock(tx);
      if ((await repo.mailStatus(tx)).settling) throw new DomainError("mail_switch_open");
      if ((await repo.recentTrials(tx)) >= MAIL_TRIALS_PER_HOUR) {
        throw new DomainError("mail_trial_limit");
      }
      const [id, trialId] = [uuidv7(), uuidv7()];
      const sealed = await this.deps.encryption.encrypt(
        tx,
        null,
        JSON.stringify(server),
        secretAad(MAIL_SECRET, id),
      );
      const minutes = MAIL_TRIAL_MINUTES;
      await repo.putValue(tx, { id, name: MAIL_SECRET, slot: "trial", sealed, minutes });
      await repo.addTrial(tx, { id: trialId, valueId: id, minutes });
      const tried = {
        action: "platform.mail_server.tried",
        resourceType: "mail_server",
        resourceId: trialId,
      } as const;
      await audit.record(tx, tried);
      await operatorActions.record(tx, { ...tried, reason: null });
    });
  }

  /** The code in the trial message: the new server counts. */
  confirm(operator: ActorContext, code: string): Promise<void> {
    return this.switchTo(operator, "trial", async (tx) => {
      const { trial } = await repo.mailStatus(tx);
      if (!trial || trial.state !== "sent" || !trial.own || !trial.codeHash) {
        return new DomainError("mail_trial_none");
      }
      const given = this.deps.encryption.blindIndex(...mailTrialCodeInput(trial.id, code));
      if (sameHash(given, trial.codeHash)) return null;
      // Returned and not thrown: the attempt has to be counted.
      const over = trial.attempts + 1 >= MAIL_TRIAL_ATTEMPTS;
      await repo.wrongCode(tx, trial.id, over);
      return new DomainError(over ? "mail_code_used_up" : "mail_code_wrong");
    });
  }

  /** Back to the settings before the last change, or to `.env`: both have worked, so neither is tried. */
  restore(operator: ActorContext, to: "previous" | "env"): Promise<void> {
    if (to === "env" && !this.deps.secrets.env.mail) throw new DomainError("mail_env_missing");
    return this.switchTo(operator, to, () => Promise.resolve(null));
  }

  /**
   * The job queued with every change. One that was not finished is taken back,
   * and the login service keeps no settings that are no longer used. It runs
   * again until the database and the login service have both answered.
   */
  async recover(switchId: string): Promise<void> {
    const found = await this.system((tx) => repo.findSwitch(tx, switchId));
    if (found?.state === "started" || found?.state === "undoing") {
      this.deps.logger.warn(
        { switchId },
        "a change of mail server was interrupted; taking it back",
      );
      await this.undo(switchId, found.loginBefore);
    } else if (found?.state === "done") {
      await this.deps.login?.tidy();
    }
  }

  private system<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.withSystem("ops:mail_switch", {}, work);
  }

  private async mayChange(): Promise<void> {
    const { encryption, canWrite, login } = this.deps;
    if (!encryption.available) throw new DomainError("encryption_unavailable");
    if (!canWrite) throw new DomainError("mail_key_missing");
    const access = await login?.access();
    if (access === "forbidden") throw new DomainError("mail_login_service_forbidden");
    if (access === "unavailable") throw new DomainError("mail_login_service_failed");
  }

  private async switchTo(
    operator: ActorContext,
    target: Target,
    /** In the first transaction; an error it returns is thrown once that is committed. */
    check: (tx: Tx) => Promise<DomainError | null>,
  ): Promise<void> {
    await this.mayChange();
    const { login, secrets } = this.deps;
    const loginBefore = login ? await login.active().catch(loginFailed) : null;
    const id = uuidv7();

    const begun = await this.db.withActor(operator, async (tx) => {
      await repo.lock(tx);
      if ((await repo.mailStatus(tx)).settling) return new DomainError("mail_switch_open");
      const refused = await check(tx);
      if (refused) return refused;
      if (target === "env") {
        if ((await repo.sourceOf(tx, MAIL_SECRET)) === "env") return "nothing" as const;
      }
      const sealed = target === "env" ? null : await repo.sealedMail(tx, target);
      if (target !== "env" && !sealed) {
        return new DomainError(target === "trial" ? "mail_trial_none" : "mail_previous_gone");
      }
      let server: MailServer | null;
      try {
        server = sealed ? parseMailServer(openSealedValue(this.deps.keyring, sealed)) : null;
      } catch {
        return new DomainError("encryption_unavailable");
      }
      await repo.startSwitch(tx, {
        id,
        target,
        loginBefore,
        recoverAfterSeconds: RECOVER_AFTER_SECONDS,
      });
      return { server };
    });
    if (begun === "nothing") return;
    if (begun instanceof DomainError) throw begun;

    try {
      if (login) await this.changeLogin(login, id, begun.server);
      await this.db.withActor(operator, (tx) => this.finish(tx, id, target));
    } catch (error) {
      // If this does not work either, the job does it.
      await this.undo(id, loginBefore).catch(() =>
        this.deps.logger.warn({ switchId: id }, "could not take back a change of mail server yet"),
      );
      if (error instanceof LoginMailError) loginFailed(error);
      throw error;
    }
    await secrets.changed();
    // The login service keeps no password it does not use; the job tries again.
    await login?.tidy().catch(() => undefined);
  }

  private async changeLogin(login: LoginMail, id: string, server: MailServer | null) {
    if (server) {
      // The login service looks the name up itself: at least it is public now.
      await (this.deps.resolve ?? resolvePublicAddress)(server.host).catch(() => {
        throw new LoginMailError("unavailable");
      });
      await login.use(id, { ...server, tls: true });
      return;
    }
    if (await login.useEnv()) return;
    await login.use(id, envServer(this.deps.secrets.env.mail, this.deps.sender));
  }

  private async finish(tx: Tx, id: string, target: Target): Promise<void> {
    await repo.lock(tx);
    if (!(await repo.endSwitch(tx, id, ["started"], "done"))) {
      throw new DomainError("mail_login_service_failed");
    }
    const from = await repo.sourceOf(tx, MAIL_SECRET);
    await repo.moveMail(tx, target, MAIL_PREVIOUS_DAYS);
    const to = target === "env" ? "env" : "console";
    if (target === "trial") await repo.trialUsed(tx);
    // Before a trial's server counts they have been told through the old one (ops:mail_trial).
    else if (from === "console" || this.deps.secrets.env.mail) {
      await repo.tellThroughOld(tx, id, from === "console" ? "previous" : "env");
    }
    const changed = {
      action: "platform.mail_server.changed",
      resourceType: "mail_server",
      resourceId: await repo.saveSource(tx, MAIL_SECRET, to),
    } as const;
    await audit.record(tx, {
      ...changed,
      changedFields: [`from:${from}`, `to:${target === "previous" ? "previous" : to}`],
    });
    await operatorActions.record(tx, { ...changed, reason: null });
    await outbox.publish(tx, "ops.secret.changed", { name: MAIL_SECRET, source: to });
  }

  /** Ours first, so that nobody finishes it meanwhile; then the login service. Can be done again. */
  private async undo(switchId: string, loginBefore: string | null): Promise<void> {
    const mine = await this.system((tx) =>
      repo.endSwitch(tx, switchId, ["started", "undoing"], "undoing"),
    );
    // Done after all: the answer to our commit was lost.
    if (!mine) return;
    await this.deps.login?.undo(switchId, loginBefore);
    await this.system((tx) => repo.endSwitch(tx, switchId, ["undoing"], "undone"));
  }
}

function loginFailed(error: unknown): never {
  throw new DomainError(
    error instanceof LoginMailError && error.access === "forbidden"
      ? "mail_login_service_forbidden"
      : "mail_login_service_failed",
  );
}

/** `.env`'s server for the login service, where auth:configure has not made one. */
function envServer(mail: MailSource | null, sender: string | undefined): LoginMailServer {
  if (mail?.from !== "env" || !sender) throw new LoginMailError("unavailable");
  let url: URL;
  try {
    url = new URL(mail.url);
  } catch {
    throw new LoginMailError("unavailable");
  }
  const user = decodeURIComponent(url.username);
  return {
    host: url.hostname,
    port: Number(url.port) || (url.protocol === "smtps:" ? 465 : 587),
    user,
    password: decodeURIComponent(url.password),
    from: sender,
    tls: url.protocol === "smtps:" || user !== "",
  };
}
