// SPDX-License-Identifier: AGPL-3.0-only
// Friends in "Min träning" (P3.25 part E, migration 0233). All of it goes
// through the database's functions, which ask who may be friends every time: a
// friend is let into no table. What is written is sealed: this file never sees
// it in plain text.
import { sql, type Tx } from "@laganda/db";
import type {
  ExerciseSet,
  FriendChoice,
  FriendShareScope,
  ReportFriendCommentInput,
  WorkoutCommentReportOutcome,
} from "@laganda/shared";

import type { TrainingFriendRow } from "../authorization/index.ts";

interface QuestionRow {
  id: string;
  askedAt: string;
  person: TrainingFriendRow;
}
export interface FriendsPageRow {
  share: { scope: string; since: string | null; textVersion: number; agreedAt: string } | null;
  friends: (TrainingFriendRow & { since: string })[];
  received: QuestionRow[];
  sent: QuestionRow[];
  codeUntil: string | null;
}

/** Null: not for the caller to read. */
export async function friendsPage(tx: Tx, personId: string): Promise<FriendsPageRow | null> {
  const { rows } = await tx.execute<{ page: FriendsPageRow | null }>(
    sql`SELECT app.training_friends_page(${personId}::uuid) AS page`,
  );
  return rows[0]!.page;
}

/** The version of the text the person has agreed to, or null. */
export async function agreedVersion(tx: Tx, personId: string): Promise<number | null> {
  const { rows } = await tx.execute<{ text_version: number }>(sql`
    SELECT text_version FROM public.training_friend_shares WHERE person_id = ${personId}::uuid`);
  return rows[0]?.text_version ?? null;
}

/** With `all`: from when today began in the time zone. False: not for this person. */
export async function putShare(
  tx: Tx,
  s: { scope: FriendShareScope; timeZone: string; textVersion: number },
): Promise<boolean> {
  const { rows } = await tx.execute<{ done: boolean }>(sql`
    SELECT app.put_training_friend_share(${s.scope}, date_trunc('day', now(), ${s.timeZone}),
      ${s.textVersion}::integer) AS done`);
  return rows[0]!.done;
}

export async function endShare(tx: Tx): Promise<boolean> {
  const { rows } = await tx.execute<{ done: boolean }>(
    sql`SELECT app.end_training_friend_share() AS done`,
  );
  return rows[0]!.done;
}

export type AskResult = "asked" | "friends" | "refused" | "full" | "limit";
export async function ask(
  tx: Tx,
  personId: string,
): Promise<{ result: AskResult; friendshipId: string | null; isNew: boolean }> {
  const { rows } = await tx.execute<{
    result: AskResult;
    friendship_id: string | null;
    is_new: boolean;
  }>(sql`SELECT * FROM app.ask_training_friend(${personId}::uuid)`);
  const r = rows[0]!;
  return { result: r.result, friendshipId: r.friendship_id, isNew: r.is_new };
}

export async function answer(
  tx: Tx,
  questionId: string,
  accept: boolean,
): Promise<"friends" | "no" | "gone" | "full"> {
  const { rows } = await tx.execute<{ result: "friends" | "no" | "gone" | "full" }>(
    sql`SELECT app.answer_training_friend(${questionId}::uuid, ${accept}) AS result`,
  );
  return rows[0]!.result;
}

/** The friendship, or the question, that ended. */
export async function end(tx: Tx, personId: string): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string | null }>(
    sql`SELECT app.end_training_friend(${personId}::uuid) AS id`,
  );
  return rows[0]!.id;
}

/** Until when it works; null without a consent. */
export async function makeCode(tx: Tx, hash: string): Promise<Date | null> {
  const { rows } = await tx.execute<{ until: string | null }>(
    sql`SELECT app.make_training_friend_code(${hash})::text AS until`,
  );
  const until = rows[0]?.until;
  return until ? new Date(until) : null;
}

export async function useCode(
  tx: Tx,
  hash: string,
): Promise<{
  result: "friends" | "invalid" | "full";
  friendshipId: string | null;
  friend: TrainingFriendRow | null;
  isNew: boolean;
}> {
  const { rows } = await tx.execute<{
    result: "friends" | "invalid" | "full";
    friendship_id: string | null;
    friend: TrainingFriendRow | null;
    is_new: boolean;
  }>(sql`SELECT * FROM app.use_training_friend_code(${hash})`);
  const r = rows[0]!;
  return { result: r.result, friendshipId: r.friendship_id, friend: r.friend, isNew: r.is_new };
}

