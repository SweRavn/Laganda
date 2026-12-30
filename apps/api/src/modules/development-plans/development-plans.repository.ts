// SPDX-License-Identifier: AGPL-3.0-only
// Plans for one person's development (P3.41, migration 0210). Row-level
// security leaves what the caller may read: app.development_plans_readable().
// Goals, follow-ups and drafts are sealed: this file never sees their words.
// Reading what is in a plan names the club, which the indexes begin with.
import { type SQL, sql, type Tx } from "@laganda/db";
import type { DevelopmentGoalStatus, DevelopmentRole } from "@laganda/shared";

const date = (value: Date | string) => new Date(value);
const dateOrNull = (value: Date | string | null) => (value === null ? null : new Date(value));
const uuidArray = (ids: readonly string[]): SQL =>
  sql`string_to_array(${[...new Set(ids)].join(",")}, ',')::uuid[]`;

// --- The switches -------------------------------------------------------------------------

export async function plansOn(tx: Tx, clubId: string, groupId: string | null): Promise<boolean> {
  const { rows } = await tx.execute<{ is_on: boolean }>(sql`
    SELECT is_on FROM public.development_plan_switches
    WHERE club_id = ${clubId} AND group_id IS NOT DISTINCT FROM ${groupId}::uuid`);
  return rows[0]?.is_on ?? false;
}

export async function setPlansOn(
  tx: Tx,
  clubId: string,
  groupId: string | null,
  on: boolean,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.development_plan_switches (club_id, group_id, is_on, off_since)
    VALUES (${clubId}, ${groupId}::uuid, ${on}, ${on ? null : sql`now()`})
    ON CONFLICT (club_id, group_id) DO UPDATE SET is_on = excluded.is_on,
      off_since = excluded.off_since`);
}

// --- Whose plan ---------------------------------------------------------------------------

/** The person asked for, when the caller is them or a guardian while they are under 18. */
export async function subject(
  tx: Tx,
  viewerId: string,
  personId: string,
): Promise<{ personId: string; self: boolean; birthDate: string | null } | null> {
  const { rows } = await tx.execute<{ birth_date: string | null }>(sql`
    SELECT p.birth_date::text AS birth_date FROM public.people p
    WHERE p.id = ${personId}::uuid
      AND p.id = ANY ((SELECT app.development_people())::uuid[])`);
  const row = rows[0];
  return row ? { personId, self: personId === viewerId, birthDate: row.birth_date } : null;
}

export interface TeamRow {
  clubId: string;
  clubName: string;
  groupId: string;
  groupName: string;
  leaderIds: string[];
}
/** The teams a person takes part in that use plans. */
export async function teamsOf(tx: Tx, personId: string): Promise<TeamRow[]> {
  const { rows } = await tx.execute<TeamRow & Record<string, unknown>>(sql`
    SELECT club_id AS "clubId", club_name AS "clubName", group_id AS "groupId",
      group_name AS "groupName", leader_ids AS "leaderIds"
    FROM app.development_teams(${personId}::uuid)`);
  return rows;
}

export interface OwnPlanRow {
  planId: string;
  clubId: string;
  clubName: string;
  ended: boolean;
  personYes: boolean;
  guardianYes: boolean;
  /** Read only: ended, or turned off. */
  closed: boolean;
  deletedAt: Date | null;
  groupIds: string[];
}
/** A person's plans in every club, for them and their guardians. */
export async function plansOf(tx: Tx, personId: string): Promise<OwnPlanRow[]> {
  const { rows } = await tx.execute<
    Omit<OwnPlanRow, "deletedAt"> & { deletedAt: Date | string | null }
  >(sql`
    SELECT plan_id AS "planId", club_id AS "clubId", club_name AS "clubName", ended,
      person_yes AS "personYes", guardian_yes AS "guardianYes", closed,
      deleted_at AS "deletedAt", group_ids AS "groupIds"
    FROM app.development_plans_of(${personId}::uuid)`);
  return rows.map((r) => ({ ...r, deletedAt: dateOrNull(r.deletedAt) }));
}

export interface PlanRow {
  id: string;
  personId: string;
  ended: boolean;
  personYes: boolean;
  guardianYes: boolean;
  birthDate: string | null;
  createdAt: Date;
  /** The day chosen for the next follow-up, while it has not passed where the club is. */
  nextOn: string | null;
}
const PLAN = sql`p.id, p.person_id AS "personId", p.status = 'ended' AS ended,
  p.person_yes_at IS NOT NULL AS "personYes", p.guardian_yes_at IS NOT NULL AS "guardianYes",
  p.created_at AS "createdAt",
  (SELECT p.next_on::text FROM public.clubs k WHERE k.id = p.club_id
    AND p.next_on >= (now() AT TIME ZONE k.time_zone)::date) AS "nextOn"`;

export async function findPlan(
  tx: Tx,
  where: { id: string } | { personId: string; clubId: string },
  lock = false,
): Promise<Omit<PlanRow, "birthDate"> | null> {
  const { rows } = await tx.execute<Omit<PlanRow, "birthDate"> & Record<string, unknown>>(sql`
    SELECT ${PLAN} FROM public.development_plans p
    WHERE ${
      "id" in where
        ? sql`p.id = ${where.id}::uuid`
        : sql`p.club_id = ${where.clubId}::uuid AND p.person_id = ${where.personId}::uuid`
    } ${lock ? sql`FOR UPDATE` : sql``}`);
  const row = rows[0];
  return row ? { ...row, createdAt: date(row.createdAt) } : null;
}

export async function insertPlan(
  tx: Tx,
  values: { id: string; clubId: string; personId: string },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.development_plans (id, club_id, person_id)
    VALUES (${values.id}::uuid, ${values.clubId}::uuid, ${values.personId}::uuid)`);
}

