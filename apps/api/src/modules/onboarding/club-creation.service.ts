// SPDX-License-Identifier: AGPL-3.0-only
// Who may start a club, chosen in the operators' console (ADR 0018). Every
// process has the choice in memory (InstallationClubCreation); this is where
// it is made, so it reads the stored one. Requests that wait are not touched:
// whatever is chosen, an operator can still approve or refuse them.
import { type ActorContext, audit, type Database, operatorActions } from "@laganda/db";
import {
  type InstallationClubCreation,
  resolveClubCreation,
} from "@laganda/server-kit/club-creation";
import {
  CLUB_CREATION_DEFAULT_AGE,
  type OpsClubCreation,
  type SetOpsClubCreationInput,
} from "@laganda/shared";

import * as repo from "./club-creation.repository.ts";

export class ClubCreationService {
  private readonly db: Database;
  private readonly clubCreation: InstallationClubCreation;

  constructor(db: Database, clubCreation: InstallationClubCreation) {
    this.db = db;
    this.clubCreation = clubCreation;
  }

  read(operator: ActorContext): Promise<OpsClubCreation> {
    return this.db.withActor(operator, async (tx) => this.toResponse(await repo.read(tx)));
  }

  async set(operator: ActorContext, input: SetOpsClubCreationInput): Promise<OpsClubCreation> {
    const { row, changed } = await this.db.withActor(operator, async (tx) => {
      await repo.lock(tx);
      const before = await repo.read(tx);
      const from = {
        choice: before?.choice ?? "env",
        minimumAge: before?.minimumAge ?? CLUB_CREATION_DEFAULT_AGE,
      };
      const to = {
        choice: input.choice ?? from.choice,
        minimumAge: input.minimumAge ?? from.minimumAge,
      };
      const changedFields = [
        ...(from.choice === to.choice ? [] : [`from:${from.choice}`, `to:${to.choice}`]),
        ...(from.minimumAge === to.minimumAge
          ? []
          : [`age_from:${from.minimumAge}`, `age_to:${to.minimumAge}`]),
      ];
      if (changedFields.length === 0) return { row: before, changed: false };
      const saved = await repo.save(tx, to);
      const change = {
        action: "platform.club_creation.changed",
        resourceType: "club_creation",
        resourceId: saved.id,
      } as const;
      await audit.record(tx, { ...change, changedFields });
      // No typed reason: the change says what it is.
      await operatorActions.record(tx, { ...change, reason: null });
      return { row: saved, changed: true };
    });
    // Here before the answer, the other processes in a moment.
    if (changed) await this.clubCreation.changed();
    return this.toResponse(row);
  }

  private toResponse(row: repo.ClubCreationRow | null): OpsClubCreation {
    const { env } = this.clubCreation;
    const choice = row?.choice ?? "env";
    return {
      mode: resolveClubCreation(env, choice),
      choice,
      env,
      minimumAge: row?.minimumAge ?? CLUB_CREATION_DEFAULT_AGE,
      changedAt: row?.changedAt ?? null,
      changedBy: row?.changedBy ?? null,
    };
  }
}
