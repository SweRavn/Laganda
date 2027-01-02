// SPDX-License-Identifier: AGPL-3.0-only
// Sharing workouts with a team's leaders (P3.25 part D, migration 0207). What a
// leader reads comes from app.shared_workouts() alone; the person's own tables
// are reached as the workouts are. Comments and what is said about how a
// workout felt are sealed: this file never sees them in plain text.
import { type SQL, sql, type Tx } from "@laganda/db";
import type {
  ChatReportReason,
  ExerciseSet,
  ShareKind,
  WorkoutCommentAuthor,
  WorkoutCommentReportOutcome,
  WorkoutSplit,
} from "@laganda/shared";

const uuidArray = (ids: readonly string[]): SQL =>
  sql`string_to_array(${[...new Set(ids)].join(",")}, ',')::uuid[]`;
const kindArray = (kinds: readonly ShareKind[] | null): SQL =>
  sql`${kinds === null ? null : `{${kinds.join(",")}}`}::text[]`;

const date = (value: string | null) => (value === null ? null : new Date(value));

// --- The person's choices ----------------------------------------------------------------

export interface ShareTeamRow {
  groupId: string;
  groupName: string;
  clubId: string;
  clubName: string;
  open: boolean;
  leaderIds: string[];
  /** Null: nothing is shared with the team. */
  share: {
    id: string;
    scope: "chosen" | "all";
    kinds: ShareKind[];
    since: Date | null;
    chosenAt: Date;
    byGuardian: boolean;
    /** False: a guardian chose it, and the child has turned 13 since. */
    counts: boolean;
  } | null;
  /** For the workout asked about. */
  choice: { shared: boolean; kinds: ShareKind[] | null } | null;
  /** What the team's leaders get of that workout now. */
  shown: ShareKind[] | null;
  /** That workout is a session with another club: never shared with this team. */
  otherClub: boolean;
}

/** The teams a person may share with, or shares with; and what applies to one workout. */
export async function shareTeams(
  tx: Tx,
  personId: string,
  workoutId: string | null = null,
): Promise<ShareTeamRow[]> {
  const { rows } = await tx.execute<{
    group_id: string;
    group_name: string;
    club_id: string;
    club_name: string;
    open: boolean;
    leaders: string[];
    share_id: string | null;
    scope: "chosen" | "all";
    kinds: ShareKind[];
    since: string | null;
    chosen_at: string;
    by_guardian: boolean;
    counts: boolean;
    choice_shared: boolean | null;
    choice_kinds: ShareKind[] | null;
    shown: ShareKind[] | null;
    other_club: boolean;
  }>(sql`
    SELECT group_id, group_name, club_id, club_name, open, leaders, share_id, scope, kinds,
      since::text, chosen_at::text, by_guardian, counts, choice_shared, choice_kinds, shown,
      other_club
    FROM app.workout_share_teams(${personId}::uuid, ${workoutId}::uuid)`);
  return rows.map((r) => ({
    groupId: r.group_id,
    groupName: r.group_name,
    clubId: r.club_id,
    clubName: r.club_name,
    open: r.open,
    leaderIds: r.leaders,
    share:
      r.share_id === null
        ? null
        : {
            id: r.share_id,
            scope: r.scope,
            kinds: r.kinds,
            since: date(r.since),
            chosenAt: new Date(r.chosen_at),
            byGuardian: r.by_guardian,
            counts: r.counts,
          },
    choice: r.choice_shared === null ? null : { shared: r.choice_shared, kinds: r.choice_kinds },
    shown: r.shown,
    otherClub: r.other_club,
  }));
}