/** Started again within the 30 days: as it was, with a new yes and a new choice of team. */
export async function reopenPlan(tx: Tx, planId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.development_plans SET status = 'open', ended_at = NULL, changed_at = now()
    WHERE id = ${planId}::uuid`);
}

export async function giveYes(
  tx: Tx,
  planId: string,
  yes: { by: string; guardian: boolean; textVersion: number },
): Promise<void> {
  await tx.execute(
    yes.guardian
      ? sql`UPDATE public.development_plans SET guardian_yes_at = now(),
          guardian_yes_text = ${yes.textVersion}, guardian_yes_by_person_id = ${yes.by}::uuid
        WHERE id = ${planId}::uuid`
      : sql`UPDATE public.development_plans SET person_yes_at = now(),
          person_yes_text = ${yes.textVersion} WHERE id = ${planId}::uuid`,
  );
}

/** Everybody needed has said yes: offers from its teams have been answered. */
export async function planOpened(tx: Tx, planId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.development_plans SET opened_at = coalesce(opened_at, now()), changed_at = now()
    WHERE id = ${planId}::uuid`);
  await tx.execute(sql`
    DELETE FROM public.development_plan_offers o USING public.development_plan_groups pg
    WHERE pg.plan_id = ${planId}::uuid AND o.group_id = pg.group_id AND o.person_id = pg.person_id`);
}

/** The person is asked now, so the daily job does not ask again. */
export async function personAsked(tx: Tx, planId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.development_plans SET asked_at = now() WHERE id = ${planId}::uuid`);
}

/** Hidden from the leaders at once; the yes is taken back. */
export async function endPlan(tx: Tx, planId: string): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.development_plan_groups WHERE plan_id = ${planId}::uuid`);
  await tx.execute(sql`
    UPDATE public.development_plans SET status = 'ended', ended_at = now(), person_yes_at = NULL,
      person_yes_text = NULL, guardian_yes_at = NULL, guardian_yes_text = NULL,
      guardian_yes_by_person_id = NULL, asked_at = NULL, next_on = NULL, next_chosen_on = NULL
    WHERE id = ${planId}::uuid`);
}

// --- The next follow-up (part C) ---------------------------------------------------------------

/** Whether the day could be chosen: after today, where the club is, and at most `ahead` days on. */
export async function chooseNextFollowup(
  tx: Tx,
  planId: string,
  day: string,
  ahead: number,
): Promise<boolean> {
  const { rowCount } = await tx.execute(sql`
    UPDATE public.development_plans p SET next_on = ${day}::date, next_chosen_on = t.today
    FROM (SELECT id, (now() AT TIME ZONE time_zone)::date AS today FROM public.clubs) t
    WHERE p.id = ${planId}::uuid AND t.id = p.club_id
      AND ${day}::date > t.today AND ${day}::date <= t.today + ${ahead}::int`);
  return (rowCount ?? 0) > 0;
}

