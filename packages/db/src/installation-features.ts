// SPDX-License-Identifier: AGPL-3.0-only
// The operators' choices of which functions are on (P3.46, ADR 0107), as the
// API and the worker read them into memory (@laganda/server-kit/features).
import { type FeatureChoice, type FeatureChoices, isInstallationFeature } from "@laganda/shared";
import { sql } from "drizzle-orm";

import type { Database } from "./database.ts";

/** Those of other versions, whose functions this one does not know, are left out. */
export const readFeatureChoices = (db: Database): Promise<FeatureChoices> =>
  db.withSystem("features:read", {}, async (tx) => {
    const { rows } = await tx.execute<{ feature: string; choice: FeatureChoice }>(
      sql`SELECT feature, choice FROM ops.installation_features`,
    );
    return Object.fromEntries(
      rows.filter((r) => isInstallationFeature(r.feature)).map((r) => [r.feature, r.choice]),
    );
  });
