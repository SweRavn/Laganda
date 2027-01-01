// SPDX-License-Identifier: AGPL-3.0-only
// Which of the installation's functions are on now (P3.46, ADR 0107): one
// service for the whole process, asked when it matters and never copied.
import { readFeatureChoices } from "@laganda/db";
import type { Logger } from "@laganda/server-kit";
import { featuresFromEnv, InstallationFeatures } from "@laganda/server-kit/features";

import type { ApiConfig } from "../../config.ts";
import type { OptionalDatabase } from "./database.ts";
import type { ValkeyClient } from "./valkey.ts";

export const FEATURES = Symbol("FEATURES");

export const createFeatures = (
  config: ApiConfig,
  db: OptionalDatabase,
  valkey: ValkeyClient,
  logger: Logger,
): InstallationFeatures =>
  new InstallationFeatures({
    env: featuresFromEnv(config),
    read: db ? () => readFeatureChoices(db) : null,
    valkey,
    logger,
  });