export async function clearNextFollowup(tx: Tx, planId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.development_plans SET next_on = NULL, next_chosen_on = NULL
    WHERE id = ${planId}::uuid AND next_on IS NOT NULL`);
}

export interface TemplateRow {
  id: string;
  name: string;
  questions: string[];
}
/** The club's templates for a follow-up, by name. */
export async function templates(tx: Tx, clubId: string, limit: number): Promise<TemplateRow[]> {
  const { rows } = await tx.execute<TemplateRow & Record<string, unknown>>(sql`
    SELECT id, name, questions FROM public.development_followup_templates
    WHERE club_id = ${clubId}::uuid ORDER BY lower(name), id LIMIT ${limit}`);
  return rows;
}

const questionArray = (questions: readonly string[]): SQL =>
  sql`ARRAY(SELECT q FROM jsonb_array_elements_text(${JSON.stringify(questions)}::jsonb)
    WITH ORDINALITY AS x(q, n) ORDER BY n)`;

export async function insertTemplate(
  tx: Tx,
  clubId: string,
  { id, name, questions }: TemplateRow,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.development_followup_templates (id, club_id, name, questions)
    VALUES (${id}::uuid, ${clubId}::uuid, ${name}, ${questionArray(questions)})`);
}

export async function updateTemplate(
  tx: Tx,
  clubId: string,
  { id, name, questions }: TemplateRow,
): Promise<boolean> {
  const { rowCount } = await tx.execute(sql`
    UPDATE public.development_followup_templates
    SET name = ${name}, questions = ${questionArray(questions)}
    WHERE id = ${id}::uuid AND club_id = ${clubId}::uuid`);
  return (rowCount ?? 0) > 0;
}

export async function deleteTemplate(tx: Tx, clubId: string, id: string): Promise<boolean> {
  const { rowCount } = await tx.execute(sql`
    DELETE FROM public.development_followup_templates
    WHERE id = ${id}::uuid AND club_id = ${clubId}::uuid`);
  return (rowCount ?? 0) > 0;
}

/** Something in it was written now. */
/**
 * Something was written in it. `followedUpOn`: the day of a follow-up, which
 * takes away the day of the next one unless that was chosen later.
 */
export async function touchPlan(
  tx: Tx,
  planId: string,
  followedUpOn: string | null = null,
): Promise<void> {
  // Null while no day is chosen: then both stay null.
  const waits = sql`${followedUpOn}::date IS NULL OR ${followedUpOn}::date < next_chosen_on`;
  await tx.execute(sql`
    UPDATE public.development_plans SET changed_at = now(),
      next_on = CASE WHEN ${waits} THEN next_on END,
      next_chosen_on = CASE WHEN ${waits} THEN next_chosen_on END
    WHERE id = ${planId}::uuid`);
}

/** Whether the team was added; false: it is there already. */
export async function addTeam(
  tx: Tx,
  values: {
    clubId: string;
    planId: string;
    personId: string;
    groupId: string;
    by: string;
    knownLeaders: readonly string[];
  },
): Promise<boolean> {
  const { rowCount } = await tx.execute(sql`
    INSERT INTO public.development_plan_groups
      (club_id, plan_id, person_id, group_id, chosen_by_person_id, known_leaders)
    VALUES (${values.clubId}::uuid, ${values.planId}::uuid, ${values.personId}::uuid,
      ${values.groupId}::uuid, ${values.by}::uuid, ${uuidArray(values.knownLeaders)})
    ON CONFLICT (plan_id, group_id) DO NOTHING`);
  return (rowCount ?? 0) > 0;
}

export async function removeTeam(tx: Tx, planId: string, groupId: string): Promise<boolean> {
  const { rowCount } = await tx.execute(sql`
    DELETE FROM public.development_plan_groups
    WHERE plan_id = ${planId}::uuid AND group_id = ${groupId}::uuid`);
  return (rowCount ?? 0) > 0;
}

export async function planTeams(
  tx: Tx,
  planId: string,
): Promise<{ groupId: string; groupName: string }[]> {
  const { rows } = await tx.execute<{ groupId: string; groupName: string }>(sql`
    SELECT g.id AS "groupId", g.name AS "groupName" FROM public.development_plan_groups pg
    JOIN public.groups g ON g.id = pg.group_id AND g.club_id = pg.club_id
    WHERE pg.plan_id = ${planId}::uuid ORDER BY g.name, g.id`);
  return rows;
}

export interface ReaderRow {
  personId: string;
  as: DevelopmentRole;
  groupId: string | null;
}
/** Who reads it now. */
export async function audience(tx: Tx, planId: string): Promise<ReaderRow[]> {
  const { rows } = await tx.execute<ReaderRow & Record<string, unknown>>(sql`
    SELECT person_id AS "personId", reads_as AS "as", group_id AS "groupId"
    FROM app.development_plan_audience(${planId}::uuid)`);
  return rows;
}

