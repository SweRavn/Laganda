// SPDX-License-Identifier: AGPL-3.0-only
// The keys to services outside and the mail server (P3.47, ADR 0108), for the
// API and the worker. What an operator typed in in the console goes before
// `.env`, and is kept in memory and read again as the installation's functions
// are (installation-settings.ts).
//
// Ask when it is needed, `secrets.get("RIKSBANK_API_KEY")`, and keep no copy:
// it is wrong after the first change. A value never leaves through a log or an
// error: what goes wrong is told with the variable's name only.

import {
  isTypedSecret,
  MAIL_SECRET,
  type MailServer,
  MailServerSchema,
  SECRETS_CHANGED_CHANNEL,
  type StoredSecret,
  TYPED_SECRETS,
  type TypedSecret,
} from "@laganda/shared";

import { createKeyring, decryptField, type Keyring, parseMasterKeys } from "./crypto.ts";
import { InstallationSettings, type InstallationSettingsOptions } from "./installation-settings.ts";

/** As it is in the database (`readInstallationSecrets`). */
export interface SealedValue {
  id: string;
  name: string;
  sealed: string;
  keyId: string;
  wrappedKey: string | null;
}

/** Binds the ciphertext to its row: a value moved to another name does not open. */
export const secretAad = (name: StoredSecret, id: string) =>
  `ops.secret_values.sealed:${name}:${id}`;

/** Opens a stored value; throws without saying anything about it. */
export function openSealedValue(keyring: Keyring | null, value: SealedValue): string {
  if (!keyring || !value.wrappedKey) throw new Error("no key for it");
  return decryptField(
    keyring.unwrapDataKey(value.keyId, value.wrappedKey),
    value.sealed,
    secretAad(value.name as StoredSecret, value.id),
  );
}

/** The mail server in a stored value. */
export function parseMailServer(text: string): MailServer {
  const parsed = MailServerSchema.safeParse(JSON.parse(text));
  // Not zod's own error: it is about what is in the value.
  if (!parsed.success) throw new Error("not a mail server's settings");
  return parsed.data;
}

/** The installation's field encryption, or null without its keys. */
export const keyringFrom = (config: {
  ENCRYPTION_MASTER_KEYS?: string | undefined;
  BLIND_INDEX_KEY?: string | undefined;
}): Keyring | null =>
  config.ENCRYPTION_MASTER_KEYS && config.BLIND_INDEX_KEY
    ? createKeyring({
        masterKeys: parseMasterKeys(config.ENCRYPTION_MASTER_KEYS),
        blindIndexKey: config.BLIND_INDEX_KEY,
      })
    : null;

/** Where email goes out: `.env`'s address as it is, or what was typed in, which is only ever on the internet. */
export type MailSource =
  | { from: "env"; url: string; sender: string }
  | { from: "console"; server: MailServer; sender: string };

export interface SecretsFromEnv {
  keys: Partial<Record<TypedSecret, string | undefined>>;
  mail: MailSource | null;
}

type SecretVariables = Partial<Record<TypedSecret | "SMTP_URL" | "MAIL_FROM_ADDRESS", unknown>>;
const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined);

/** What `.env` says: the one place that reads these variables. The API has no sender and needs none. */
export const secretsFromEnv = (config: SecretVariables): SecretsFromEnv => {
  const url = text(config.SMTP_URL);
  return {
    keys: Object.fromEntries(TYPED_SECRETS.map((name) => [name, text(config[name])])),
    mail: url ? { from: "env", url, sender: text(config.MAIL_FROM_ADDRESS) ?? "" } : null,
  };
};

export interface InstallationSecretsOptions extends InstallationSettingsOptions<SealedValue[]> {
  env: SecretsFromEnv;
  /** Null without encryption keys: what is stored cannot be read, and `.env` counts. */
  keyring: Keyring | null;
}

type Opened = { sealed: string } & ({ key: string } | { mail: MailSource });

export class InstallationSecrets extends InstallationSettings<
  SealedValue[],
  InstallationSecretsOptions
> {
  readonly env: SecretsFromEnv;
  /** What was typed in, open; only what counts now. */
  private opened = new Map<string, Opened>();
  /** Those that could not be opened, so that it is said once and not every 20 seconds. */
  private failing = new Set<string>();

  constructor(options: InstallationSecretsOptions) {
    super(SECRETS_CHANGED_CHANNEL, options);
    this.env = options.env;
  }

  get(name: TypedSecret): string | undefined {
    const typed = this.opened.get(name);
    return typed && "key" in typed ? typed.key : this.env.keys[name];
  }

  /** The mail server now, or null: no email is sent. The same object until it is changed. */
  mail(): MailSource | null {
    const typed = this.opened.get(MAIL_SECRET);
    return typed && "mail" in typed ? typed.mail : this.env.mail;
  }

  protected adopt(stored: SealedValue[]): void {
    const now = new Map<string, Opened>();
    const failing = new Set<string>();
    for (const value of stored) {
      // One that another version of the program knows.
      if (value.name !== MAIL_SECRET && !isTypedSecret(value.name)) continue;
      const known = this.opened.get(value.name);
      if (known?.sealed === value.sealed) {
        now.set(value.name, known);
        continue;
      }
      try {
        const opened = openSealedValue(this.options.keyring, value);
        if (value.name === MAIL_SECRET) {
          const server = parseMailServer(opened);
          now.set(value.name, {
            sealed: value.sealed,
            mail: { from: "console", server, sender: server.from },
          });
        } else {
          now.set(value.name, { sealed: value.sealed, key: opened });
        }
      } catch {
        // The last known, or `.env`.
        if (known) now.set(value.name, known);
        failing.add(value.name);
        if (!this.failing.has(value.name)) {
          this.options.logger?.warn(
            { variable: value.name, uses: known ? "last_known" : "env" },
            "could not open a secret from the console",
          );
        }
      }
    }
    const before = this.opened;
    const names = [...new Set([...before.keys(), ...now.keys()])].filter(
      (name) => before.get(name)?.sealed !== now.get(name)?.sealed,
    );
    this.opened = now;
    this.failing = failing;
    if (names.length > 0) {
      this.options.logger?.info({ variables: names }, "secrets changed in the console");
    }
  }

  protected unread(): void {
    // Not the error: only that it happened. The last known stand, or `.env`.
    this.options.logger?.warn(
      { variables: [...this.opened.keys()], known: this.known },
      "could not read the secrets from the console",
    );
  }
}
