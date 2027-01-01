// SPDX-License-Identifier: AGPL-3.0-only
// What operators typed in in the console instead of `.env` (P3.47, ADR 0108),
// as the API and the worker read it into memory
// (@laganda/server-kit/installation-secrets), which opens it: here it is sealed.
import { sql } from "drizzle-orm";

import type { Database } from "./database.ts";

export interface SealedSecret {
  /** The row's ID; the name and it are bound into the ciphertext. */
  id: string;
  name: string;
  sealed: string;
  /** The data key it was sealed with, itself sealed with a master key. */
  keyId: string;
  wrappedKey: string | null;
}

/** Columns and join of a sealed value with its data key. */
export const sealedSecretSql = sql`v.id, v.name, v.sealed, split_part(v.sealed, '.', 2) AS "keyId",
  (SELECT k.wrapped_key FROM crypto.data_keys k
   WHERE k.id = split_part(v.sealed, '.', 2)::uuid) AS "wrappedKey"`;

export const readInstallationSecrets = (db: Database): Promise<SealedSecret[]> =>
  db.withSystem("secrets:read", {}, async (tx) => {
    const { rows } = await tx.execute<SealedSecret & Record<string, unknown>>(
      sql`SELECT ${sealedSecretSql} FROM ops.secret_values v WHERE v.slot = 'current'`,
    );
    return rows;
  });