// --- The conversation (part B) -----------------------------------------------------------------

/** The plan's chat, waiting for whoever is opening it. */
export async function lockChat(tx: Tx, planId: string): Promise<string | null> {
  const { rows } = await tx.execute<{ chat_id: string | null }>(sql`
    SELECT chat_id FROM public.development_plans WHERE id = ${planId}::uuid FOR UPDATE`);
  return rows[0]?.chat_id ?? null;
}

export async function setChat(tx: Tx, planId: string, chatId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.development_plans SET chat_id = ${chatId}::uuid WHERE id = ${planId}::uuid`);
}

/** Everybody who reads the conversation now, and from when (null: all of it). */
export async function conversationReaders(
  tx: Tx,
  planId: string,
): Promise<{ personId: string; as: DevelopmentRole; from: Date | null }[]> {
  const { rows } = await tx.execute<{
    personId: string;
    as: DevelopmentRole;
    from: Date | string | null;
  }>(sql`
    SELECT person_id AS "personId", reads_as AS "as",
      CASE WHEN isfinite(readable_from) THEN readable_from END AS "from"
    FROM app.development_conversation_readers(${planId}::uuid)
    WHERE readable_from IS NOT NULL ORDER BY person_id`);
  return rows.map((r) => ({ ...r, from: dateOrNull(r.from) }));
}

export async function lastRead(tx: Tx, planId: string, personId: string): Promise<string | null> {
  const { rows } = await tx.execute<{ last: string }>(sql`
    SELECT last_read_message_id AS last FROM public.development_plan_reads
    WHERE plan_id = ${planId}::uuid AND person_id = ${personId}::uuid`);
  return rows[0]?.last ?? null;
}

/** Forward only. */
export async function setLastRead(
  tx: Tx,
  row: { clubId: string; planId: string; personId: string; messageId: string },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.development_plan_reads (club_id, plan_id, person_id, last_read_message_id)
    VALUES (${row.clubId}::uuid, ${row.planId}::uuid, ${row.personId}::uuid, ${row.messageId}::uuid)
    ON CONFLICT (plan_id, person_id) DO UPDATE
      SET last_read_message_id = excluded.last_read_message_id
      WHERE development_plan_reads.last_read_message_id < excluded.last_read_message_id`);
}

/** Which of these goals the plan still has. */
export async function goalsThere(
  tx: Tx,
  planId: string,
  goalIds: readonly string[],
): Promise<Set<string>> {
  if (goalIds.length === 0) return new Set();
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT g.id FROM public.development_goals g
    WHERE g.id = ANY (${uuidArray(goalIds)}) AND g.plan_id = ${planId}::uuid`);
  return new Set(rows.map((r) => r.id));
}

/** Messages somebody has written in others' plans that they still read. For a job. */
export async function messagesWrittenBy(
  tx: Tx,
  clubId: string,
  personId: string,
): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT m.id FROM public.chat_messages m
    JOIN public.development_plans p ON p.club_id = m.club_id AND p.chat_id = m.chat_id
      AND p.person_id <> m.sender_person_id
    JOIN LATERAL app.development_conversation_readers(p.id) r
      ON r.person_id = m.sender_person_id AND r.readable_from <= m.created_at
    WHERE m.club_id = ${clubId}::uuid AND m.sender_person_id = ${personId}::uuid
      AND m.sealed IS NOT NULL ORDER BY m.id`);
  return rows.map((r) => r.id);
}

// --- Offers ---------------------------------------------------------------------------------

export interface OfferRow {
  id: string;
  clubId: string;
  groupId: string;
  offeredBy: string;
  createdAt: Date;
}
const OPEN_OFFER = sql`o.declined_at IS NULL AND o.created_at > now() - interval '30 days'`;

export async function offersTo(tx: Tx, personId: string): Promise<OfferRow[]> {
  const { rows } = await tx.execute<OfferRow & Record<string, unknown>>(sql`
    SELECT o.id, o.club_id AS "clubId", o.group_id AS "groupId",
      o.offered_by_person_id AS "offeredBy", o.created_at AS "createdAt"
    FROM public.development_plan_offers o
    WHERE o.person_id = ${personId}::uuid AND ${OPEN_OFFER} ORDER BY o.id LIMIT 50`);
  return rows.map((r) => ({ ...r, createdAt: date(r.createdAt) }));
}

