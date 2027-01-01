// SPDX-License-Identifier: AGPL-3.0-only
// The mail server, changed in the console (P3.47, ADR 0108): it is tried with a
// code to the operator who asks, and then counts for the apps and for the login
// service, or for neither.
//
// The login service has a copy of its own, which the API has no right to change:
// there a change is only asked for here, and made by the host's update service
// (packages/devtools/src/mail-server.ts). Without a login service (DEV_AUTH) ours
// is the only one and is changed at once.
import { timingSafeEqual } from "node:crypto";

import {
  type ActorContext,
  audit,
  type Database,
  mailServer,
  operatorActions,
  type Tx,
} from "@laganda/db";
import type { Keyring } from "@laganda/server-kit/crypto";
import {
  type InstallationSecrets,
  openSealedValue,
  parseMailServer,
  secretAad,
} from "@laganda/server-kit/installation-secrets";
import {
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
import { DomainError, type DomainErrorCode } from "../../platform/domain/domain-error.ts";
import * as repo from "./ops-secrets.repository.ts";

export interface MailServerDeps {
  secrets: InstallationSecrets;
  encryption: FieldEncryption;
  keyring: Keyring | null;
  /** Whether a login service has a copy that the host's service has to change too. */
  loginService: boolean;
  /** NOTIFICATION_TOKEN_KEY: no email can be made without it. */
  canWrite: boolean;
}

const BLOCK_ERRORS = {
  encryption: "encryption_unavailable",
  key: "mail_key_missing",
  host: "mail_host_off",
} as const satisfies Record<MailBlock, DomainErrorCode>;

const sameHash = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export class MailServerService {
  private readonly db: Database;
  private readonly deps: MailServerDeps;

  constructor(db: Database, deps: MailServerDeps) {
    this.db = db;
    this.deps = deps;
  }

  /** Why it cannot be changed here, or null. */
  blocked({ hostAnswers }: Pick<repo.MailStatus, "hostAnswers">): MailBlock | null {
    if (!this.deps.encryption.available) return "encryption";
    if (!this.deps.canWrite) return "key";
    return this.deps.loginService && !hostAnswers ? "host" : null;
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
    await this.db.withActor(operator, async (tx) => {
      await this.open(tx);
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

  /** The code in the trial message: the new server counts, or the host is asked to see to it. */
  confirm(operator: ActorContext, code: string): Promise<void> {
    return this.change(operator, "trial", async (tx, { trial }) => {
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
    return this.change(operator, to, () => Promise.resolve(null));
  }

  /** One at a time, where it can be changed and no change is under way. */
  private async open(tx: Tx): Promise<repo.MailStatus> {
    await mailServer.lock(tx);
    const status = await repo.mailStatus(tx);
    const block = this.blocked(status);
    if (block) throw new DomainError(BLOCK_ERRORS[block]);
    if (status.change && status.change.state !== "failed")
      throw new DomainError("mail_switch_open");
    return status;
  }

  private async change(
    operator: ActorContext,
    target: mailServer.MailTarget,
    /** An error it returns is thrown once what it wrote is committed. */
    check: (tx: Tx, status: repo.MailStatus) => Promise<DomainError | null>,
  ): Promise<void> {
    const { keyring, loginService, secrets } = this.deps;
    const refused = await this.db.withActor(operator, async (tx) => {
      const no = await check(tx, await this.open(tx));
      if (no) return no;
      if (target === "env") {
        if ((await mailServer.sourceOf(tx, MAIL_SECRET)) === "env") return null;
      } else {
        const sealed = await mailServer.sealedMail(tx, target);
        if (!sealed)
          throw new DomainError(target === "trial" ? "mail_trial_none" : "mail_previous_gone");
        try {
          parseMailServer(openSealedValue(keyring, sealed));
        } catch {
          // Stored with keys that are no longer here: it would not be used.
          throw new DomainError("encryption_unavailable");
        }
      }
      if (loginService) await mailServer.askHost(tx, target);
      else await mailServer.apply(tx, target, secrets.env.mail !== null);
      return null;
    });
    if (refused) throw refused;
    if (!loginService) await secrets.changed();
  }
}
