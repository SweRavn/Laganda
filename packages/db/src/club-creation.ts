// SPDX-License-Identifier: AGPL-3.0-only
// The operators' choice of who may start a club (ADR 0018), as the API reads
// it into memory (@laganda/server-kit/club-creation).
import { CLUB_CREATION_DEFAULT_AGE, type ClubCreationSetting } from "@laganda/shared";
import { sql } from "drizzle-orm";

import type { Database } from "./database.ts";

export const readClubCreation = (db: Database): Promise<ClubCreationSetting> =>
  db.withSystem("club_creation:read", {}, async (tx) => {
    const { rows } = await tx.execute<ClubCreationSetting & Record<string, unknown>>(
      sql`SELECT choice, minimum_age AS "minimumAge" FROM ops.club_creation`,
    );
    return rows[0] ?? { choice: "env", minimumAge: CLUB_CREATION_DEFAULT_AGE };
  });
