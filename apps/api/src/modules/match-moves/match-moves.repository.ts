// SPDX-License-Identifier: AGPL-3.0-only
// SQL of moving a match between clubs (P3.42 part D). A request is the asking
// club's; the asked club reaches its own part through the app.match_move*
// functions of migration 0231 and has no row of its own.

import { type SQL, sql, type Tx } from "@laganda/db";
import {
  MATCH_MOVE_LIMITS,
  type MatchMoveOutcome,
  type MatchMoveReason,
  type MatchMoveState,
} from "@laganda/shared";

import type { ForumAuthorRow } from "../authorization/index.ts";

const iso = (value: Date) => value.toISOString();
const uuids = (ids: readonly string[]) =>
  sql`ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)`;

/** Another club's leader: a name, or null ("a leader of the team"). */
export type LeaderRow = Pick<ForumAuthorRow, "givenName" | "familyName"> | null;

export interface TimeRow {
  id: string;
  startsAt: Date;
  endsAt: Date;
}
export interface TeamRow {
  id: string;
  otherClubId: string | null;
  otherGroupId: string | null;
  linkName: string | null;
  removed: boolean;
  answeredAt: Date | null;
  nameSealed: string | null;
  roleSealed: string | null;
  confirmed: boolean;
  answers: { timeId: string; can: boolean }[];
}
export interface MoveRow {
  id: string;
  activityId: string;
  state: MatchMoveState;
  reason: MatchMoveReason;
  wordsSealed: string | null;
  from: { startsAt: Date; endsAt: Date };
  expiresAt: Date;
  askedById: string | null;
  askedAt: Date;
  chosenTimeId: string | null;
  times: TimeRow[];
  teams: TeamRow[];
}

interface MoveDb extends Record<string, unknown> {
  id: string;
  activity_id: string;
  state: MatchMoveState;
  reason: MatchMoveReason;
  words_sealed: string | null;
  from_starts_at: string;
  from_ends_at: string;
  expires_at: string;
  asked_by_person_id: string | null;
  created_at: string;
  chosen_time_id: string | null;
  times: { id: string; startsAt: string; endsAt: string }[] | null;
  teams:
    | (Omit<TeamRow, "answeredAt" | "answers"> & {
        answeredAt: string | null;
        answers: TeamRow["answers"] | null;
      })[]
    | null;
}

const toTime = (t: { id: string; startsAt: string; endsAt: string }): TimeRow => ({
  id: t.id,
  startsAt: new Date(t.startsAt),
  endsAt: new Date(t.endsAt),
});

const toMove = (r: MoveDb): MoveRow => ({
  id: r.id,
  activityId: r.activity_id,
  state: r.state,
  reason: r.reason,
  wordsSealed: r.words_sealed,
  from: { startsAt: new Date(r.from_starts_at), endsAt: new Date(r.from_ends_at) },
  expiresAt: new Date(r.expires_at),
  askedById: r.asked_by_person_id,
  askedAt: new Date(r.created_at),
  chosenTimeId: r.chosen_time_id,
  times: (r.times ?? []).map(toTime),
  teams: (r.teams ?? []).map((t) => ({
    ...t,
    answeredAt: t.answeredAt ? new Date(t.answeredAt) : null,
    answers: t.answers ?? [],
  })),
});

/** The activity's latest request, whole: an open one is always the latest. */
export async function latestMove(
  tx: Tx,
  clubId: string,
  activityId: string,
): Promise<MoveRow | null> {
  const { rows } = await tx.execute<MoveDb>(sql`
    SELECT m.id, m.activity_id, m.state, m.reason, m.words_sealed,
      m.from_starts_at::text AS from_starts_at, m.from_ends_at::text AS from_ends_at,
      m.expires_at::text AS expires_at, m.asked_by_person_id, m.created_at::text AS created_at,
      m.chosen_time_id,
      (SELECT jsonb_agg(jsonb_build_object('id', x.id, 'startsAt', x.starts_at, 'endsAt', x.ends_at)
          ORDER BY x.starts_at)
        FROM public.match_move_times x WHERE x.club_id = m.club_id AND x.move_id = m.id) AS times,
      (SELECT jsonb_agg(jsonb_build_object('id', t.id, 'otherClubId', t.other_club_id,
          'otherGroupId', t.other_group_id, 'linkName', t.link_name,
          'removed', t.removed_at IS NOT NULL, 'answeredAt', t.answered_at,
          'nameSealed', t.answered_name_sealed, 'roleSealed', t.answered_role_sealed,
          'confirmed', t.confirmed_at IS NOT NULL,
          'answers', (SELECT jsonb_agg(jsonb_build_object('timeId', w.time_id, 'can', w.can))
            FROM public.match_move_answers w WHERE w.club_id = t.club_id AND w.team_id = t.id))
          ORDER BY t.id)
        FROM public.match_move_teams t WHERE t.club_id = m.club_id AND t.move_id = m.id) AS teams
    FROM public.match_moves m
    WHERE m.club_id = ${clubId} AND m.activity_id = ${activityId}
    ORDER BY m.id DESC LIMIT 1`);
  return rows[0] ? toMove(rows[0]) : null;
}

