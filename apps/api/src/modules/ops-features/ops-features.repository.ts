// SPDX-License-Identifier: AGPL-3.0-only
// The operators' choices (ops.installation_features): a row per function that
// somebody has chosen something for.
import { sql, type Tx } from "@laganda/db";
import type { FeatureChoice, InstallationFeature } from "@laganda/shared";

export interface FeatureRow {
  id: string;
  feature: string;
  choice: FeatureChoice;
  changedAt: string;
  /** As the operators' own page calls them. */
  changedBy: string | null;
}

const toRow = (row: FeatureRow): FeatureRow => ({
  ...row,
  changedAt: new Date(row.changedAt).toISOString(),
});

const changedBy = (column: string) =>
  sql`(SELECT coalesce(o.label, app.operator_name(o.person_id)) FROM public.platform_operators o
    WHERE o.person_id = ${sql.raw(column)}
    ORDER BY o.valid_to DESC NULLS FIRST LIMIT 1) AS "changedBy"`;

export async function lock(tx: Tx): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended('ops.installation_features', 0))`,
  );
}

export async function choices(tx: Tx): Promise<FeatureRow[]> {
  const { rows } = await tx.execute<FeatureRow & Record<string, unknown>>(sql`
    SELECT f.id, f.feature, f.choice, f.changed_at AS "changedAt", ${changedBy("f.changed_by_person_id")}
    FROM ops.installation_features f`);
  return rows.map(toRow);
}

export async function save(
  tx: Tx,
  feature: InstallationFeature,
  choice: FeatureChoice,
): Promise<FeatureRow> {
  const { rows } = await tx.execute<FeatureRow & Record<string, unknown>>(sql`
    INSERT INTO ops.installation_features AS f (feature, choice, changed_by_person_id)
    VALUES (${feature}, ${choice}, app.current_person_id())
    ON CONFLICT (feature) DO UPDATE SET choice = excluded.choice,
      changed_by_person_id = excluded.changed_by_person_id, changed_at = now()
    RETURNING f.id, f.feature, f.choice, f.changed_at AS "changedAt",
      ${changedBy("f.changed_by_person_id")}`);
  return toRow(rows[0]!);
}
