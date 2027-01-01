// SPDX-License-Identifier: AGPL-3.0-only
// Keys to services outside, typed in in the console (P3.47, ADR 0108). A value
// comes in, is sealed and is never read out again here: what an operator sees
// is whether there is one, from where, since when and by whom.
import {
  type ActorContext,
  audit,
  type Database,
  operatorActions,
  outbox,
  type Tx,
} from "@laganda/db";
import { type InstallationSecrets, secretAad } from "@laganda/server-kit/installation-secrets";
import {
  MAIL_SECRET,
  type OpsSecret,
  type OpsSecrets,
  type SecretSource,
  TYPED_SECRETS,
  type TypedSecret,
  uuidv7,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import type { MailServerService } from "./mail-server.service.ts";
import * as repo from "./ops-secrets.repository.ts";

export class OpsSecretsService {
  private readonly db: Database;
  private readonly secrets: InstallationSecrets;
  private readonly encryption: FieldEncryption;
  private readonly mail: MailServerService;

  constructor(
    db: Database,
    deps: { secrets: InstallationSecrets; encryption: FieldEncryption; mail: MailServerService },
  ) {
    this.db = db;
    this.secrets = deps.secrets;
    this.encryption = deps.encryption;
    this.mail = deps.mail;
  }

  async list(operator: ActorContext): Promise<OpsSecrets> {
    // Asked before the transaction: it may be the login service that answers.
    const blocked = await this.mail.blocked();
    return this.db.withActor(operator, async (tx) => {
      const rows = new Map((await repo.secrets(tx)).map((r) => [r.name, r]));
      const facts = (name: string, env: boolean): Omit<OpsSecret, "name"> => {
        const row = rows.get(name);
        const source = row?.source ?? "env";
        return {
          set: source === "console" || env,
          source,
          changedAt: row?.changedAt ?? null,
          changedBy: row?.changedBy ?? null,
        };
      };
      const env = this.secrets.env;
      const { trial, previousUntil, settling } = await repo.mailStatus(tx);
      return {
        storable: this.encryption.available,
        items: TYPED_SECRETS.map((name) => ({
          name,
          ...facts(name, env.keys[name] !== undefined),
        })),
        mail: {
          ...facts(MAIL_SECRET, env.mail !== null),
          env: env.mail !== null,
          blocked,
          previousUntil,
          settling,
          trial: trial ? this.mail.trialView(trial) : null,
        },
      };
    });
  }

  async set(operator: ActorContext, name: TypedSecret, value: string): Promise<OpsSecrets> {
    await this.db.withActor(operator, async (tx) => {
      await repo.lock(tx);
      const from = await repo.sourceOf(tx, name);
      const id = uuidv7();
      const sealed = await this.encryption.encrypt(tx, null, value, secretAad(name, id));
      await repo.putValue(tx, { id, name, slot: "current", sealed });
      await this.record(tx, name, from, "console");
    });
    // Here before the answer, the other processes in a moment.
    await this.secrets.changed();
    return this.list(operator);
  }

  /** Back to `.env`: what was typed in is deleted at once. */
  async clear(operator: ActorContext, name: TypedSecret): Promise<OpsSecrets> {
    const changed = await this.db.withActor(operator, async (tx) => {
      await repo.lock(tx);
      if ((await repo.sourceOf(tx, name)) === "env") return false;
      await repo.deleteValue(tx, name, "current");
      await this.record(tx, name, "console", "env");
      return true;
    });
    if (changed) await this.secrets.changed();
    return this.list(operator);
  }

  private async record(tx: Tx, name: TypedSecret, from: SecretSource, to: SecretSource) {
    const resourceId = await repo.saveSource(tx, name, to);
    const change = {
      action: "platform.secret.changed",
      resourceType: "secret",
      resourceId,
    } as const;
    await audit.record(tx, { ...change, changedFields: [name, `from:${from}`, `to:${to}`] });
    await operatorActions.record(tx, { ...change, reason: null });
    await outbox.publish(tx, "ops.secret.changed", { name, source: to });
  }
}
