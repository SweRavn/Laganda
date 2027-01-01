// SPDX-License-Identifier: AGPL-3.0-only
// Keys to services outside and the mail server (P3.47, ADR 0108): one service
// for the whole process, asked when a value is needed and never copied.
import { readInstallationSecrets } from "@laganda/db";
import type { Logger } from "@laganda/server-kit";
import {
  InstallationSecrets,
  keyringFrom,
  secretsFromEnv,
} from "@laganda/server-kit/installation-secrets";

import type { ApiConfig } from "../../config.ts";
import type { OptionalDatabase } from "./database.ts";
import type { ValkeyClient } from "./valkey.ts";

export const SECRETS = Symbol("SECRETS");

export const createSecrets = (
  config: ApiConfig,
  db: OptionalDatabase,
  valkey: ValkeyClient,
  logger: Logger,
): InstallationSecrets =>
  new InstallationSecrets({
    env: secretsFromEnv(config),
    keyring: keyringFrom(config),
    read: db ? () => readInstallationSecrets(db) : null,
    valkey,
    logger,
  });