export async function putShare(
  tx: Tx,
  s: {
    personId: string;
    groupId: string;
    clubId: string;
    scope: "chosen" | "all";
    kinds: readonly ShareKind[];
    /** `today`: from when today began at the club. */
    since: Date | "today" | null;
    textVersion: number;
    by: string;
    byGuardian: boolean;
    knownLeaders: readonly string[];
  },
): Promise<string> {
  const since =
    s.since === "today"
      ? sql`app.club_day_start(${s.clubId}::uuid)`
      : sql`${s.since?.toISOString() ?? null}::timestamptz`;
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.workout_shares (person_id, group_id, scope, kinds, since, text_version,
      chosen_by_person_id, by_guardian, known_leaders)
    VALUES (${s.personId}::uuid, ${s.groupId}::uuid, ${s.scope}, ${kindArray(s.kinds)}, ${since},
      ${s.textVersion}, ${s.by}::uuid, ${s.byGuardian}, ${uuidArray(s.knownLeaders)})
    ON CONFLICT (group_id, person_id) DO UPDATE SET scope = excluded.scope, kinds = excluded.kinds,
      since = excluded.since, text_version = excluded.text_version, chosen_at = now(),
      chosen_by_person_id = excluded.chosen_by_person_id, by_guardian = excluded.by_guardian,
      known_leaders = excluded.known_leaders
    RETURNING id`);
  return rows[0]!.id;
}

/** Its choices for single workouts go with it (a trigger). */
export async function endShare(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`DELETE FROM public.workout_shares WHERE id = ${id}::uuid`);
}

/** Null: as for the team. */
export async function putChoice(
  tx: Tx,
  ref: { workoutId: string; groupId: string },
  choice: {
    shared: boolean;
    kinds: readonly ShareKind[] | null;
    by: string;
    byGuardian: boolean;
  } | null,
): Promise<void> {
  if (!choice) {
    await tx.execute(sql`
      DELETE FROM public.workout_share_choices
      WHERE workout_id = ${ref.workoutId}::uuid AND group_id = ${ref.groupId}::uuid`);
    return;
  }
  await tx.execute(sql`
    INSERT INTO public.workout_share_choices (workout_id, person_id, group_id, started_at,
      activity_club_id, shared, kinds, chosen_by_person_id, by_guardian)
    SELECT w.id, w.person_id, ${ref.groupId}::uuid, w.started_at, w.activity_club_id,
      ${choice.shared}, ${kindArray(choice.kinds)}, ${choice.by}::uuid, ${choice.byGuardian}
    FROM public.workouts w WHERE w.id = ${ref.workoutId}::uuid
    ON CONFLICT (workout_id, group_id) DO UPDATE SET shared = excluded.shared,
      kinds = excluded.kinds, chosen_by_person_id = excluded.chosen_by_person_id,
      by_guardian = excluded.by_guardian`);
}

// --- What a leader gets --------------------------------------------------------------------

export interface SharedWorkoutRow {
  id: string;
  personId: string;
  /** Never sent on: it would tell what is held back. */
  kinds: ShareKind[];
  form: string;
  day: string;
  durationS: number | null;
  distanceM: number | null;
  climbM: number | null;
  measures: Record<string, unknown>;
  /** Only when the pulse or how it felt is shared. */
  sealed: string | null;
  /** Only for one workout, and when the sets are shared. */
  exercises: {
    id: string;
    fromLibrary: boolean;
    sealedName: string | null;
    sets: ExerciseSet[];
  }[];
  /** Only for one workout, and when splits are shared. */
  splits: WorkoutSplit[];
}

type SharedDbRow = {
  id: string;
  person_id: string;
  kinds: ShareKind[];
  form: string;
  day: string;
  duration_s: number | null;
  distance_m: number | null;
  climb_m: number | null;
  measures: Record<string, unknown>;
  sealed: string | null;
  exercises: SharedWorkoutRow["exercises"];
  splits: WorkoutSplit[];
  /** Only when they are asked for. */
  comments?: CommentDbRow[];
};

async function sharedDbRows(tx: Tx, from: SQL, extra: SQL = sql``): Promise<SharedDbRow[]> {
  const { rows } = await tx.execute<SharedDbRow>(sql`
    SELECT id, person_id, kinds, form, day::text AS day, duration_s, distance_m, climb_m, measures,
      sealed, exercises, splits${extra}
    FROM ${from}`);
  return rows;
}

const toShared = (r: SharedDbRow): SharedWorkoutRow => ({
  id: r.id,
  personId: r.person_id,
  kinds: r.kinds,
  form: r.form,
  day: r.day,
  durationS: r.duration_s,
  distanceM: r.distance_m,
  climbM: r.climb_m,
  measures: r.measures,
  sealed: r.sealed,
  exercises: r.exercises,
  splits: r.splits,
});

const sharedRows = async (tx: Tx, from: SQL): Promise<SharedWorkoutRow[]> =>
  (await sharedDbRows(tx, from)).map(toShared);

/** Newest first; the cursor is the last workout's ID. */
export const sharedWorkouts = (
  tx: Tx,
  groupId: string,
  page: { personId: string | null; cursor: string | null; limit: number },
): Promise<SharedWorkoutRow[]> =>
  sharedRows(
    tx,
    sql`app.shared_workouts(${groupId}::uuid, ${page.personId}::uuid, NULL, ${page.cursor}::uuid,
      ${page.limit})`,
  );

/** One of them, with what has been written about it in the team: asked once for both. */
export async function sharedWorkout(
  tx: Tx,
  groupId: string,
  workoutId: string,
): Promise<{ row: SharedWorkoutRow; comments: CommentRow[] } | null> {
  const [found] = await sharedDbRows(
    tx,
    sql`app.shared_workout_with_comments(${groupId}::uuid, ${workoutId}::uuid)`,
    sql`, comments`,
  );
  return found ? { row: toShared(found), comments: (found.comments ?? []).map(toComment) } : null;
}

export const previewWorkout = async (
  tx: Tx,
  workoutId: string,
  kinds: readonly ShareKind[],
): Promise<SharedWorkoutRow | null> =>
  (
    await sharedRows(tx, sql`app.preview_shared_workout(${workoutId}::uuid, ${kindArray(kinds)})`)
  )[0] ?? null;

// --- Comments ----------------------------------------------------------------------------------

export interface CommentRow {
  id: string;
  authorId: string;
  writtenAs: WorkoutCommentAuthor;
  sealed: string;
  createdAt: Date;
}
export interface OwnCommentRow extends CommentRow {
  groupId: string;
  groupName: string;
  clubId: string;
  byAdult: boolean;
}

type CommentDbRow = {
  id: string;
  author_person_id: string;
  written_as: WorkoutCommentAuthor;
  sealed: string;
  created_at: string;
};
const toComment = (r: CommentDbRow): CommentRow => ({
  id: r.id,
  authorId: r.author_person_id,
  writtenAs: r.written_as,
  sealed: r.sealed,
  createdAt: new Date(r.created_at),
});

/** In one team, for its leaders; none when they do not get the workout. */
export async function sharedComments(
  tx: Tx,
  groupId: string,
  workoutId: string,
): Promise<CommentRow[]> {
  const { rows } = await tx.execute<CommentDbRow>(sql`
    SELECT id, author_person_id, written_as, sealed, created_at::text AS created_at
    FROM app.shared_workout_comments(${groupId}::uuid, ${workoutId}::uuid)`);
  return rows.map(toComment);
}

/** In every team, for the person and a child's guardians. */
export async function commentsOf(tx: Tx, workoutId: string): Promise<OwnCommentRow[]> {
  const { rows } = await tx.execute<
    CommentDbRow & { group_id: string; group_name: string; club_id: string; by_adult: boolean }
  >(sql`
    SELECT id, group_id, group_name, club_id, author_person_id, written_as, by_adult, sealed,
      created_at::text AS created_at
    FROM app.workout_comments_of(${workoutId}::uuid)`);
  return rows.map((r) => ({
    ...toComment(r),
    groupId: r.group_id,
    groupName: r.group_name,
    clubId: r.club_id,
    byAdult: r.by_adult,
  }));
}

/** False: the leader does not get the workout (any more). */
export async function commentAsLeader(
  tx: Tx,
  c: { id: string; groupId: string; workoutId: string; sealed: string },
): Promise<boolean> {
  const { rows } = await tx.execute<{ person_id: string | null }>(sql`
    SELECT app.comment_on_shared_workout(${c.groupId}::uuid, ${c.workoutId}::uuid, ${c.id}::uuid,
      ${c.sealed}) AS person_id`);
  return (rows[0]?.person_id ?? null) !== null;
}

export async function insertOwnComment(
  tx: Tx,
  c: {
    id: string;
    workoutId: string;
    personId: string;
    groupId: string;
    authorId: string;
    writtenAs: "person" | "guardian";
    byAdult: boolean;
    sealed: string;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.workout_comments (id, workout_id, person_id, group_id, author_person_id,
      written_as, by_adult, sealed)
    VALUES (${c.id}::uuid, ${c.workoutId}::uuid, ${c.personId}::uuid, ${c.groupId}::uuid,
      ${c.authorId}::uuid, ${c.writtenAs}, ${c.byAdult}, ${c.sealed})`);
}

