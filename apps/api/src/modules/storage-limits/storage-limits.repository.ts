// SPDX-License-Identifier: AGPL-3.0-only
// The limits (ops.storage_settings) and what the worker last counted
// (ops.storage_status): one row each.
import { sql, type Tx } from "@laganda/db";
import type { UpdateStorageSettingsInput } from "@laganda/shared";

export interface StorageRow {
  trainingFilmMb: number;
  trainingPersonMb: number;
  trainingTotalGb: number;
  usedBytes: number;
  countedAt: string | null;
}
type StorageDbRow = Omit<StorageRow, "usedBytes"> & { usedBytes: string };

const COLUMNS = sql`s.training_film_mb AS "trainingFilmMb",
  s.training_person_mb AS "trainingPersonMb", s.training_total_gb AS "trainingTotalGb",
  u.training_bytes AS "usedBytes", u.counted_at AS "countedAt"`;

const toRow = (row: StorageDbRow): StorageRow => ({
  trainingFilmMb: row.trainingFilmMb,
  trainingPersonMb: row.trainingPersonMb,
  trainingTotalGb: row.trainingTotalGb,
  usedBytes: Number(row.usedBytes),
  countedAt: row.countedAt && new Date(row.countedAt).toISOString(),
});

export async function read(tx: Tx): Promise<StorageRow> {
  const { rows } = await tx.execute<StorageDbRow & Record<string, unknown>>(sql`
    SELECT ${COLUMNS} FROM ops.storage_settings s CROSS JOIN ops.storage_status u`);
  return toRow(rows[0]!);
}

/** The limits now, and the names of those that were others before. */
export async function update(
  tx: Tx,
  input: UpdateStorageSettingsInput,
): Promise<{ row: StorageRow; changed: string[] }> {
  const { rows } = await tx.execute<
    StorageDbRow & { id: string; changed: string[] } & Record<string, unknown>
  >(sql`
    UPDATE ops.storage_settings s SET training_film_mb = ${input.trainingFilmMb},
      training_person_mb = ${input.trainingPersonMb},
      training_total_gb = ${input.trainingTotalGb}
    FROM ops.storage_status u
    RETURNING ${COLUMNS}, array_remove(ARRAY[
      CASE WHEN old.training_film_mb <> new.training_film_mb THEN 'trainingFilmMb' END,
      CASE WHEN old.training_person_mb <> new.training_person_mb THEN 'trainingPersonMb' END,
      CASE WHEN old.training_total_gb <> new.training_total_gb THEN 'trainingTotalGb' END],
      NULL) AS changed`);
  return { row: toRow(rows[0]!), changed: rows[0]!.changed };
}