/** An open offer to the caller or their child under 18; not one that they made. */
export async function offerToAnswer(
  tx: Tx,
  offerId: string,
): Promise<{ clubId: string; personId: string } | null> {
  const { rows } = await tx.execute<{ clubId: string; personId: string }>(sql`
    SELECT o.club_id AS "clubId", o.person_id AS "personId"
    FROM public.development_plan_offers o WHERE o.id = ${offerId}::uuid AND ${OPEN_OFFER}
      AND o.person_id = ANY ((SELECT app.development_people())::uuid[])`);
  return rows[0] ?? null;
}

/** A no is to the team: every offer from it. */
export async function declineOffers(tx: Tx, offerId: string, personId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.development_plan_offers o SET declined_at = now()
    WHERE o.person_id = ${personId}::uuid AND o.declined_at IS NULL AND o.group_id = (
      SELECT x.group_id FROM public.development_plan_offers x WHERE x.id = ${offerId}::uuid)`);
}

export async function offer(
  tx: Tx,
  groupId: string,
  personId: string,
): Promise<{ offered: boolean; tell: string | null }> {
  const { rows } = await tx.execute<{ offered: boolean; tell: string | null }>(
    sql`SELECT offered, tell FROM app.offer_development_plan(${groupId}::uuid, ${personId}::uuid)`,
  );
  return rows[0]!;
}

/** The caller's own, the same whatever was answered. */
export async function sentOffers(
  tx: Tx,
  groupId: string,
  by: string,
  page: { cursor: string | null; limit: number },
): Promise<{ id: string; personId: string; createdAt: Date }[]> {
  const { rows } = await tx.execute<{ id: string; personId: string; createdAt: Date | string }>(sql`
    SELECT o.id, o.person_id AS "personId", o.created_at AS "createdAt"
    FROM public.development_plan_offers o
    WHERE o.offered_by_person_id = ${by}::uuid AND o.group_id = ${groupId}::uuid
      AND o.created_at > now() - interval '30 days'
      ${page.cursor ? sql`AND o.id < ${page.cursor}::uuid` : sql``}
    ORDER BY o.id DESC LIMIT ${page.limit}`);
  return rows.map((r) => ({ ...r, createdAt: date(r.createdAt) }));
}

export async function teamPlans(
  tx: Tx,
  groupId: string,
  page: { cursor: string | null; limit: number },
): Promise<{ id: string; personId: string; changedAt: Date }[]> {
  const { rows } = await tx.execute<{ id: string; personId: string; changedAt: Date | string }>(sql`
    SELECT plan_id AS id, person_id AS "personId", changed_at AS "changedAt"
    FROM app.team_development_plans(${groupId}::uuid, ${page.cursor}::uuid, ${page.limit})`);
  return rows.map((r) => ({ ...r, changedAt: date(r.changedAt) }));
}

// --- Goals ------------------------------------------------------------------------------------

export interface GoalRow {
  id: string;
  status: DevelopmentGoalStatus;
  sealed: string;
  proposedBy: string;
  proposedAs: DevelopmentRole;
  /** Somebody else has changed the words since. */
  reworded: boolean;
  createdAt: Date;
  agreedAt: Date | null;
  closedAt: Date | null;
  /** Less than a day old. */
  fresh: boolean;
}
type GoalDbRow = Omit<GoalRow, "createdAt" | "agreedAt" | "closedAt"> & {
  createdAt: Date | string;
  agreedAt: Date | string | null;
  closedAt: Date | string | null;
};
const toGoal = (r: GoalDbRow): GoalRow => ({
  ...r,
  createdAt: date(r.createdAt),
  agreedAt: dateOrNull(r.agreedAt),
  closedAt: dateOrNull(r.closedAt),
});
const GOAL = sql`g.id, g.status, g.sealed, g.proposed_by_person_id AS "proposedBy",
  g.proposed_as AS "proposedAs", g.reworded, g.created_at AS "createdAt", g.agreed_at AS "agreedAt",
  g.closed_at AS "closedAt", g.created_at > now() - interval '1 day' AS fresh`;

/** The active ones first, then what is proposed, then the rest, newest first. */
export async function goals(tx: Tx, planId: string): Promise<GoalRow[]> {
  const { rows } = await tx.execute<GoalDbRow & Record<string, unknown>>(sql`
    SELECT ${GOAL} FROM public.development_goals g
    WHERE g.club_id = app.current_club_id() AND g.plan_id = ${planId}::uuid
    ORDER BY CASE g.status WHEN 'active' THEN 0 WHEN 'proposed' THEN 1 ELSE 2 END, g.id DESC`);
  return rows.map(toGoal);
}

export async function findGoal(tx: Tx, planId: string, goalId: string): Promise<GoalRow | null> {
  const { rows } = await tx.execute<GoalDbRow & Record<string, unknown>>(sql`
    SELECT ${GOAL} FROM public.development_goals g
    WHERE g.id = ${goalId}::uuid AND g.plan_id = ${planId}::uuid`);
  return rows[0] ? toGoal(rows[0]) : null;
}

export async function goalCounts(
  tx: Tx,
  planId: string,
): Promise<{ active: number; proposed: number; all: number }> {
  const { rows } = await tx.execute<{ active: number; proposed: number; all: number }>(sql`
    SELECT count(*) FILTER (WHERE status = 'active')::int AS active,
      count(*) FILTER (WHERE status = 'proposed')::int AS proposed, count(*)::int AS all
    FROM public.development_goals
    WHERE club_id = app.current_club_id() AND plan_id = ${planId}::uuid`);
  return rows[0]!;
}

export async function insertGoal(
  tx: Tx,
  values: {
    id: string;
    clubId: string;
    planId: string;
    sealed: string;
    by: string;
    as: DevelopmentRole;
    active: boolean;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.development_goals (id, club_id, plan_id, status, sealed,
      proposed_by_person_id, proposed_as, agreed_by_person_id, agreed_at)
    VALUES (${values.id}::uuid, ${values.clubId}::uuid, ${values.planId}::uuid,
      ${values.active ? "active" : "proposed"}, ${values.sealed}, ${values.by}::uuid, ${values.as},
      ${values.active ? values.by : null}::uuid, ${values.active ? sql`now()` : null})`);
}

