// SPDX-License-Identifier: AGPL-3.0-only
// The rows of assessments (P3.31 part B, ADR 0091), one per version.
import { sql, type Tx } from "@laganda/db";
import type {
  AssessedFunction,
  AssessmentAdvice,
  AssessmentDecision,
  AssessmentState,
} from "@laganda/shared";

/** Which of the functions with a switch of their own are on in the club: asked together. */
export async function functionsOn(
  tx: Tx,
  clubId: string,
): Promise<{ filmOn: boolean; sharingOn: boolean; programmesOn: boolean; plansOn: boolean }> {
  const { rows } = await tx.execute<{
    film: boolean;
    sharing: boolean;
    programmes: boolean;
    plans: boolean;
  }>(
    sql`SELECT app.film_learning_on(${clubId}::uuid) AS film,
      app.workout_sharing_on(${clubId}::uuid) AS sharing,
      app.person_programmes_on(${clubId}::uuid) AS programmes,
      app.development_plans_on(${clubId}::uuid) AS plans`,
  );
  const { film, sharing, programmes, plans } = rows[0]!;
  return { filmOn: film, sharingOn: sharing, programmesOn: programmes, plansOn: plans };
}

export interface AssessmentRow {
  id: string;
  function: AssessedFunction;
  version: number;
  state: AssessmentState;
  purpose: string | null;
  audience: string | null;
  risks: string | null;
  measures: string | null;
  writtenBy: string | null;
  writtenAt: Date | null;
  advice: AssessmentAdvice | null;
  adviceText: string | null;
  advisedBy: string | null;
  advisedAt: Date | null;
  decision: AssessmentDecision | null;
  decisionReason: string | null;
  decidedBy: string | null;
  decidedAt: Date | null;
}

interface Raw extends Record<string, unknown> {
  id: string;
  function_key: AssessedFunction;
  version: number;
  state: AssessmentState;
  purpose: string | null;
  audience: string | null;
  risks: string | null;
  measures: string | null;
  written_by_person_id: string | null;
  written_at: string | Date | null;
  advice: AssessmentAdvice | null;
  advice_text: string | null;
  advised_by_person_id: string | null;
  advised_at: string | Date | null;
  decision: AssessmentDecision | null;
  decision_reason: string | null;
  decided_by_person_id: string | null;
  decided_at: string | Date | null;
}

const date = (value: string | Date | null) => (value === null ? null : new Date(value));

const rowOf = (r: Raw): AssessmentRow => ({
  id: r.id,
  function: r.function_key,
  version: r.version,
  state: r.state,
  purpose: r.purpose,
  audience: r.audience,
  risks: r.risks,
  measures: r.measures,
  writtenBy: r.written_by_person_id,
  writtenAt: date(r.written_at),
  advice: r.advice,
  adviceText: r.advice_text,
  advisedBy: r.advised_by_person_id,
  advisedAt: date(r.advised_at),
  decision: r.decision,
  decisionReason: r.decision_reason,
  decidedBy: r.decided_by_person_id,
  decidedAt: date(r.decided_at),
});

const COLUMNS = sql`a.id, a.function_key, a.version, a.state, a.purpose, a.audience, a.risks,
  a.measures, a.written_by_person_id, a.written_at, a.advice, a.advice_text,
  a.advised_by_person_id, a.advised_at, a.decision, a.decision_reason,
  a.decided_by_person_id, a.decided_at`;

/** What is known of each function: its latest decision, and whether something is open. */
export async function states(
  tx: Tx,
  clubId: string,
): Promise<Map<string, { cleared: boolean; waiting: boolean }>> {
  const { rows } = await tx.execute<{ function_key: string; cleared: boolean; waiting: boolean }>(
    sql`
    SELECT function_key,
      coalesce((array_agg(decision = 'on' AND written_at IS NOT NULL ORDER BY decided_at DESC, version DESC)
        FILTER (WHERE state = 'decided'))[1], false) AS cleared,
      bool_or(state = 'waiting') AS waiting
    FROM public.privacy_assessments WHERE club_id = ${clubId}::uuid
    GROUP BY function_key`,
  );
  return new Map(rows.map((r) => [r.function_key, { cleared: r.cleared, waiting: r.waiting }]));
}

