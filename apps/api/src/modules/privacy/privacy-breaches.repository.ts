// SPDX-License-Identifier: AGPL-3.0-only
// The rows of personal data breaches (P3.31 part C, ADR 0091). What people
// write is one sealed text; the service opens it.
import { sql, type Tx } from "@laganda/db";
import type {
  BreachDataKind,
  BreachesQuery,
  BreachRisk,
  BreachSource,
  BreachState,
  BreachTelling,
  PlatformMessageTexts,
} from "@laganda/shared";

export interface BreachRow {
  id: string;
  clubId: string;
  source: BreachSource;
  operatorTexts: PlatformMessageTexts | null;
  happenedAt: Date | null;
  knownAt: Date;
  dueAt: Date;
  dataKinds: BreachDataKind[];
  peopleCount: number | null;
  risk: BreachRisk;
  detailsSealed: string | null;
  authority: BreachTelling;
  authorityAt: Date | null;
  people: BreachTelling;
  peopleAt: Date | null;
  state: BreachState;
  closedAt: Date | null;
}

interface Raw extends Record<string, unknown> {
  id: string;
  club_id: string;
  source: BreachSource;
  operator_texts: PlatformMessageTexts | null;
  happened_at: string | Date | null;
  known_at: string | Date;
  due_at: string | Date;
  data_kinds: BreachDataKind[];
  people_count: number | null;
  risk: BreachRisk;
  details_sealed: string | null;
  authority_status: BreachTelling;
  authority_told_at: string | Date | null;
  people_status: BreachTelling;
  people_told_at: string | Date | null;
  state: BreachState;
  closed_at: string | Date | null;
}

const date = (value: string | Date | null) => (value === null ? null : new Date(value));

const rowOf = (r: Raw): BreachRow => ({
  id: r.id,
  clubId: r.club_id,
  source: r.source,
  operatorTexts: r.operator_texts,
  happenedAt: date(r.happened_at),
  knownAt: new Date(r.known_at),
  dueAt: new Date(r.due_at),
  dataKinds: r.data_kinds,
  peopleCount: r.people_count,
  risk: r.risk,
  detailsSealed: r.details_sealed,
  authority: r.authority_status,
  authorityAt: date(r.authority_told_at),
  people: r.people_status,
  peopleAt: date(r.people_told_at),
  state: r.state,
  closedAt: date(r.closed_at),
});

const COLUMNS = sql`b.id, b.club_id, b.source, b.operator_texts, b.happened_at, b.known_at, b.due_at,
  b.data_kinds, b.people_count, b.risk, b.details_sealed, b.authority_status, b.authority_told_at,
  b.people_status, b.people_told_at, b.state, b.closed_at`;

const kinds = (values: readonly string[]) => sql`${`{${values.join(",")}}`}::text[]`;
const at = (value: Date | null) => sql`${value?.toISOString() ?? null}::timestamptz`;

/** The latest first. */
export async function list(tx: Tx, clubId: string, query: BreachesQuery): Promise<BreachRow[]> {
  const { rows } = await tx.execute<Raw>(sql`
    SELECT ${COLUMNS} FROM public.privacy_breaches b
    WHERE b.club_id = ${clubId}::uuid AND b.state = ${query.state}
      ${query.cursor ? sql`AND b.id < ${query.cursor}::uuid` : sql``}
    ORDER BY b.id DESC LIMIT ${query.limit}`);
  return rows.map(rowOf);
}

export async function find(
  tx: Tx,
  clubId: string,
  id: string,
  options: { lock?: boolean } = {},
): Promise<BreachRow | null> {
  const { rows } = await tx.execute<Raw>(sql`
    SELECT ${COLUMNS} FROM public.privacy_breaches b
    WHERE b.id = ${id}::uuid AND b.club_id = ${clubId}::uuid
    ${options.lock ? sql`FOR UPDATE` : sql``}`);
  return rows[0] ? rowOf(rows[0]) : null;
}

/** One at a time per club, so that the count holds. */
export async function countOpen(tx: Tx, clubId: string): Promise<number> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`privacy_breaches:${clubId}`}, 0))`,
  );
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.privacy_breaches
    WHERE club_id = ${clubId}::uuid AND state = 'open'`);
  return rows[0]!.n;
}

export async function insert(
  tx: Tx,
  values: {
    id: string;
    clubId: string;
    knownAt: Date;
    dueAt: Date;
    detailsSealed: string;
    by: string;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.privacy_breaches (id, club_id, source, known_at, due_at, details_sealed,
      recorded_by_person_id)
    VALUES (${values.id}::uuid, ${values.clubId}::uuid, 'club', ${at(values.knownAt)},
      ${at(values.dueAt)}, ${values.detailsSealed}, ${values.by}::uuid)`);
}

/** Writes the whole row; another last hour is reminded of again. */
export async function update(tx: Tx, b: BreachRow): Promise<void> {
  await tx.execute(sql`
    UPDATE public.privacy_breaches SET happened_at = ${at(b.happenedAt)},
      reminded_at = CASE WHEN due_at = ${at(b.dueAt)} THEN reminded_at END,
      late_told_at = CASE WHEN due_at = ${at(b.dueAt)} THEN late_told_at END,
      known_at = ${at(b.knownAt)}, due_at = ${at(b.dueAt)}, data_kinds = ${kinds(b.dataKinds)},
      people_count = ${b.peopleCount}, risk = ${b.risk}, details_sealed = ${b.detailsSealed},
      authority_status = ${b.authority}, authority_told_at = ${at(b.authorityAt)},
      people_status = ${b.people}, people_told_at = ${at(b.peopleAt)}, state = ${b.state},
      closed_at = ${at(b.closedAt)}
    WHERE id = ${b.id}::uuid`);
}