export async function deleteComment(tx: Tx, workoutId: string, id: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    DELETE FROM public.workout_comments
    WHERE id = ${id}::uuid AND workout_id = ${workoutId}::uuid RETURNING 1`);
  return rows.length > 0;
}

// --- Reports -----------------------------------------------------------------------------------

export interface CommentReportRow {
  id: string;
  groupId: string;
  commentId: string | null;
  reporterId: string;
  reportedId: string;
  reason: string;
  note: string | null;
  writtenAt: Date;
  sealed: string;
  status: string;
  outcome: string | null;
  outcomeNote: string | null;
  createdAt: Date;
  closedAt: Date | null;
}

/** The caller's report of the comment that nobody has closed yet. */
export async function openReportBy(
  tx: Tx,
  commentId: string,
  reporterId: string,
): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT id FROM public.workout_comment_reports
    WHERE comment_id = ${commentId}::uuid AND reporter_person_id = ${reporterId}::uuid
      AND status = 'open' LIMIT 1`);
  return rows[0]?.id ?? null;
}

export async function insertCommentReport(
  tx: Tx,
  r: {
    id: string;
    clubId: string;
    groupId: string;
    commentId: string;
    reporterId: string;
    reportedId: string;
    reason: ChatReportReason;
    note: string | null;
    writtenAt: Date;
    sealed: string;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.workout_comment_reports (id, club_id, group_id, comment_id,
      reporter_person_id, reported_person_id, reason, note, written_at, sealed)
    VALUES (${r.id}::uuid, ${r.clubId}::uuid, ${r.groupId}::uuid, ${r.commentId}::uuid,
      ${r.reporterId}::uuid, ${r.reportedId}::uuid, ${r.reason}, ${r.note},
      ${r.writtenAt.toISOString()}::timestamptz, ${r.sealed})`);
}

/** The club's, newest first, but never those about `me`. */
export async function commentReports(
  tx: Tx,
  clubId: string,
  me: string,
  page: { status: "open" | "closed" | null; cursor: string | null; limit: number },
): Promise<CommentReportRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    group_id: string;
    comment_id: string | null;
    reporter_person_id: string;
    reported_person_id: string;
    reason: string;
    note: string | null;
    written_at: string;
    sealed: string;
    status: string;
    outcome: string | null;
    outcome_note: string | null;
    created_at: string;
    closed_at: string | null;
  }>(sql`
    SELECT id, group_id, comment_id, reporter_person_id, reported_person_id, reason, note,
      written_at::text AS written_at, sealed, status, outcome, outcome_note,
      created_at::text AS created_at, closed_at::text AS closed_at
    FROM public.workout_comment_reports
    WHERE club_id = ${clubId}::uuid AND reported_person_id <> ${me}::uuid
      AND (${page.status}::text IS NULL OR status = ${page.status}::text)
      AND (${page.cursor}::uuid IS NULL OR id < ${page.cursor}::uuid)
    ORDER BY id DESC LIMIT ${page.limit}`);
  return rows.map((r) => ({
    id: r.id,
    groupId: r.group_id,
    commentId: r.comment_id,
    reporterId: r.reporter_person_id,
    reportedId: r.reported_person_id,
    reason: r.reason,
    note: r.note,
    writtenAt: new Date(r.written_at),
    sealed: r.sealed,
    status: r.status,
    outcome: r.outcome,
    outcomeNote: r.outcome_note,
    createdAt: new Date(r.created_at),
    closedAt: date(r.closed_at),
  }));
}

/** Its status, held for the transaction; null also when it is about `me`. */
export async function lockCommentReport(
  tx: Tx,
  id: string,
  me: string,
): Promise<{ status: string } | null> {
  const { rows } = await tx.execute<{ status: string }>(sql`
    SELECT status FROM public.workout_comment_reports
    WHERE id = ${id}::uuid AND reported_person_id <> ${me}::uuid FOR UPDATE`);
  return rows[0] ?? null;
}

export async function closeCommentReport(
  tx: Tx,
  id: string,
  close: { outcome: WorkoutCommentReportOutcome; note: string | null; by: string },
): Promise<void> {
  if (close.outcome === "comment_removed") {
    await tx.execute(sql`SELECT app.remove_reported_comment(${id}::uuid)`);
  }
  await tx.execute(sql`
    UPDATE public.workout_comment_reports SET status = 'closed', outcome = ${close.outcome},
      outcome_note = ${close.note}, closed_by_person_id = ${close.by}::uuid, closed_at = now()
    WHERE id = ${id}::uuid`);
}

// --- The club's switch -------------------------------------------------------------------------

export async function sharingOn(tx: Tx, clubId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ is_on: boolean }>(
    sql`SELECT app.workout_sharing_on(${clubId}::uuid) AS is_on`,
  );
  return rows[0]!.is_on;
}

export async function setSharingOn(tx: Tx, clubId: string, on: boolean): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.club_training_settings (club_id, sharing_on)
    VALUES (${clubId}::uuid, ${on})
    ON CONFLICT (club_id) DO UPDATE SET sharing_on = excluded.sharing_on`);
}