/** The open request about an activity, for its own page (match_moves_one_open). */
export const openMoveSql = (clubId: string, activityId: string): SQL => sql`(
  SELECT jsonb_build_object('id', m.id, 'state', m.state, 'agreed', CASE WHEN x.id IS NOT NULL
    THEN jsonb_build_object('startsAt', x.starts_at, 'endsAt', x.ends_at) END)
  FROM public.match_moves m
  LEFT JOIN public.match_move_times x ON x.club_id = m.club_id AND x.id = m.chosen_time_id
  WHERE m.club_id = ${clubId} AND m.activity_id = ${activityId}
    AND m.state IN ('open', 'applying') AND m.expires_at > now())`;

/** The asked teams in Laganda by question: names, and who answered. */
export async function askedTeams(
  tx: Tx,
  moveId: string,
): Promise<Map<string, { club: string; team: string; gone: boolean; leader: LeaderRow }>> {
  const { rows } = await tx.execute<{
    ask_id: string;
    club_name: string;
    team_name: string;
    gone: boolean;
    leader: LeaderRow;
  }>(sql`SELECT * FROM app.match_move_asked_teams(${moveId})`);
  return new Map(
    rows.map((r) => [
      r.ask_id,
      { club: r.club_name, team: r.team_name, gone: r.gone, leader: r.leader },
    ]),
  );
}

/** What a person has asked and chosen in the club, for their own file. */
export async function askedBy(tx: Tx, clubId: string, personId: string) {
  const { rows } = await tx.execute<{
    id: string;
    title: string;
    state: MatchMoveState;
    reason: MatchMoveReason;
    words_sealed: string | null;
    asked: boolean;
    chose: boolean;
    from_starts_at: string;
    created_at: string;
    times: string[];
  }>(sql`
    SELECT m.id, a.title, m.state, m.reason, m.words_sealed,
      m.asked_by_person_id IS NOT DISTINCT FROM ${personId}::uuid AS asked,
      m.chosen_by_person_id IS NOT DISTINCT FROM ${personId}::uuid AS chose,
      m.from_starts_at::text AS from_starts_at, m.created_at::text AS created_at,
      (SELECT jsonb_agg(x.starts_at ORDER BY x.starts_at) FROM public.match_move_times x
        WHERE x.club_id = m.club_id AND x.move_id = m.id) AS times
    FROM public.match_moves m
    JOIN public.activities a ON a.club_id = m.club_id AND a.id = m.activity_id
    WHERE m.club_id = ${clubId}
      AND (m.asked_by_person_id = ${personId} OR m.chosen_by_person_id = ${personId})
    ORDER BY m.id`);
  return rows;
}

// --- Asking --------------------------------------------------------------------------------

/** Two requests by the same leader at once do not pass the day's limit together. */
export async function askedToday(tx: Tx, clubId: string, personId: string): Promise<number> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`match_moves:${clubId}:${personId}`}, 0))`,
  );
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM (SELECT 1 FROM public.match_moves m
      WHERE m.asked_by_person_id = ${personId} AND m.club_id = ${clubId}
        AND m.created_at > now() - interval '24 hours' LIMIT ${MATCH_MOVE_LIMITS.perDay}) x`);
  return rows[0]!.n;
}

