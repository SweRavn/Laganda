// SPDX-License-Identifier: AGPL-3.0-only
// The operators' choice of who may start a club (ADR 0018), as the API reads
// it into memory (@laganda/server-kit/club-creation).
import type { ClubCreationChoice } from "@laganda/shared";
import { sql } from "drizzle-orm";

import type { Database } from "./database.ts";

export const readClubCreationChoice = (db: Database): Promise<ClubCreationChoice> =>
  db.withSystem("club_creation:read", {}, async (tx) => {
    const { rows } = await tx.execute<{ choice: ClubCreationChoice }>(
      sql`SELECT choice FROM ops.club_creation`,
    );
    return rows[0]?.choice ?? "env";
  });