// --- Tips --------------------------------------------------------------------------------------

interface TipFields {
  id: string;
  authorId: string;
  form: string;
  title: string;
  text: string | null;
  durationS: number | null;
  distanceM: number | null;
  trainingVersionId: string | null;
  fromDay: string;
  untilDay: string;
}
export interface MyTipRow extends TipFields {
  clubId: string;
  groupId: string;
  groupName: string;
  done: boolean;
}
export interface TipRow extends TipFields {
  everyone: boolean;
  personIds: string[];
  done: number | null;
  createdAt: Date;
}
type TipDbRow = {
  id: string;
  author_person_id: string;
  form: string;
  title: string;
  body: string | null;
  duration_s: number | null;
  distance_m: number | null;
  training_version_id: string | null;
  from_day: string;
  until_day: string;
};
const toTip = (r: TipDbRow): TipFields => ({
  id: r.id,
  authorId: r.author_person_id,
  form: r.form,
  title: r.title,
  text: r.body,
  durationS: r.duration_s,
  distanceM: r.distance_m,
  trainingVersionId: r.training_version_id,
  fromDay: r.from_day,
  untilDay: r.until_day,
});

/** The tips a person has and that are shown today; or one of them. */
export async function tipsFor(
  tx: Tx,
  personId: string,
  tipId: string | null = null,
): Promise<MyTipRow[]> {
  const { rows } = await tx.execute<
    TipDbRow & { club_id: string; group_id: string; group_name: string; done: boolean }
  >(sql`
    SELECT id, club_id, group_id, group_name, author_person_id, form, title, body, duration_s,
      distance_m, training_version_id, from_day::text AS from_day, until_day::text AS until_day, done
    FROM app.workout_tips_for(${personId}::uuid, ${tipId}::uuid)`);
  return rows.map((r) => ({
    ...toTip(r),
    clubId: r.club_id,
    groupId: r.group_id,
    groupName: r.group_name,
    done: r.done,
  }));
}

