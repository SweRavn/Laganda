// SPDX-License-Identifier: AGPL-3.0-only
// The operators' choice of who may start a club (ops.club_creation): one row,
// once somebody has chosen.
import { sql, type Tx } from "@laganda/db";
import type { ClubCreationSetting } from "@laganda/shared";

export interface ClubCreationRow extends ClubCreationSetting {
  id: string;
  changedAt: string;
  /** As the operators' own page calls them. */
  changedBy: string | null;
}

const COLUMNS = sql`c.id, c.choice, c.minimum_age AS "minimumAge", c.changed_at AS "changedAt",
  (SELECT coalesce(o.label, app.operator_name(o.person_id)) FROM public.platform_operators o
    WHERE o.person_id = c.changed_by_person_id
    ORDER BY o.valid_to DESC NULLS FIRST LIMIT 1) AS "changedBy"`;

const toRow = (row: ClubCreationRow): ClubCreationRow => ({
  ...row,
  changedAt: new Date(row.changedAt).toISOString(),
});

/** One change at a time: each says what it changed from. */
export async function lock(tx: Tx): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('ops.club_creation', 0))`);
}

export async function read(tx: Tx): Promise<ClubCreationRow | null> {
  const { rows } = await tx.execute<ClubCreationRow & Record<string, unknown>>(
    sql`SELECT ${COLUMNS} FROM ops.club_creation c`,
  );
  return rows[0] ? toRow(rows[0]) : null;
}

export async function save(tx: Tx, setting: ClubCreationSetting): Promise<ClubCreationRow> {
  const { rows } = await tx.execute<ClubCreationRow & Record<string, unknown>>(sql`
    INSERT INTO ops.club_creation AS c (choice, minimum_age, changed_by_person_id)
    VALUES (${setting.choice}, ${setting.minimumAge}, app.current_person_id())
    ON CONFLICT ((true)) DO UPDATE SET choice = excluded.choice, minimum_age = excluded.minimum_age,
      changed_by_person_id = excluded.changed_by_person_id, changed_at = now()
    RETURNING ${COLUMNS}`);
  return toRow(rows[0]!);
}
