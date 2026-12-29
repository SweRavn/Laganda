// SPDX-License-Identifier: AGPL-3.0-only
// The check before invoicing (P3.40 B, ADR 0102): whom a run's preview found
// below the club's attendance limit, whom the treasurer left out, and what
// the groups' leaders were asked and answered. Never a share, a date or a
// count. The warnings go with the preview (trigger fee_invoice_runs_sent).
import { type SQL, sql, type Tx } from "@laganda/db";
import type { MemberQuestionAnswer } from "@laganda/shared";

const uuids = (ids: readonly string[]) => `{${ids.join(",")}}`;

/**
 * Protected identity, anywhere or in this club.
 * By the person's keys, one at a time: as EXISTS the planner reads everybody
 * who is protected in the whole installation. Somebody the reader cannot see
 * counts as protected.
 */
const isProtected = (personId: SQL) => sql`(
  coalesce((SELECT hp.protected_identity FROM public.people hp WHERE hp.id = ${personId}), true)
  OR coalesce((SELECT cp.protected_identity_club FROM public.club_profiles cp
    WHERE cp.club_id = app.current_club_id() AND cp.person_id = ${personId}), false))`;

export async function leftOutOf(tx: Tx, runId: string): Promise<Set<string>> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT person_id FROM public.fee_run_people
    WHERE club_id = app.current_club_id() AND run_id = ${runId}::uuid AND left_out_at IS NOT NULL`);
  return new Set(rows.map((r) => r.person_id));
}

/** Those among these with a protected identity: they are never warned about. */
export async function protectedAmong(tx: Tx, personIds: readonly string[]): Promise<Set<string>> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT x.id FROM unnest(${uuids(personIds)}::uuid[]) AS x(id)
    WHERE ${isProtected(sql`x.id`)}`);
  return new Set(rows.map((r) => r.id));
}

/**
 * The run's people as worked out: those who are neither below the limit nor
 * left out go; what the leaders were asked and answered stays.
 */
