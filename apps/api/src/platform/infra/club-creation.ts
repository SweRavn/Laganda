// SPDX-License-Identifier: AGPL-3.0-only
// Who may start a club now (ADR 0018): one service for the whole process,
// asked when it matters and never copied.
import { readClubCreationChoice } from "@laganda/db";
import type { Logger } from "@laganda/server-kit";
import { clubCreationFromEnv, InstallationClubCreation } from "@laganda/server-kit/club-creation";

import type { ApiConfig } from "../../config.ts";
import type { OptionalDatabase } from "./database.ts";
import type { ValkeyClient } from "./valkey.ts";

export const CLUB_CREATION = Symbol("CLUB_CREATION");

export const createClubCreation = (
  config: ApiConfig,
  db: OptionalDatabase,
  valkey: ValkeyClient,
  logger: Logger,
): InstallationClubCreation =>
  new InstallationClubCreation({
    env: clubCreationFromEnv(config),
    read: db ? () => readClubCreationChoice(db) : null,
    valkey,
    logger,
  });