/** `reworded`: by somebody else than the proposer, with other words. Said once, it stays. */
export async function writeGoal(
  tx: Tx,
  goalId: string,
  { sealed, reworded }: { sealed: string; reworded: boolean },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.development_goals SET sealed = ${sealed}, written_at = now(),
      reworded = reworded OR ${reworded}
    WHERE id = ${goalId}::uuid`);
}

export async function setGoalStatus(
  tx: Tx,
  goalId: string,
  status: "active" | "reached" | "closed",
  by: string,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.development_goals SET status = ${status},
      agreed_at = coalesce(agreed_at, now()),
      agreed_by_person_id = coalesce(agreed_by_person_id, ${by}::uuid),
      closed_at = ${status === "active" ? null : sql`now()`}
    WHERE id = ${goalId}::uuid`);
}

export async function deleteGoal(tx: Tx, goalId: string): Promise<void> {
  await tx.execute(sql`DELETE FROM public.development_goals WHERE id = ${goalId}::uuid`);
}

/** What is under a goal: one of the four. */
export interface GoalItem {
  versionId: string | null;
  programmeId: string | null;
  workId: string | null;
  badgeId: string | null;
}
export interface GoalItemRow extends GoalItem {
  goalId: string;
}
export async function goalItems(
  tx: Tx,
  where: { planId: string } | { goalId: string },
): Promise<GoalItemRow[]> {
  const { rows } = await tx.execute<GoalItemRow & Record<string, unknown>>(sql`
    SELECT i.goal_id AS "goalId", i.training_version_id AS "versionId",
      i.programme_id AS "programmeId", i.work_id AS "workId", i.badge_id AS "badgeId"
    FROM public.development_goal_items i
    WHERE i.club_id = app.current_club_id() AND ${
      "planId" in where
        ? sql`i.plan_id = ${where.planId}::uuid`
        : sql`i.goal_id = ${where.goalId}::uuid`
    } ORDER BY i.goal_id, i.position`);
  return rows;
}

export async function putGoalItems(
  tx: Tx,
  ref: { clubId: string; planId: string; goalId: string },
  items: readonly Partial<GoalItem>[],
): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.development_goal_items
    WHERE club_id = app.current_club_id() AND goal_id = ${ref.goalId}::uuid`);
  if (items.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.development_goal_items
      (club_id, plan_id, goal_id, position, training_version_id, programme_id, work_id, badge_id)
    SELECT ${ref.clubId}::uuid, ${ref.planId}::uuid, ${ref.goalId}::uuid, x.position,
      x.version_id, x.programme_id, x.work_id, x.badge_id
    FROM jsonb_to_recordset(${JSON.stringify(
      items.map((i, position) => ({
        position,
        version_id: i.versionId,
        programme_id: i.programmeId,
        work_id: i.workId,
        badge_id: i.badgeId,
      })),
    )}::jsonb) AS x (position integer, version_id uuid, programme_id uuid, work_id uuid,
      badge_id uuid)`);
}