/** Whether any of these teams said no to every time the last time it was asked about the match. */
export async function saidNo(
  tx: Tx,
  clubId: string,
  activityId: string,
  groupIds: readonly string[],
): Promise<boolean> {
  if (groupIds.length === 0) return false;
  const { rows } = await tx.execute<{ no: boolean }>(sql`
    SELECT EXISTS (SELECT 1 FROM public.match_moves m
      JOIN public.match_move_teams t ON t.club_id = m.club_id AND t.move_id = m.id
      WHERE m.club_id = ${clubId} AND m.activity_id = ${activityId}
        AND t.other_group_id = ANY (${uuids(groupIds)}) AND t.answered_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.match_move_answers w
          WHERE w.club_id = t.club_id AND w.team_id = t.id AND w.can)) AS no`);
  return rows[0]!.no;
}

export async function canAsk(tx: Tx, clubId: string, groupId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ can: boolean }>(
    sql`SELECT app.match_move_can_ask(${clubId}, ${groupId}) AS can`,
  );
  return rows[0]!.can;
}

export async function insertMove(
  tx: Tx,
  move: {
    id: string;
    clubId: string;
    activityId: string;
    reason: MatchMoveReason;
    wordsSealed: string | null;
    from: { startsAt: Date; endsAt: Date };
    expiresAt: Date;
    remindAt: Date | null;
    askedBy: string;
    times: readonly TimeRow[];
    teams: readonly {
      id: string;
      clubId: string | null;
      groupId: string | null;
      name: string | null;
      keyHash: string | null;
    }[];
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.match_moves (id, club_id, activity_id, reason, words_sealed, from_starts_at,
      from_ends_at, match_ends_at, expires_at, remind_at, asked_by_person_id)
    VALUES (${move.id}, ${move.clubId}, ${move.activityId}, ${move.reason}, ${move.wordsSealed},
      ${iso(move.from.startsAt)}, ${iso(move.from.endsAt)}, ${iso(move.from.endsAt)},
      ${iso(move.expiresAt)}, ${move.remindAt ? iso(move.remindAt) : null}, ${move.askedBy})`);
  await tx.execute(sql`
    INSERT INTO public.match_move_times (id, club_id, move_id, starts_at, ends_at)
    SELECT x.id, ${move.clubId}, ${move.id}, x.starts_at, x.ends_at
    FROM jsonb_to_recordset(${JSON.stringify(
      move.times.map((t) => ({ id: t.id, starts_at: iso(t.startsAt), ends_at: iso(t.endsAt) })),
    )}::jsonb) AS x(id uuid, starts_at timestamptz, ends_at timestamptz)`);
  await tx.execute(sql`
    INSERT INTO public.match_move_teams (id, club_id, move_id, other_club_id, other_group_id,
      link_name, key_hash)
    SELECT x.id, ${move.clubId}, ${move.id}, x."clubId", x."groupId", x.name, x."keyHash"
    FROM jsonb_to_recordset(${JSON.stringify(move.teams)}::jsonb)
      AS x(id uuid, "clubId" uuid, "groupId" uuid, name text, "keyHash" text)`);
}

// --- While it is open ----------------------------------------------------------------------

export interface LockedMove {
  id: string;
  state: MatchMoveState;
  open: boolean;
}

/** Locked: answers, a choice and taking it back come one after the other. */
export async function lockMove(
  tx: Tx,
  clubId: string,
  activityId: string,
  moveId: string,
): Promise<LockedMove | null> {
  const { rows } = await tx.execute<{ id: string; state: MatchMoveState; open: boolean }>(sql`
    SELECT m.id, m.state, m.state = 'open' AND m.expires_at > clock_timestamp() AS open
    FROM public.match_moves m
    WHERE m.club_id = ${clubId} AND m.activity_id = ${activityId} AND m.id = ${moveId} FOR UPDATE`);
  return rows[0] ?? null;
}

export async function setWords(
  tx: Tx,
  clubId: string,
  moveId: string,
  sealed: string | null,
): Promise<void> {
  await tx.execute(sql`UPDATE public.match_moves SET words_sealed = ${sealed}
    WHERE club_id = ${clubId} AND id = ${moveId}`);
}

export async function closeMove(
  tx: Tx,
  clubId: string,
  moveId: string,
  state: "withdrawn" | "expired",
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.match_moves SET state = ${state}, closed_at = now(), remind_at = NULL
    WHERE club_id = ${clubId} AND id = ${moveId}`);
}