export async function candidates(
  tx: Tx,
  groupId: string,
  page: { cursor: string | null; limit: number },
): Promise<{ personId: string; state: string }[]> {
  const { rows } = await tx.execute<{ person_id: string; state: string }>(sql`
    SELECT person_id, state FROM app.training_friend_candidates(${groupId}::uuid,
      ${page.cursor}::uuid, ${page.limit}::integer)`);
  return rows.map((r) => ({ personId: r.person_id, state: r.state }));
}

// --- What a friend gets ------------------------------------------------------------------------

export interface FriendCommentRow {
  id: string;
  byOwner: boolean;
  sealed: string;
  createdAt: string;
}
export interface FriendWorkoutRow {
  id: string;
  young: boolean;
  friend: TrainingFriendRow;
  form: string;
  day: string;
  durationS: number | null;
  distanceM: number | null;
  climbM: number | null;
  cheered: boolean;
  /** `sealedName` null: a name the person wrote. */
  exercises: { id: string; sealedName: string | null; sets: ExerciseSet[] }[];
  comments: FriendCommentRow[];
  /** For whom it is read; with one workout only. */
  reader: TrainingFriendRow | null;
}

/** What a person's friends show, newest first; or one friend's, or one workout with its comments. */
export async function friendWorkouts(
  tx: Tx,
  readerId: string,
  which: {
    friendId?: string | null;
    workoutId?: string | null;
    cursor?: string | null;
    limit: number;
  },
): Promise<FriendWorkoutRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    young: boolean;
    friend: TrainingFriendRow;
    form: string;
    day: string;
    duration_s: number | null;
    distance_m: number | null;
    climb_m: number | null;
    cheered: boolean;
    exercises: FriendWorkoutRow["exercises"];
    comments: FriendCommentRow[];
    reader: TrainingFriendRow | null;
  }>(sql`
    SELECT id, young, friend, form, day::text AS day, duration_s, distance_m, climb_m, cheered,
      exercises, comments, reader
    FROM app.friend_workouts(${readerId}::uuid, ${which.friendId ?? null}::uuid,
      ${which.workoutId ?? null}::uuid, ${which.cursor ?? null}::uuid, ${which.limit}::integer)`);
  return rows.map((r) => ({
    id: r.id,
    young: r.young,
    friend: r.friend,
    form: r.form,
    day: r.day,
    durationS: r.duration_s,
    distanceM: r.distance_m,
    climbM: r.climb_m,
    cheered: r.cheered,
    exercises: r.exercises,
    comments: r.comments,
    reader: r.reader,
  }));
}

export async function cheer(tx: Tx, workoutId: string, on: boolean): Promise<boolean> {
  const { rows } = await tx.execute<{ done: boolean }>(
    sql`SELECT app.cheer_friend_workout(${workoutId}::uuid, ${on}) AS done`,
  );
  return rows[0]!.done;
}

/** On a friend's workout; or on one's own, to `friendId`. Null: the two do not share it. */
export async function writeComment(
  tx: Tx,
  c: { id: string; workoutId: string; friendId: string | null; sealed: string },
): Promise<"ok" | "full" | null> {
  const { rows } = await tx.execute<{ result: "ok" | "full" | null }>(sql`
    SELECT app.write_friend_comment(${c.workoutId}::uuid, ${c.friendId}::uuid, ${c.id}::uuid,
      ${c.sealed}) AS result`);
  return rows[0]!.result;
}

// --- One's own workout ---------------------------------------------------------------------------

export interface WorkoutFriendsRow {
  choice: FriendChoice | null;
  clubSession: boolean;
  shown: boolean;
  owner: TrainingFriendRow;
  cheers: TrainingFriendRow[];
  threads: { friend: TrainingFriendRow; young: boolean; comments: FriendCommentRow[] }[];
}

export async function workoutFriends(tx: Tx, workoutId: string): Promise<WorkoutFriendsRow | null> {
  const { rows } = await tx.execute<{ answer: WorkoutFriendsRow | null }>(
    sql`SELECT app.workout_friends(${workoutId}::uuid) AS answer`,
  );
  return rows[0]!.answer;
}

/** False: without a consent to friends. */
export async function chooseWorkout(
  tx: Tx,
  workoutId: string,
  choice: FriendChoice | null,
): Promise<boolean> {
  const { rows } = await tx.execute<{ done: boolean }>(
    sql`SELECT app.choose_workout_for_friends(${workoutId}::uuid, ${choice}) AS done`,
  );
  return rows[0]!.done;
}

export async function removeComment(tx: Tx, workoutId: string, id: string): Promise<boolean> {
  const { rows } = await tx.execute<{ done: boolean }>(
    sql`SELECT app.remove_friend_comment(${workoutId}::uuid, ${id}::uuid) AS done`,
  );
  return rows[0]!.done;
}