// --- Follow-ups --------------------------------------------------------------------------------

export interface FollowupRow {
  id: string;
  goalId: string | null;
  authorId: string;
  writtenAs: DevelopmentRole;
  day: string;
  sealed: string;
  createdAt: Date;
  fresh: boolean;
}
const FOLLOWUP = sql`f.id, f.goal_id AS "goalId", f.author_person_id AS "authorId",
  f.written_as AS "writtenAs", f.day::text AS day, f.sealed, f.created_at AS "createdAt",
  f.created_at > now() - interval '1 day' AS fresh`;

export async function followups(
  tx: Tx,
  planId: string,
  page: { cursor: string | null; limit: number },
): Promise<FollowupRow[]> {
  const { rows } = await tx.execute<FollowupRow & Record<string, unknown>>(sql`
    SELECT ${FOLLOWUP} FROM public.development_followups f
    WHERE f.club_id = app.current_club_id() AND f.plan_id = ${planId}::uuid
      ${page.cursor ? sql`AND f.id < ${page.cursor}::uuid` : sql``}
    ORDER BY f.id DESC LIMIT ${page.limit}`);
  return rows.map((r) => ({ ...r, createdAt: date(r.createdAt) }));
}

export async function findFollowup(
  tx: Tx,
  planId: string,
  followupId: string,
): Promise<FollowupRow | null> {
  const { rows } = await tx.execute<FollowupRow & Record<string, unknown>>(sql`
    SELECT ${FOLLOWUP} FROM public.development_followups f
    WHERE f.id = ${followupId}::uuid AND f.plan_id = ${planId}::uuid`);
  const row = rows[0];
  return row ? { ...row, createdAt: date(row.createdAt) } : null;
}

export async function followupCount(tx: Tx, planId: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.development_followups
    WHERE club_id = app.current_club_id() AND plan_id = ${planId}::uuid`);
  return rows[0]!.n;
}

/** The day it is at the club, and whether another is one to write about: the last year. */
export async function followupDay(
  tx: Tx,
  clubId: string,
  asked: string | null,
): Promise<string | null> {
  const { rows } = await tx.execute<{ today: string; fits: boolean }>(sql`
    SELECT t.today::text AS today, ${asked}::date IS NULL
      OR ${asked}::date BETWEEN t.today - 366 AND t.today AS fits
    FROM (SELECT (now() AT TIME ZONE time_zone)::date AS today FROM public.clubs
      WHERE id = ${clubId}::uuid) t`);
  const { today, fits } = rows[0]!;
  return fits ? (asked ?? today) : null;
}

/** Whether it was written; false: the ID is taken (the same request again). */
export async function insertFollowup(
  tx: Tx,
  values: {
    id: string;
    clubId: string;
    planId: string;
    goalId: string | null;
    by: string;
    as: DevelopmentRole;
    day: string;
    sealed: string;
  },
): Promise<boolean> {
  const { rowCount } = await tx.execute(sql`
    INSERT INTO public.development_followups
      (id, club_id, plan_id, goal_id, author_person_id, written_as, day, sealed)
    VALUES (${values.id}::uuid, ${values.clubId}::uuid, ${values.planId}::uuid,
      ${values.goalId}::uuid, ${values.by}::uuid, ${values.as}, ${values.day}::date,
      ${values.sealed})
    ON CONFLICT (id) DO NOTHING`);
  return (rowCount ?? 0) > 0;
}

export async function writeFollowup(tx: Tx, id: string, sealed: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.development_followups SET sealed = ${sealed} WHERE id = ${id}::uuid`);
}
export async function deleteFollowup(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`DELETE FROM public.development_followups WHERE id = ${id}::uuid`);
}

// --- A leader's draft ----------------------------------------------------------------------------