/** The asked teams in Laganda hear that it is over. */
export async function tellTeams(
  tx: Tx,
  moveId: string,
  how: "withdrawn" | "expired",
): Promise<void> {
  await tx.execute(sql`SELECT app.tell_match_move_teams(${moveId}, ${how})`);
}

export async function chooseTime(
  tx: Tx,
  clubId: string,
  moveId: string,
  values: { timeId: string; by: string; state: "moved" | "applying"; expiresAt: Date },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.match_moves SET state = ${values.state}, chosen_time_id = ${values.timeId},
      chosen_by_person_id = ${values.by}, remind_at = NULL, expires_at = ${iso(values.expiresAt)},
      closed_at = ${values.state === "moved" ? sql`now()` : null}
    WHERE club_id = ${clubId} AND id = ${moveId}`);
}

/** A link's answer counts from now on, if it is still the one that was shown. */
export async function confirmAnswer(
  tx: Tx,
  clubId: string,
  askId: string,
  answeredAt: Date,
): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE public.match_move_teams SET confirmed_at = coalesce(confirmed_at, now())
    WHERE club_id = ${clubId} AND id = ${askId} AND key_hash IS NOT NULL AND removed_at IS NULL
      AND answered_at = ${iso(answeredAt)}
    RETURNING id`);
  return rows.length > 0;
}

/** A new link: the old one ends, and an answer by it goes with it. */
export async function replaceKey(
  tx: Tx,
  clubId: string,
  askId: string,
  keyHash: string,
): Promise<void> {
  await tx.execute(sql`DELETE FROM public.match_move_answers
    WHERE club_id = ${clubId} AND team_id = ${askId}`);
  await tx.execute(sql`
    UPDATE public.match_move_teams SET key_hash = ${keyHash}, answered_at = NULL,
      answered_name_sealed = NULL, answered_role_sealed = NULL, confirmed_at = NULL
    WHERE club_id = ${clubId} AND id = ${askId}`);
}

export async function removeTeam(tx: Tx, clubId: string, askId: string): Promise<void> {
  await tx.execute(sql`UPDATE public.match_move_teams SET removed_at = now(), key_hash = NULL
    WHERE club_id = ${clubId} AND id = ${askId}`);
}

// --- Being asked ---------------------------------------------------------------------------

/** A request as the asked team sees it. */
export interface AskedRow {
  askId: string;
  moveId: string;
  /** The asking club. */
  clubId: string;
  state: MatchMoveState;
  club: string;
  team: string | null;
  opponent: string | null;
  timeZone: string;
  fromStartsAt: string;
  fromEndsAt: string;
  askedAt: string;
  expiresAt: string;
  chosenTimeId: string | null;
  outcome: MatchMoveOutcome | null;
  answeredAt: string | null;
  answeredById: string | null;
  calendar: "pointed" | "not_there" | null;
  activityId: string | null;
  times: { id: string; startsAt: string; endsAt: string; can: boolean | null }[];
}
export interface WholeAskedRow extends AskedRow {
  reason: MatchMoveReason;
  leader: LeaderRow;
  wordsSealed: string | null;
  otherTeams: number;
}

export async function askedPage(
  tx: Tx,
  groupId: string,
  page: { cursor?: string | undefined; limit: number },
): Promise<AskedRow[]> {
  const { rows } = await tx.execute<{ v: AskedRow }>(sql`
    SELECT v FROM app.match_moves_asked_of(${groupId}, NULL, ${page.cursor ?? null}, ${page.limit}) v`);
  return rows.map((r) => r.v);
}

export async function askedOne(
  tx: Tx,
  groupId: string,
  askId: string,
): Promise<WholeAskedRow | null> {
  const { rows } = await tx.execute<{ v: WholeAskedRow }>(sql`
    SELECT v FROM app.match_moves_asked_of(${groupId}, ${askId}, NULL, 1) v`);
  return rows[0]?.v ?? null;
}

export async function askedByKey(tx: Tx, keyHash: string): Promise<WholeAskedRow | null> {
  const { rows } = await tx.execute<{ v: WholeAskedRow | null }>(
    sql`SELECT app.match_move_by_key(${keyHash}) AS v`,
  );
  return rows[0]?.v ?? null;
}