export async function tipDismissed(tx: Tx, personId: string, tipId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.workout_tip_dismissals
    WHERE tip_id = ${tipId}::uuid AND person_id = ${personId}::uuid`);
  return rows.length > 0;
}

export async function dismissTip(tx: Tx, personId: string, tipId: string): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.workout_tip_dismissals (tip_id, person_id)
    VALUES (${tipId}::uuid, ${personId}::uuid) ON CONFLICT (person_id, tip_id) DO NOTHING`);
}

/** Those who take part in the team; or which of `personIds` do. */
export async function teamParticipants(
  tx: Tx,
  groupId: string,
  personIds: readonly string[] | null,
): Promise<string[]> {
  const asked = personIds === null ? sql`NULL` : uuidArray(personIds);
  const { rows } = await tx.execute<{ ids: string[] }>(
    sql`SELECT app.team_participants(${groupId}::uuid, ${asked}) AS ids`,
  );
  return rows[0]!.ids;
}

/** Today where the club is. */
export async function clubToday(tx: Tx, clubId: string, timeZone: string): Promise<string> {
  const { rows } = await tx.execute<{ day: string }>(sql`
    SELECT (app.club_day_start(${clubId}::uuid) AT TIME ZONE ${timeZone})::date::text AS day`);
  return rows[0]!.day;
}