export interface DraftRow {
  id: string;
  goalId: string | null;
  sealed: string;
  createdAt: Date;
  updatedAt: Date;
}
/** The caller's own, for 14 days: row-level security shows it to nobody else. */
export async function draft(tx: Tx, planId: string, me: string): Promise<DraftRow | null> {
  const { rows } = await tx.execute<DraftRow & Record<string, unknown>>(sql`
    SELECT d.id, d.goal_id AS "goalId", d.sealed, d.created_at AS "createdAt",
      d.updated_at AS "updatedAt"
    FROM public.development_drafts d
    WHERE d.plan_id = ${planId}::uuid AND d.author_person_id = ${me}::uuid
      AND d.created_at > now() - interval '14 days'`);
  const row = rows[0];
  return row ? { ...row, createdAt: date(row.createdAt), updatedAt: date(row.updatedAt) } : null;
}

export async function putDraft(
  tx: Tx,
  values: {
    id: string;
    clubId: string;
    planId: string;
    goalId: string | null;
    by: string;
    sealed: string;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.development_drafts (id, club_id, plan_id, author_person_id, goal_id, sealed)
    VALUES (${values.id}::uuid, ${values.clubId}::uuid, ${values.planId}::uuid, ${values.by}::uuid,
      ${values.goalId}::uuid, ${values.sealed})`);
}
export async function rewriteDraft(
  tx: Tx,
  id: string,
  values: { goalId: string | null; sealed: string },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.development_drafts SET goal_id = ${values.goalId}::uuid, sealed = ${values.sealed}
    WHERE id = ${id}::uuid`);
}
export async function deleteDraft(tx: Tx, planId: string, me: string): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.development_drafts
    WHERE plan_id = ${planId}::uuid AND author_person_id = ${me}::uuid`);
}

// --- "Download my data" ------------------------------------------------------------------------------

export interface ExportPlanRow {
  id: string;
  clubId: string;
  ended: boolean;
  personYesAt: Date | null;
  personYesText: number | null;
  guardianYesAt: Date | null;
  guardianYesText: number | null;
  createdAt: Date;
  groupIds: string[];
  chatId: string | null;
  nextFollowupOn: string | null;
}
export async function exportPlans(
  tx: Tx,
  clubId: string,
  personId: string,
): Promise<ExportPlanRow[]> {
  const { rows } = await tx.execute<ExportPlanRow & Record<string, unknown>>(sql`
    SELECT p.id, p.club_id AS "clubId", p.status = 'ended' AS ended,
      p.person_yes_at AS "personYesAt", p.person_yes_text AS "personYesText",
      p.guardian_yes_at AS "guardianYesAt", p.guardian_yes_text AS "guardianYesText",
      p.created_at AS "createdAt", p.chat_id AS "chatId", p.next_on::text AS "nextFollowupOn",
      ARRAY(SELECT pg.group_id FROM public.development_plan_groups pg
        WHERE pg.plan_id = p.id) AS "groupIds"
    FROM public.development_plans p
    WHERE p.club_id = ${clubId}::uuid AND p.person_id = ${personId}::uuid`);
  return rows.map((r) => ({
    ...r,
    personYesAt: dateOrNull(r.personYesAt),
    guardianYesAt: dateOrNull(r.guardianYesAt),
    createdAt: date(r.createdAt),
  }));
}

/** Whether whoever asked for a file is the person, or a guardian while they are under 18, or may be. */
export async function exportsAs(
  tx: Tx,
  requesterId: string,
  personId: string,
): Promise<"person" | "guardian" | null> {
  if (requesterId === personId) return "person";
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.guardianships g JOIN public.people p ON p.id = g.ward_person_id
    WHERE g.guardian_person_id = ${requesterId}::uuid AND g.ward_person_id = ${personId}::uuid
      AND g.status = 'active' AND g.valid_to IS NULL AND g.kind IN ('parent', 'legal_guardian')
      AND (p.birth_date IS NULL OR extract(year FROM age(
        (now() AT TIME ZONE 'UTC')::date::timestamp, p.birth_date::timestamp))
          < app.adult_age(NULL))`);
  return rows.length > 0 ? "guardian" : null;
}

/** What somebody has written in others' plans that they still read. For a job. */
export async function writtenBy(tx: Tx, clubId: string, personId: string): Promise<FollowupRow[]> {
  const { rows } = await tx.execute<FollowupRow & Record<string, unknown>>(sql`
    SELECT ${FOLLOWUP} FROM public.development_followups f
    WHERE f.club_id = ${clubId}::uuid AND f.author_person_id = ${personId}::uuid
      AND f.written_as = 'leader'
      AND EXISTS (SELECT 1 FROM app.development_plan_audience(f.plan_id) a
        WHERE a.person_id = f.author_person_id)
    ORDER BY f.id`);
  return rows.map((r) => ({ ...r, createdAt: date(r.createdAt) }));
}