/** The versions of one function, the latest first; `cursor` is the last one of the page before. */
export async function versions(
  tx: Tx,
  clubId: string,
  fn: AssessedFunction,
  page: { cursor: string | null; limit: number },
): Promise<AssessmentRow[]> {
  const { rows } = await tx.execute<Raw>(sql`
    SELECT ${COLUMNS} FROM public.privacy_assessments a
    WHERE a.club_id = ${clubId}::uuid AND a.function_key = ${fn}
      ${
        page.cursor
          ? sql`AND a.version < (SELECT x.version FROM public.privacy_assessments x
              WHERE x.id = ${page.cursor}::uuid AND x.club_id = ${clubId}::uuid)`
          : sql``
      }
    ORDER BY a.version DESC LIMIT ${page.limit}`);
  return rows.map(rowOf);
}

/** One writer at a time per club, also when there is no row to lock yet. */
export async function lock(tx: Tx, clubId: string): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`privacy_assessments:${clubId}`}, 0))`,
  );
}

/** The one that is asked for or waits, if any, and the number the next one gets. */
export async function open(
  tx: Tx,
  clubId: string,
  fn: AssessedFunction,
): Promise<{ row: AssessmentRow | null; next: number }> {
  const { rows } = await tx.execute<Raw>(sql`
    SELECT ${COLUMNS} FROM public.privacy_assessments a
    WHERE a.club_id = ${clubId}::uuid AND a.function_key = ${fn} AND a.state <> 'decided'`);
  const { rows: last } = await tx.execute<{ next: number }>(sql`
    SELECT coalesce(max(version), 0)::int + 1 AS next FROM public.privacy_assessments
    WHERE club_id = ${clubId}::uuid AND function_key = ${fn}`);
  return { row: rows[0] ? rowOf(rows[0]) : null, next: last[0]!.next };
}

interface Written {
  purpose: string;
  audience: string;
  risks: string;
  measures: string | null;
  by: string;
}

export async function insertWritten(
  tx: Tx,
  clubId: string,
  fn: AssessedFunction,
  version: number,
  text: Written,
): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.privacy_assessments (club_id, function_key, version, state, purpose,
      audience, risks, measures, written_by_person_id, written_at)
    VALUES (${clubId}::uuid, ${fn}, ${version}, 'waiting', ${text.purpose}, ${text.audience},
      ${text.risks}, ${text.measures}, ${text.by}::uuid, now())
    RETURNING id`);
  return rows[0]!.id;
}

/** Another text: advice on the one before says nothing about it. */
export async function rewrite(tx: Tx, id: string, text: Written): Promise<void> {
  await tx.execute(sql`
    UPDATE public.privacy_assessments SET state = 'waiting', purpose = ${text.purpose},
      audience = ${text.audience}, risks = ${text.risks}, measures = ${text.measures},
      written_by_person_id = ${text.by}::uuid, written_at = now(),
      advice = NULL, advice_text = NULL, advised_by_person_id = NULL, advised_at = NULL
    WHERE id = ${id}::uuid`);
}

export async function advise(
  tx: Tx,
  id: string,
  advice: { advice: AssessmentAdvice; text: string | null; by: string },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.privacy_assessments SET advice = ${advice.advice}, advice_text = ${advice.text},
      advised_by_person_id = ${advice.by}::uuid, advised_at = now()
    WHERE id = ${id}::uuid`);
}

export async function decide(
  tx: Tx,
  id: string,
  decision: { decision: AssessmentDecision; reason: string | null; by: string },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.privacy_assessments SET state = 'decided', decision = ${decision.decision},
      decision_reason = ${decision.reason}, decided_by_person_id = ${decision.by}::uuid,
      decided_at = now()
    WHERE id = ${id}::uuid`);
}

/** On without an assessment: a decided row with the reason and no text. */
export async function insertSkipped(
  tx: Tx,
  clubId: string,
  fn: AssessedFunction,
  version: number,
  decision: { reason: string; by: string },
): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.privacy_assessments (club_id, function_key, version, state, decision,
      decision_reason, decided_by_person_id, decided_at)
    VALUES (${clubId}::uuid, ${fn}, ${version}, 'decided', 'on', ${decision.reason},
      ${decision.by}::uuid, now())
    RETURNING id`);
  return rows[0]!.id;
}

/** Whether somebody in the club has the task of advising. */
export async function hasAdviser(tx: Tx, clubId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ found: boolean }>(sql`
    SELECT EXISTS (SELECT 1 FROM public.club_role_assignments r
      JOIN public.role_permissions rp ON rp.club_id = r.club_id AND rp.role_id = r.role_id
      WHERE r.club_id = ${clubId}::uuid AND r.valid_to IS NULL
        AND rp.permission = 'club.privacy.assessments.advise') AS found`);
  return rows[0]!.found;
}