export async function insertTip(
  tx: Tx,
  tip: Omit<TipFields, "id"> & { clubId: string; groupId: string; personIds: string[] | null },
): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.workout_tips (club_id, group_id, author_person_id, everyone, form, title,
      body, duration_s, distance_m, training_version_id, from_day, until_day)
    VALUES (${tip.clubId}::uuid, ${tip.groupId}::uuid, ${tip.authorId}::uuid,
      ${tip.personIds === null}, ${tip.form}, ${tip.title}, ${tip.text}, ${tip.durationS},
      ${tip.distanceM}, ${tip.trainingVersionId}::uuid, ${tip.fromDay}::date, ${tip.untilDay}::date)
    RETURNING id`);
  const id = rows[0]!.id;
  if (tip.personIds) {
    await tx.execute(sql`
      INSERT INTO public.workout_tip_people (club_id, tip_id, person_id)
      SELECT ${tip.clubId}::uuid, ${id}::uuid, p FROM unnest(${uuidArray(tip.personIds)}) p`);
  }
  return id;
}

/** A team's tips, newest first, with how many have done each (from five people). */
export async function tipPage(
  tx: Tx,
  clubId: string,
  groupId: string,
  page: { cursor: string | null; limit: number },
): Promise<TipRow[]> {
  const { rows } = await tx.execute<
    TipDbRow & { everyone: boolean; person_ids: string[]; done: number | null; created_at: string }
  >(sql`
    WITH page AS MATERIALIZED (
      SELECT * FROM public.workout_tips t
      WHERE t.club_id = ${clubId}::uuid AND t.group_id = ${groupId}::uuid
        AND (${page.cursor}::uuid IS NULL OR t.id < ${page.cursor}::uuid)
      ORDER BY t.id DESC LIMIT ${page.limit}
    )
    SELECT t.id, t.author_person_id, t.form, t.title, t.body, t.duration_s, t.distance_m,
      t.training_version_id, t.from_day::text AS from_day, t.until_day::text AS until_day,
      t.everyone, t.created_at::text AS created_at, d.done,
      ARRAY(SELECT p.person_id FROM public.workout_tip_people p WHERE p.tip_id = t.id
        ORDER BY p.id) AS person_ids
    FROM page t
    LEFT JOIN app.workout_tip_counts(${groupId}::uuid, (SELECT array_agg(id) FROM page)) d
      ON d.tip_id = t.id
    ORDER BY t.id DESC`);
  return rows.map((r) => ({
    ...toTip(r),
    everyone: r.everyone,
    personIds: r.person_ids,
    done: r.done,
    createdAt: new Date(r.created_at),
  }));
}

export async function deleteTip(tx: Tx, groupId: string, tipId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    DELETE FROM public.workout_tips
    WHERE id = ${tipId}::uuid AND group_id = ${groupId}::uuid RETURNING 1`);
  return rows.length > 0;
}