/** `not_asked`: the team has not been asked, or the activity is not its own. */
export type AnswerResult = "saved" | "closed" | "changed" | "times" | "not_asked";
type Answers = readonly { timeId: string; can: boolean }[];
const those = (answers: Answers, can: boolean) =>
  uuids(answers.filter((a) => a.can === can).map((a) => a.timeId));

export async function answerAsTeam(
  tx: Tx,
  groupId: string,
  askId: string,
  values: {
    answers: Answers;
    seen: Date | null;
    calendar: "pointed" | "not_there" | null;
    activityId: string | null;
  },
): Promise<AnswerResult> {
  const { rows } = await tx.execute<{ r: AnswerResult | null }>(sql`
    SELECT app.answer_match_move(${groupId}, ${askId}, ${values.seen ? iso(values.seen) : null},
      ${those(values.answers, true)}, ${those(values.answers, false)}, ${values.calendar},
      ${values.activityId}) AS r`);
  return rows[0]!.r ?? "not_asked";
}

/** By a link, within the asking club's context: a later answer replaces it. */
export async function answerByKey(
  tx: Tx,
  askId: string,
  keyHash: string,
  values: { answers: Answers; nameSealed: string; roleSealed: string },
): Promise<AnswerResult> {
  const { rows } = await tx.execute<{ r: AnswerResult }>(sql`
    SELECT app.save_match_move_answer(${askId}, ${keyHash}, NULL, false,
      ${those(values.answers, true)}, ${those(values.answers, false)}, NULL, ${values.nameSealed},
      ${values.roleSealed}, NULL, NULL) AS r`);
  return rows[0]!.r;
}

export interface OpponentRow {
  clubId: string;
  club: string;
  groupId: string;
  team: string;
}

export async function opponents(tx: Tx, query: string): Promise<OpponentRow[]> {
  const { rows } = await tx.execute<{
    club_id: string;
    club_name: string;
    group_id: string;
    group_name: string;
  }>(sql`SELECT * FROM app.match_move_opponents(${query})`);
  return rows.map((r) => ({
    clubId: r.club_id,
    club: r.club_name,
    groupId: r.group_id,
    team: r.group_name,
  }));
}

// --- The others' calendars, after the match has moved --------------------------------------

export interface ToApply {
  askId: string;
  clubId: string;
  groupId: string;
  activityId: string | null;
}

/** Within the asking club's context: what the other teams' calendars should follow. */
export async function toApply(
  tx: Tx,
  clubId: string,
  moveId: string,
): Promise<{ from: { startsAt: Date; endsAt: Date }; to: TimeRow; teams: ToApply[] } | null> {
  const { rows } = await tx.execute<{
    from_starts_at: string;
    from_ends_at: string;
    id: string;
    starts_at: string;
    ends_at: string;
    teams: ToApply[] | null;
  }>(sql`
    SELECT m.from_starts_at::text AS from_starts_at, m.from_ends_at::text AS from_ends_at, x.id,
      x.starts_at::text AS starts_at, x.ends_at::text AS ends_at,
      (SELECT jsonb_agg(jsonb_build_object('askId', t.id, 'clubId', t.other_club_id,
          'groupId', t.other_group_id, 'activityId', t.other_activity_id) ORDER BY t.id)
        FROM public.match_move_teams t
        WHERE t.club_id = m.club_id AND t.move_id = m.id AND t.other_group_id IS NOT NULL
          AND t.removed_at IS NULL AND t.outcome IS NULL) AS teams
    FROM public.match_moves m
    JOIN public.match_move_times x ON x.club_id = m.club_id AND x.id = m.chosen_time_id
    WHERE m.club_id = ${clubId} AND m.id = ${moveId} AND m.state = 'moved'`);
  const row = rows[0];
  return row
    ? {
        from: { startsAt: new Date(row.from_starts_at), endsAt: new Date(row.from_ends_at) },
        to: toTime({ id: row.id, startsAt: row.starts_at, endsAt: row.ends_at }),
        teams: row.teams ?? [],
      }
    : null;
}

export async function setOutcome(
  tx: Tx,
  clubId: string,
  askId: string,
  outcome: MatchMoveOutcome,
): Promise<void> {
  await tx.execute(sql`UPDATE public.match_move_teams SET outcome = ${outcome}
    WHERE club_id = ${clubId} AND id = ${askId} AND outcome IS NULL`);
}
