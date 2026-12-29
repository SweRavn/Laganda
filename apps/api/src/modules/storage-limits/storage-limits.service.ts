// SPDX-License-Identifier: AGPL-3.0-only
// How much the pictures and films of training programmes may take on this
// installation (P3.38, ADR 0100). Uploads read the limits through
// app.training_storage(); the worker counts what is used and warns.
import { type ActorContext, audit, type Database, operatorActions } from "@laganda/db";
import type { StorageUse, UpdateStorageSettingsInput } from "@laganda/shared";

import * as repo from "./storage-limits.repository.ts";

export class StorageLimitsService {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  read(operator: ActorContext): Promise<StorageUse> {
    return this.db.withActor(operator, (tx) => repo.read(tx));
  }

  /** Below what is used is allowed: nothing new is taken, and nothing goes. */
  update(operator: ActorContext, input: UpdateStorageSettingsInput): Promise<StorageUse> {
    return this.db.withActor(operator, async (tx) => {
      const { row, changed } = await repo.update(tx, input);
      if (changed.length > 0) {
        const change = {
          action: "storage.settings.changed",
          resourceType: "storage_settings",
        } as const;
        await audit.record(tx, { ...change, changedFields: changed });
        // No typed reason: the change says what it is.
        await operatorActions.record(tx, { ...change, reason: null });
      }
      return row;
    });
  }
}