// --- The data export ------------------------------------------------------------------------------

export interface ExportedShare {
  groupId: string;
  scope: string;
  kinds: string[];
  since: Date | null;
  textVersion: number;
  chosenAt: Date;
  chosenById: string;
}

export async function sharesForExport(tx: Tx, personId: string): Promise<ExportedShare[]> {
  const { rows } = await tx.execute<{
    group_id: string;
    scope: string;
    kinds: string[];
    since: string | null;
    text_version: number;
    chosen_at: string;
    chosen_by_person_id: string;
  }>(sql`
    SELECT group_id, scope, kinds, since::text AS since, text_version, chosen_at::text AS chosen_at,
      chosen_by_person_id
    FROM public.workout_shares WHERE person_id = ${personId}::uuid ORDER BY id`);
  return rows.map((r) => ({
    groupId: r.group_id,
    scope: r.scope,
    kinds: r.kinds,
    since: date(r.since),
    textVersion: r.text_version,
    chosenAt: new Date(r.chosen_at),
    chosenById: r.chosen_by_person_id,
  }));
}

export async function choicesForExport(
  tx: Tx,
  personId: string,
): Promise<{ workoutId: string; groupId: string; shared: boolean; kinds: string[] | null }[]> {
  const { rows } = await tx.execute<{
    workout_id: string;
    group_id: string;
    shared: boolean;
    kinds: string[] | null;
  }>(sql`
    SELECT workout_id, group_id, shared, kinds FROM public.workout_share_choices
    WHERE person_id = ${personId}::uuid ORDER BY id`);
  return rows.map((r) => ({
    workoutId: r.workout_id,
    groupId: r.group_id,
    shared: r.shared,
    kinds: r.kinds,
  }));
}

export async function commentsForExport(
  tx: Tx,
  personId: string,
): Promise<(CommentRow & { workoutId: string; groupId: string; byAdult: boolean })[]> {
  const { rows } = await tx.execute<
    CommentDbRow & { workout_id: string; group_id: string; by_adult: boolean }
  >(sql`
    SELECT id, workout_id, group_id, author_person_id, written_as, by_adult, sealed,
      created_at::text AS created_at
    FROM public.workout_comments WHERE person_id = ${personId}::uuid ORDER BY id`);
  return rows.map((r) => ({
    ...toComment(r),
    workoutId: r.workout_id,
    groupId: r.group_id,
    byAdult: r.by_adult,
  }));
}

/** What somebody has written about others' workouts: without whose. */
export async function writtenForExport(tx: Tx, personId: string): Promise<CommentRow[]> {
  const { rows } = await tx.execute<CommentDbRow>(sql`
    SELECT id, author_person_id, written_as, sealed, created_at::text AS created_at
    FROM public.workout_comments
    WHERE author_person_id = ${personId}::uuid AND person_id <> ${personId}::uuid ORDER BY id`);
  return rows.map(toComment);
}