export async function myComments(
  tx: Tx,
  page: { cursor: string | null; limit: number },
): Promise<{ id: string; byOwner: boolean; sealed: string; createdAt: Date }[]> {
  const { rows } = await tx.execute<{
    id: string;
    by_owner: boolean;
    sealed: string;
    created_at: string;
  }>(sql`
    SELECT id, by_owner, sealed, created_at::text AS created_at
    FROM app.my_friend_comments(${page.cursor}::uuid, ${page.limit}::integer)`);
  return rows.map((r) => ({
    id: r.id,
    byOwner: r.by_owner,
    sealed: r.sealed,
    createdAt: new Date(r.created_at),
  }));
}

export async function deleteMyComment(tx: Tx, id: string): Promise<boolean> {
  const { rows } = await tx.execute<{ done: boolean }>(
    sql`SELECT app.delete_my_friend_comment(${id}::uuid) AS done`,
  );
  return rows[0]!.done;
}

// --- Reports ---------------------------------------------------------------------------------------

/**
 * Null: not a comment to the caller, or to a child of theirs. Without `sealed`
 * only a report the caller has made already is found.
 */
export async function report(
  tx: Tx,
  r: { id: string; commentId: string; sealed: string | null } & ReportFriendCommentInput,
): Promise<{ reportId: string; clubId: string | null; isNew: boolean } | null> {
  const { rows } = await tx.execute<{ report_id: string; club_id: string | null; is_new: boolean }>(
    sql`SELECT * FROM app.report_friend_comment(${r.id}::uuid, ${r.commentId}::uuid, ${r.reason},
      ${r.note || null}, ${r.sealed})`,
  );
  const found = rows[0];
  return found ? { reportId: found.report_id, clubId: found.club_id, isNew: found.is_new } : null;
}

export interface FriendReportRow {
  id: string;
  reporterId: string;
  reportedId: string;
  reason: string;
  note: string | null;
  sealed: string;
  writtenAt: Date;
  commentRemains: boolean;
  status: string;
  outcome: string | null;
  outcomeNote: string | null;
  createdAt: Date;
  closedAt: Date | null;
  /** For those who moderate only. */
  author: TrainingFriendRow | null;
}

/** A club's, or (`clubId` null) those between adults; never one about `me`. */
export async function reports(
  tx: Tx,
  clubId: string | null,
  me: string,
  page: { status: "open" | "closed" | null; cursor: string | null; limit: number },
): Promise<FriendReportRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    reporter_person_id: string;
    reported_person_id: string;
    reason: string;
    note: string | null;
    sealed: string;
    written_at: string;
    remains: boolean;
    status: string;
    outcome: string | null;
    outcome_note: string | null;
    created_at: string;
    closed_at: string | null;
    author: TrainingFriendRow | null;
  }>(sql`
    SELECT r.id, r.reporter_person_id, r.reported_person_id, r.reason, r.note, r.sealed,
      r.written_at::text AS written_at, r.comment_id IS NOT NULL AS remains, r.status, r.outcome,
      r.outcome_note, r.created_at::text AS created_at, r.closed_at::text AS closed_at,
      ${clubId === null ? sql`app.reported_friend_name(r.id)` : sql`NULL::jsonb`} AS author
    FROM (SELECT * FROM public.workout_friend_comment_reports
      WHERE ${clubId === null ? sql`club_id IS NULL` : sql`club_id = ${clubId}::uuid`}
        AND reported_person_id <> ${me}::uuid
        ${page.status === null ? sql`` : page.status === "open" ? sql`AND status = 'open'` : sql`AND status = 'closed'`}
        AND (${page.cursor}::uuid IS NULL OR id < ${page.cursor}::uuid)
      ORDER BY id DESC LIMIT ${page.limit}::integer) r
    ORDER BY r.id DESC`);
  return rows.map((r) => ({
    id: r.id,
    reporterId: r.reporter_person_id,
    reportedId: r.reported_person_id,
    reason: r.reason,
    note: r.note,
    sealed: r.sealed,
    writtenAt: new Date(r.written_at),
    commentRemains: r.remains,
    status: r.status,
    outcome: r.outcome,
    outcomeNote: r.outcome_note,
    createdAt: new Date(r.created_at),
    closedAt: r.closed_at === null ? null : new Date(r.closed_at),
    author: r.author,
  }));
}

export async function lockReport(
  tx: Tx,
  clubId: string | null,
  id: string,
  me: string,
): Promise<{ status: string } | null> {
  const { rows } = await tx.execute<{ status: string }>(sql`
    SELECT status FROM public.workout_friend_comment_reports
    WHERE id = ${id}::uuid AND reported_person_id <> ${me}::uuid
      AND ${clubId === null ? sql`club_id IS NULL` : sql`club_id = ${clubId}::uuid`} FOR UPDATE`);
  return rows[0] ?? null;
}