export async function savePeople(
  tx: Tx,
  runId: string,
  people: readonly { personId: string; below: boolean; groupIds: readonly string[] }[],
): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.fee_run_people
    WHERE club_id = app.current_club_id() AND run_id = ${runId}::uuid
      AND person_id <> ALL (${uuids(people.map((p) => p.personId))}::uuid[])`);
  if (people.length === 0) return;
  const rows = JSON.stringify(people);
  await tx.execute(sql`
    INSERT INTO public.fee_run_people (club_id, run_id, person_id, below_limit)
    SELECT app.current_club_id(), ${runId}::uuid, p."personId", p.below
    FROM jsonb_to_recordset(${rows}::jsonb) AS p("personId" uuid, below boolean)
    ON CONFLICT (club_id, run_id, person_id) DO UPDATE SET below_limit = EXCLUDED.below_limit
    WHERE fee_run_people.below_limit <> EXCLUDED.below_limit`);
  await tx.execute(sql`
    WITH wanted AS MATERIALIZED (
      SELECT r.id AS run_person_id, unnest(p."groupIds") AS group_id
      FROM jsonb_to_recordset(${rows}::jsonb) AS p("personId" uuid, below boolean, "groupIds" uuid[])
      JOIN public.fee_run_people r ON r.club_id = app.current_club_id()
        AND r.run_id = ${runId}::uuid AND r.person_id = p."personId"
      WHERE p.below),
    gone AS (
      DELETE FROM public.fee_run_people_groups g USING public.fee_run_people r
      WHERE r.club_id = app.current_club_id() AND r.run_id = ${runId}::uuid AND r.below_limit
        AND g.club_id = r.club_id AND g.run_person_id = r.id
        AND NOT EXISTS (SELECT 1 FROM wanted w
          WHERE w.run_person_id = g.run_person_id AND w.group_id = g.group_id))
    INSERT INTO public.fee_run_people_groups (club_id, run_person_id, group_id)
    SELECT app.current_club_id(), run_person_id, group_id FROM wanted
    ON CONFLICT (club_id, run_person_id, group_id) DO NOTHING`);
}

export interface RunPersonRow {
  id: string;
  personId: string;
  leftOut: boolean;
  leftOutByPersonId: string | null;
  groups: { id: string; name: string; asked: boolean; answer: MemberQuestionAnswer | null }[];
}

/** A page of those below the limit, or of those left out; with `personId` that one, in either. */
export async function runPeople(
  tx: Tx,
  runId: string,
  f:
    | { personId: string }
    | { personId?: undefined; leftOut: boolean; cursor: string | null; limit: number },
): Promise<RunPersonRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    person_id: string;
    left_out: boolean;
    left_out_by_person_id: string | null;
    groups: RunPersonRow["groups"];
  }>(sql`
    WITH page AS (
      SELECT p.id, p.club_id, p.person_id, p.left_out_at, p.left_out_by_person_id
      FROM public.fee_run_people p
      WHERE p.club_id = app.current_club_id() AND p.run_id = ${runId}::uuid
        AND (p.left_out_at IS NOT NULL OR NOT ${isProtected(sql`p.person_id`)})
        ${
          f.personId === undefined
            ? sql`AND p.left_out_at ${f.leftOut ? sql`IS NOT NULL` : sql`IS NULL`}
                AND (${f.cursor}::uuid IS NULL OR p.id > ${f.cursor}::uuid)
                ORDER BY p.id LIMIT ${f.limit}`
            : sql`AND p.person_id = ${f.personId}::uuid`
        })
    SELECT p.id, p.person_id, p.left_out_at IS NOT NULL AS left_out, p.left_out_by_person_id,
      coalesce((SELECT jsonb_agg(jsonb_build_object('id', gr.id, 'name', gr.name,
          'asked', g.asked_at IS NOT NULL, 'answer', g.answer) ORDER BY gr.name, gr.id)
        FROM public.fee_run_people_groups g
        JOIN public.groups gr ON gr.club_id = g.club_id AND gr.id = g.group_id
        WHERE g.club_id = p.club_id AND g.run_person_id = p.id), '[]') AS groups
    FROM page p ORDER BY p.id`);
  return rows.map((r) => ({
    id: r.id,
    personId: r.person_id,
    leftOut: r.left_out,
    leftOutByPersonId: r.left_out_by_person_id,
    groups: r.groups,
  }));
}

export async function setLeftOut(
  tx: Tx,
  id: string,
  leftOut: boolean,
  byPersonId: string,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.fee_run_people SET left_out_at = ${leftOut ? sql`now()` : sql`NULL`},
      left_out_by_person_id = ${leftOut ? byPersonId : null}::uuid
    WHERE club_id = app.current_club_id() AND id = ${id}::uuid`);
}

/** Marks the groups of a run's person as asked, where somebody else leads them. */
export async function askGroups(
  tx: Tx,
  runPersonId: string,
): Promise<{ questionId: string; groupId: string }[]> {
  const { rows } = await tx.execute<{ id: string; group_id: string }>(sql`
    UPDATE public.fee_run_people_groups g SET asked_at = now()
    FROM public.fee_run_people p
    WHERE g.club_id = app.current_club_id() AND g.run_person_id = ${runPersonId}::uuid
      AND g.asked_at IS NULL AND p.club_id = g.club_id AND p.id = g.run_person_id
      AND EXISTS (SELECT 1 FROM app.member_question_leaders(g.club_id, g.group_id, p.person_id))
    RETURNING g.id, g.group_id`);
  return rows.map((r) => ({ questionId: r.id, groupId: r.group_id }));
}

