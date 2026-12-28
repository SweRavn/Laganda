// SPDX-License-Identifier: AGPL-3.0-only
// The account of what running the installation costs (ops.cost_*, D.1). What
// is counted from it is read by @laganda/db's openCosts, as the worker does.
import { sql, type Tx } from "@laganda/db";
import type { CostEntryKind, CostFlow, CostState, UpdateCostSettingsInput } from "@laganda/shared";

/**
 * For the console's first page, as a subquery: the margin as last counted and
 * the first warning, in tenths of a month. Null without `billing`, and null
 * margin when no cost is known.
 */
export const costsMargin = sql`(SELECT jsonb_build_object('margin', s.margin_tenths,
  'warn', c.warn_first_months * 10) FROM ops.cost_status s CROSS JOIN ops.cost_settings c)`;

/** What decides how an entry may change. */
export interface EntryRow extends Record<string, unknown> {
  id: string;
  month: string;
  flow: CostFlow;
  kind: CostEntryKind;
  currency: string;
  given: boolean;
  repeatMinor: number | null;
  repeatsFrom: string | null;
  repeatsUntil: string | null;
  /** Of what repeats: whether a later month is written. */
  laterMonths: boolean;
}

export async function entry(tx: Tx, id: string): Promise<EntryRow | null> {
  const { rows } = await tx.execute<EntryRow>(sql`
    SELECT id, to_char(month, 'YYYY-MM') AS month, flow, kind, currency, given,
      repeat_minor::float8 AS "repeatMinor", repeats_from AS "repeatsFrom",
      to_char(repeats_until, 'YYYY-MM') AS "repeatsUntil",
      EXISTS (SELECT 1 FROM ops.cost_entries l WHERE l.repeats_from = e.id) AS "laterMonths"
    FROM ops.cost_entries e WHERE id = ${id}::uuid`);
  return rows[0] ?? null;
}

const day = (month: string) => sql`${`${month}-01`}::date`;

export async function insert(
  tx: Tx,
  row: {
    month: string;
    flow: CostFlow;
    kind: CostEntryKind;
    amountMinor: number;
    state: CostState;
    given: boolean;
    note: string | null;
    repeats: boolean;
  },
): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO ops.cost_entries (month, flow, kind, amount_minor, currency, state, given, note,
      repeat_minor)
    SELECT ${day(row.month)}, ${row.flow}, ${row.kind}, ${row.amountMinor}::bigint, currency,
      ${row.state}, ${row.given}::boolean, ${row.note}::text,
      ${row.repeats ? row.amountMinor : null}::bigint
    FROM ops.cost_settings RETURNING id`);
  return rows[0]!.id;
}

export interface EntryChange {
  amountMinor?: number | undefined;
  state?: CostState | undefined;
  /** Undefined: as it is. */
  note?: string | null | undefined;
  repeatMinor?: number | null | undefined;
  repeatsUntil?: string | null | undefined;
}

export async function update(tx: Tx, id: string, change: EntryChange): Promise<void> {
  const sets = [
    ...(change.amountMinor === undefined
      ? []
      : [sql`amount_minor = ${change.amountMinor}::bigint`]),
    ...(change.state === undefined ? [] : [sql`state = ${change.state}`]),
    ...(change.note === undefined ? [] : [sql`note = ${change.note}::text`]),
    ...(change.repeatMinor === undefined
      ? []
      : [sql`repeat_minor = ${change.repeatMinor}::bigint`]),
    ...(change.repeatsUntil === undefined
      ? []
      : [
          sql`repeats_until = ${change.repeatsUntil === null ? sql`NULL::date` : day(change.repeatsUntil)}`,
        ]),
  ];
  if (sets.length === 0) return;
  await tx.execute(
    sql`UPDATE ops.cost_entries SET ${sql.join(sets, sql`, `)} WHERE id = ${id}::uuid`,
  );
}

/** A month of what repeats, written the first time or again; `repeatMinor` null: later months stay. */
export async function putMonth(
  tx: Tx,
  first: EntryRow,
  month: string,
  row: {
    amountMinor: number;
    state: CostState;
    note: string | null | undefined;
    repeatMinor: number | null;
  },
): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO ops.cost_entries AS e (month, flow, kind, amount_minor, currency, state, given,
      note, repeat_minor, repeats_from)
    VALUES (${day(month)}, ${first.flow}, ${first.kind}, ${row.amountMinor}::bigint,
      ${first.currency}, ${row.state}, ${first.given}::boolean, ${row.note ?? null}::text,
      ${row.repeatMinor}::bigint, ${first.id}::uuid)
    ON CONFLICT (repeats_from, month) WHERE repeats_from IS NOT NULL
    DO UPDATE SET amount_minor = excluded.amount_minor, state = excluded.state,
      note = CASE WHEN ${row.note === undefined}::boolean THEN e.note ELSE excluded.note END,
      repeat_minor = coalesce(excluded.repeat_minor, e.repeat_minor)
    RETURNING id`);
  return rows[0]!.id;
}

export async function remove(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`DELETE FROM ops.cost_entries WHERE id = ${id}::uuid`);
}

/** False when the currency is another while something is written in it. */
export async function updateSettings(tx: Tx, input: UpdateCostSettingsInput): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE ops.cost_settings SET warn_first_months = ${input.warnFirstMonths},
      warn_second_months = ${input.warnSecondMonths}, limit_months = ${input.limitMonths},
      currency = ${input.currency}
    WHERE currency = ${input.currency} OR NOT EXISTS (SELECT 1 FROM ops.cost_entries)
    RETURNING id`);
  return rows.length > 0;
}