/** Closes it, and does with the comment what was decided. */
export async function closeReport(
  tx: Tx,
  id: string,
  close: { outcome: WorkoutCommentReportOutcome; note: string | null; by: string },
): Promise<void> {
  await tx.execute(sql`SELECT app.settle_friend_comment(${id}::uuid, ${close.outcome})`);
  await tx.execute(sql`
    UPDATE public.workout_friend_comment_reports SET status = 'closed', outcome = ${close.outcome},
      outcome_note = ${close.note}, closed_by_person_id = ${close.by}::uuid, closed_at = now()
    WHERE id = ${id}::uuid`);
}

// --- The data export ---------------------------------------------------------------------------------

export interface ExportedFriendship {
  personId: string;
  askedByMe: boolean;
  status: string;
  byCode: boolean;
  askedAt: Date;
  friendsSince: Date | null;
}
/** The friends and the open questions: the other one's ID. A no is not told to whoever asked. */
export async function friendshipsForExport(
  tx: Tx,
  personId: string,
): Promise<ExportedFriendship[]> {
  const { rows } = await tx.execute<{
    other: string;
    mine: boolean;
    status: string;
    by_code: boolean;
    asked_at: string;
    friends_since: string | null;
  }>(sql`
    SELECT CASE asked_by_person_id WHEN ${personId}::uuid THEN asked_person_id
        ELSE asked_by_person_id END AS other, asked_by_person_id = ${personId}::uuid AS mine,
      status, by_code, asked_at::text AS asked_at, friends_since::text AS friends_since
    FROM public.training_friendships
    WHERE asked_by_person_id = ${personId}::uuid
      OR (asked_person_id = ${personId}::uuid AND refused_at IS NULL)
    ORDER BY id`);
  return rows.map((r) => ({
    personId: r.other,
    askedByMe: r.mine,
    status: r.status,
    byCode: r.by_code,
    askedAt: new Date(r.asked_at),
    friendsSince: r.friends_since === null ? null : new Date(r.friends_since),
  }));
}

export async function choicesForExport(
  tx: Tx,
  personId: string,
): Promise<{ workoutId: string; choice: string }[]> {
  const { rows } = await tx.execute<{ id: string; friends_choice: string }>(sql`
    SELECT id, friends_choice FROM public.workouts
    WHERE person_id = ${personId}::uuid AND friends_choice IS NOT NULL ORDER BY id`);
  return rows.map((r) => ({ workoutId: r.id, choice: r.friends_choice }));
}

/** "Heja!" said to the person, and by them (then without the workout). */
export async function cheersForExport(
  tx: Tx,
  personId: string,
): Promise<{ workoutId: string | null; createdAt: Date }[]> {
  const { rows } = await tx.execute<{ workout_id: string | null; created_at: string }>(sql`
    SELECT CASE c.person_id WHEN ${personId}::uuid THEN c.workout_id END AS workout_id,
      c.created_at::text AS created_at
    FROM public.training_friendships f JOIN public.workout_cheers c ON c.friendship_id = f.id
    WHERE f.asked_by_person_id = ${personId}::uuid OR f.asked_person_id = ${personId}::uuid
    ORDER BY c.id`);
  return rows.map((r) => ({ workoutId: r.workout_id, createdAt: new Date(r.created_at) }));
}

/**
 * What the person and their friends have written to each other; the workout
 * only when it is the person's own. A friend's comment that is reported is not
 * there, as it is not in the app.
 */
export async function commentsForExport(
  tx: Tx,
  personId: string,
): Promise<
  { id: string; workoutId: string | null; mine: boolean; sealed: string; createdAt: Date }[]
> {
  const { rows } = await tx.execute<{
    id: string;
    workout_id: string | null;
    mine: boolean;
    sealed: string;
    created_at: string;
  }>(sql`
    SELECT c.id, CASE c.person_id WHEN ${personId}::uuid THEN c.workout_id END AS workout_id,
      c.by_owner = (c.person_id = ${personId}::uuid) AS mine, c.sealed,
      c.created_at::text AS created_at
    FROM public.training_friendships f
    JOIN public.workout_friend_comments c ON c.friendship_id = f.id
    WHERE (f.asked_by_person_id = ${personId}::uuid OR f.asked_person_id = ${personId}::uuid)
      AND (c.hidden_at IS NULL OR c.by_owner = (c.person_id = ${personId}::uuid))
    ORDER BY c.id`);
  return rows.map((r) => ({
    id: r.id,
    workoutId: r.workout_id,
    mine: r.mine,
    sealed: r.sealed,
    createdAt: new Date(r.created_at),
  }));
}