/** The limit was turned off: no warnings and no questions in runs that are not sent. */
export async function forgetWarnings(tx: Tx): Promise<void> {
  await tx.execute(sql`
    WITH open AS MATERIALIZED (SELECT id FROM public.fee_invoice_runs
      WHERE club_id = app.current_club_id() AND status <> 'confirmed'),
    none AS (UPDATE public.fee_invoice_runs r SET not_checked = NULL FROM open
      WHERE r.club_id = app.current_club_id() AND r.id = open.id),
    kept AS (UPDATE public.fee_run_people p SET below_limit = false FROM open
      WHERE p.club_id = app.current_club_id() AND p.run_id = open.id AND p.left_out_at IS NOT NULL
        AND p.below_limit)
    DELETE FROM public.fee_run_people p USING open
    WHERE p.club_id = app.current_club_id() AND p.run_id = open.id AND p.left_out_at IS NULL`);
}

export interface QuestionRow {
  id: string;
  personId: string;
  answer: MemberQuestionAnswer | null;
}

/**
 * What a group's leaders are asked in the runs that are not sent, somebody in
 * two runs once. Never about the reader or their wards (somebody else
 * answers), nor about a protected person. The wards are an array, read once
 * from the reader's index: as an anti-join the whole index of wards was read.
 */
const openQuestions = (groupId: string, readerId: string) => sql`
  SELECT DISTINCT ON (p.person_id) g.id, p.person_id, g.answer
  FROM public.fee_run_people_groups g
  JOIN public.fee_run_people p ON p.club_id = g.club_id AND p.id = g.run_person_id
  JOIN public.fee_invoice_runs r ON r.club_id = p.club_id AND r.id = p.run_id
  WHERE g.club_id = app.current_club_id() AND g.group_id = ${groupId}::uuid
    AND g.asked_at IS NOT NULL AND r.status <> 'confirmed'
    AND p.person_id <> ${readerId}::uuid
    AND p.person_id <> ALL (ARRAY(SELECT w.ward_person_id FROM public.guardianships w
      WHERE w.guardian_person_id = ${readerId}::uuid AND w.status = 'active'
        AND w.valid_to IS NULL))
    AND NOT ${isProtected(sql`p.person_id`)}
  ORDER BY p.person_id, g.id`;

export async function questions(
  tx: Tx,
  groupId: string,
  readerId: string,
  f: { cursor: string | null; limit: number },
): Promise<QuestionRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    person_id: string;
    answer: MemberQuestionAnswer | null;
  }>(sql`
    SELECT q.* FROM (${openQuestions(groupId, readerId)}) q
    WHERE ${f.cursor}::uuid IS NULL OR q.id > ${f.cursor}::uuid
    ORDER BY q.id LIMIT ${f.limit}`);
  return rows.map((r) => ({ id: r.id, personId: r.person_id, answer: r.answer }));
}

/** Answers for the person in every open run; the runs it changed, or null without such a question. */
export async function answerQuestion(
  tx: Tx,
  groupId: string,
  readerId: string,
  questionId: string,
  answer: MemberQuestionAnswer,
): Promise<string[] | null> {
  const { rows } = await tx.execute<{ runs: string[] | null; found: boolean }>(sql`
    WITH q AS MATERIALIZED (
      SELECT x.person_id FROM (${openQuestions(groupId, readerId)}) x WHERE x.id = ${questionId}::uuid),
    done AS (
      UPDATE public.fee_run_people_groups g SET answer = ${answer}
      FROM q JOIN public.fee_run_people p ON p.club_id = app.current_club_id()
          AND p.person_id = q.person_id
        JOIN public.fee_invoice_runs r ON r.club_id = p.club_id AND r.id = p.run_id
          AND r.status <> 'confirmed'
      WHERE g.club_id = p.club_id AND g.run_person_id = p.id AND g.group_id = ${groupId}::uuid
        AND g.asked_at IS NOT NULL AND g.answer IS DISTINCT FROM ${answer}
      RETURNING p.run_id)
    SELECT EXISTS (SELECT 1 FROM q) AS found, (SELECT array_agg(DISTINCT run_id) FROM done) AS runs`);
  return rows[0]!.found ? (rows[0]!.runs ?? []) : null;
}
