// SPDX-License-Identifier: AGPL-3.0-only
// Friends in "Min träning" (P3.25 part E, ADR 0082; docs/dpia-my-training.md,
// section 14).
// - The person's own, from 13: a guardian of somebody aged 13–17 reads and
//   reports, and changes nothing. No club has a switch, a role or a list.
// - Who may be friends is asked by the database at every request
//   (app.may_be_friends()), and by the policy of a friend's workout.
// - Every refusal to ask, and every code that does not work, reads the same.
// - Events, the audit log and the history hold IDs, never what was chosen or
//   written, and a no is told to nobody.
import { createHash, randomBytes } from "node:crypto";

import {
  type ActorContext,
  audit,
  type Database,
  operatorActions,
  outbox,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import { isSwitchedOn, type Switch } from "@laganda/server-kit/features";
import {
  type AuditAction,
  type CloseFriendCommentReportInput,
  type ExerciseSet,
  type FriendComment,
  type FriendCommentReportsQuery,
  type FriendFeedQuery,
  type FriendWorkout,
  type FriendWorkoutPage,
  type FriendWorkoutView,
  type MyFriendCommentPage,
  type PutFriendSharingInput,
  type PutWorkoutFriendsInput,
  type ReportFriendCommentInput,
  TRAINING_FRIENDS_TEXT_VERSION,
  type TrainingFriendPerson,
  type TrainingFriends,
  uuidv7,
  type WorkoutFriends,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId } from "../../platform/domain/run.ts";
import { PersonPresenter, type TrainingFriendRow } from "../authorization/index.ts";
import * as repo from "./training-friends.repository.ts";
import { pickSubject, type SubjectView, trainingSubjects } from "./training-subjects.ts";
import { exerciseAad } from "./workout-parts.ts";

/** A friend's workout that `friend_workout.read` let the caller into. */
export interface FriendWorkoutRef {
  /** The ID that friends know it by, not its own (app.friend_workout_ref()). */
  workoutId: string;
  /** Whose friend it is: the caller, or a child of theirs. */
  readerId: string;
}
export type FriendReportView = Omit<repo.FriendReportRow, "sealed" | "author"> & {
  text: string;
  author: TrainingFriendPerson | null;
};

const commentAad = (id: string) => `workout_friend_comments:${id}`;
const reportAad = (id: string) => `workout_friend_comment_reports:${id}`;
const hashOf = (code: string) => createHash("sha256").update(code, "utf8").digest("base64url");
const person = (row: TrainingFriendRow) => PersonPresenter.trainingFriend(row);
const iso = (value: string) => new Date(value).toISOString();

export class TrainingFriendsService {
  private readonly db: Database;
  private readonly encryption: FieldEncryption;
  /** FEATURE_TRAINING_FRIENDS, which needs FEATURE_MY_TRAINING. */
  private readonly switch: Switch;
  private readonly now: () => Date;

  constructor(
    db: Database,
    deps: { encryption: FieldEncryption; switchedOn: Switch },
    now?: () => Date,
  ) {
    this.db = db;
    this.encryption = deps.encryption;
    this.switch = deps.switchedOn;
    this.now = now ?? (() => new Date());
  }

  /** Asked each time: the operators turn it on and off (ADR 0107). */
  get switchedOn(): boolean {
    return isSwitchedOn(this.switch);
  }

  // --- The friends, and what one shares with them ----------------------------------------------

  page(context: ActorContext, personId: string | undefined): Promise<TrainingFriends> {
    return this.db.withActor(context, async (tx) => {
      const subject = await this.subject(tx, context, personId);
      const page = await repo.friendsPage(tx, subject.personId);
      if (!page) throw new DomainError("not_found");
      const { share } = page;
      const question = (q: repo.FriendsPageRow["sent"][number]) => ({
        id: q.id,
        askedAt: iso(q.askedAt),
        person: person(q.person),
      });
      return {
        personId: subject.personId,
        canChange: subject.self && !context.onBehalfOf,
        guardiansRead: subject.audience !== "self",
        allowed: subject.birthDateMissing
          ? "no_birth_date"
          : subject.audience === "guardians"
            ? "too_young"
            : "yes",
        sharing: share && {
          scope: share.scope,
          since: share.since && iso(share.since),
          textVersion: share.textVersion,
          agreedAt: iso(share.agreedAt),
        },
        friends: page.friends.map((f) => ({ ...person(f), since: iso(f.since) })),
        received: page.received.map(question),
        sent: page.sent.map(question),
        codeUntil: page.codeUntil && iso(page.codeUntil),
      };
    });
  }

  /** Agrees to the text the first time, and chooses what all friends together get. */
  putSharing(context: ActorContext, input: PutFriendSharingInput): Promise<void> {
    return this.own(context, async (tx, me) => {
      const subject = await this.subject(tx, context, me);
      if (!subject.consentedAt) throw new DomainError("training_consent_required");
      if (subject.birthDateMissing) throw new DomainError("training_birth_date");
      if (!subject.rights.consent) throw new DomainError("training_friends_age");
      const before = await repo.agreedVersion(tx, me);
      // "Nothing" is not kept waiting for a new text; the yes to one that was
      // read counts with it too (programmes to friends need the second).
      const needsYes =
        before === null ||
        (before < TRAINING_FRIENDS_TEXT_VERSION &&
          (input.scope !== "none" || input.textVersion === TRAINING_FRIENDS_TEXT_VERSION));
      if (needsYes && input.textVersion !== TRAINING_FRIENDS_TEXT_VERSION) {
        throw new DomainError("training_friends_text");
      }
      const done = await repo.putShare(tx, {
        scope: input.scope,
        timeZone: input.timeZone ?? "UTC",
        textVersion: needsYes ? TRAINING_FRIENDS_TEXT_VERSION : before,
      });
      if (!done) throw new DomainError("training_consent_required");
      await record(tx, needsYes ? "training_friends.agreed" : "training_friends.changed", me);
    });
  }

  /** Takes the consent back: friends, questions, "Heja!" and comments go with it. */
  withdraw(context: ActorContext): Promise<void> {
    return this.own(context, async (tx, me) => {
      if (await repo.endShare(tx)) await record(tx, "training_friends.withdrawn", me);
    });
  }

  // --- Becoming friends, and no longer -----------------------------------------------------------

  ask(context: ActorContext, personId: string): Promise<"asked" | "friends"> {
    return this.own(context, async (tx, me) => {
      await this.requireAgreed(tx, me);
      const { result, friendshipId, isNew } = await repo.ask(tx, personId);
      if (result === "limit") throw new DomainError("training_friend_questions_limit");
      if (result === "full") throw new DomainError("training_friends_full");
      if (result === "refused") throw new DomainError("training_friend_cannot_ask");
      if (isNew) {
        const asked = result === "asked";
        await record(
          tx,
          asked ? "training_friend.asked" : "training_friend.accepted",
          friendshipId,
        );
        await outbox.publish(tx, asked ? "training_friend.asked" : "training_friend.accepted", {
          friendshipId: friendshipId!,
        });
      }
      return result;
    });
  }

  answer(context: ActorContext, questionId: string, accept: boolean): Promise<void> {
    return this.own(context, async (tx) => {
      const result = await repo.answer(tx, questionId, accept);
      if (result === "gone") throw new DomainError("not_found");
      if (result === "full") throw new DomainError("training_friends_full");
      if (result === "no") return record(tx, "training_friend.declined", questionId);
      await record(tx, "training_friend.accepted", questionId);
      await outbox.publish(tx, "training_friend.accepted", { friendshipId: questionId });
    });
  }

  /** Ends a friendship, or takes back a question. The other one is not told. */
  end(context: ActorContext, personId: string): Promise<void> {
    return this.own(context, async (tx) => {
      const id = await repo.end(tx, personId);
      if (!id) throw new DomainError("not_found");
      await record(tx, "training_friend.ended", id);
    });
  }

  /** Only its hash is kept: it is shown this once. */
  makeCode(context: ActorContext): Promise<{ code: string; expiresAt: Date }> {
    return this.own(context, async (tx, me) => {
      await this.requireAgreed(tx, me);
      const code = randomBytes(32).toString("base64url");
      const expiresAt = await repo.makeCode(tx, hashOf(code));
      if (!expiresAt) throw new DomainError("training_friends_consent");
      await record(tx, "training_friend.code_made", me);
      return { code, expiresAt };
    });
  }

  useCode(context: ActorContext, code: string): Promise<TrainingFriendPerson> {
    return this.own(context, async (tx, me) => {
      await this.requireAgreed(tx, me);
      const { result, friendshipId, friend, isNew } = await repo.useCode(tx, hashOf(code));
      if (result === "full") throw new DomainError("training_friends_full");
      if (result === "invalid") throw new DomainError("training_friend_code_invalid");
      if (isNew) {
        await record(tx, "training_friend.code_used", friendshipId);
        await outbox.publish(tx, "training_friend.code_used", { friendshipId: friendshipId! });
      }
      return person(friend!);
    });
  }

  /** Those in a team whom the caller may ask. */
  candidates(
    context: TenantContext,
    groupId: string,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<{ items: { personId: string; state: string }[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      await this.requireAgreed(tx, actorPersonId(context));
      const rows = await repo.candidates(tx, groupId, {
        cursor: page.cursor ?? null,
        limit: page.limit + 1,
      });
      const items = rows.slice(0, page.limit);
      return { items, nextCursor: rows.length > page.limit ? items.at(-1)!.personId : null };
    });
  }

  // --- What a friend gets ------------------------------------------------------------------------

  feed(context: ActorContext, query: FriendFeedQuery): Promise<FriendWorkoutPage> {
    return this.db.withActor(context, async (tx) => {
      const { personId } = await this.subject(tx, context, query.personId);
      const rows = await repo.friendWorkouts(tx, personId, {
        friendId: query.friendId ?? null,
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      const page = rows.slice(0, query.limit);
      return {
        items: page.map(item),
        nextCursor: rows.length > query.limit ? page.at(-1)!.id : null,
      };
    });
  }

  view(
    context: ActorContext,
    ref: FriendWorkoutRef,
    canWrite: boolean,
  ): Promise<FriendWorkoutView> {
    return this.db.withActor(context, async (tx) => {
      const [row] = await repo.friendWorkouts(tx, ref.readerId, {
        workoutId: ref.workoutId,
        limit: 1,
      });
      if (!row?.reader) throw new DomainError("not_found");
      const exercises: { name: string | null; sets: ExerciseSet[] }[] = [];
      for (const { id, sealedName, sets } of row.exercises) {
        const name = sealedName
          ? await this.encryption.decrypt(tx, sealedName, exerciseAad(id))
          : null;
        exercises.push({ name, sets });
      }
      return {
        ...item(row),
        exercises,
        comments: await this.thread(tx, row.comments, {
          owner: person(row.friend),
          friend: person(row.reader),
          ownerReads: false,
        }),
        canWrite,
        guardiansRead: row.young,
      };
    });
  }

  /** "Heja!": the workout's owner sees it, and nobody is sent anything. */
  cheer(context: ActorContext, ref: FriendWorkoutRef, on: boolean): Promise<void> {
    return this.own(context, async (tx) => {
      if (!(await repo.cheer(tx, ref.workoutId, on))) throw new DomainError("not_found");
      await record(tx, "friend_workout.cheered", ref.workoutId);
    });
  }

  comment(context: ActorContext, ref: FriendWorkoutRef, text: string): Promise<string> {
    return this.write(context, ref.workoutId, null, text);
  }

  /** "Anmäl", by the friend or a guardian of theirs: hidden at once. */
  reportToFriend(
    context: ActorContext,
    ref: FriendWorkoutRef,
    commentId: string,
    input: ReportFriendCommentInput,
  ): Promise<void> {
    return this.db.withActor(context, async (tx) => {
      const [row] = await repo.friendWorkouts(tx, ref.readerId, {
        workoutId: ref.workoutId,
        limit: 1,
      });
      await this.report(tx, row?.comments ?? [], false, commentId, input);
    });
  }

  // --- One's own workout ---------------------------------------------------------------------------

  workout(context: ActorContext, workoutId: string, canChange: boolean): Promise<WorkoutFriends> {
    return this.db.withActor(context, async (tx) => {
      const row = await repo.workoutFriends(tx, workoutId);
      if (!row) throw new DomainError("not_found");
      const owner = person(row.owner);
      const threads: WorkoutFriends["threads"] = [];
      for (const { friend, young, comments } of row.threads) {
        const other = person(friend);
        threads.push({
          friend: other,
          guardiansRead: young,
          comments: await this.thread(tx, comments, { owner, friend: other, ownerReads: true }),
        });
      }
      return {
        workoutId,
        canChange,
        shown: row.shown,
        clubSession: row.clubSession,
        choice: row.choice ?? "default",
        cheers: row.cheers.map((c) => person(c)),
        threads,
      };
    });
  }

  choose(
    context: ActorContext,
    workoutId: string,
    { choice }: PutWorkoutFriendsInput,
  ): Promise<void> {
    return this.own(context, async (tx) => {
      const row = await repo.workoutFriends(tx, workoutId);
      if (!row) throw new DomainError("not_found");
      if (choice === "shared" && row.clubSession) {
        throw new DomainError("training_friends_club_session");
      }
      if (!(await repo.chooseWorkout(tx, workoutId, choice === "default" ? null : choice))) {
        throw new DomainError("training_friends_consent");
      }
      await record(tx, "workout_share.workout_changed", workoutId);
    });
  }

  /** To one friend, who gets the workout: no other friend reads it. */
  answerFriend(
    context: ActorContext,
    workoutId: string,
    friendId: string,
    text: string,
  ): Promise<string> {
    return this.write(context, workoutId, friendId, text);
  }

  /** Any comment on one's own workout, whoever wrote it. */
  removeComment(context: ActorContext, workoutId: string, commentId: string): Promise<void> {
    return this.own(context, async (tx) => {
      if (!(await repo.removeComment(tx, workoutId, commentId))) throw new DomainError("not_found");
      await record(tx, "friend_comment.removed", commentId);
    });
  }

  /** "Anmäl", by the workout's owner or a guardian of theirs. */
  reportOnOwn(
    context: ActorContext,
    workoutId: string,
    commentId: string,
    input: ReportFriendCommentInput,
  ): Promise<void> {
    return this.db.withActor(context, async (tx) => {
      const row = await repo.workoutFriends(tx, workoutId);
      const comments = (row?.threads ?? []).flatMap((t) => t.comments);
      await this.report(tx, comments, true, commentId, input);
    });
  }

  // --- What one has written --------------------------------------------------------------------------

  myComments(
    context: ActorContext,
    query: { cursor?: string | undefined; limit: number },
  ): Promise<MyFriendCommentPage> {
    return this.own(context, async (tx) => {
      const rows = await repo.myComments(tx, {
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      const items: MyFriendCommentPage["items"] = [];
      for (const { id, byOwner, sealed, createdAt } of rows.slice(0, query.limit)) {
        const text = await this.encryption.decrypt(tx, sealed, commentAad(id));
        items.push({ id, onOwnWorkout: byOwner, text, createdAt: createdAt.toISOString() });
      }
      return { items, nextCursor: rows.length > query.limit ? items.at(-1)!.id : null };
    });
  }

  deleteMyComment(context: ActorContext, commentId: string): Promise<void> {
    return this.own(context, async (tx) => {
      if (!(await repo.deleteMyComment(tx, commentId))) throw new DomainError("not_found");
      await record(tx, "friend_comment.removed", commentId);
    });
  }

  // --- Reports ----------------------------------------------------------------------------------------

  /** The club's: by somebody under 18. Never one about whoever asks. */
  clubReports(context: TenantContext, query: FriendCommentReportsQuery) {
    return this.db.withTenant(context, (tx) => this.reports(tx, context.clubId, context, query));
  }

  /** Those between adults, for the operators who moderate. */
  opsReports(operator: ActorContext, query: FriendCommentReportsQuery) {
    return this.db.withActor(operator, (tx) => this.reports(tx, null, operator, query));
  }

  closeClubReport(
    context: TenantContext,
    reportId: string,
    input: CloseFriendCommentReportInput,
  ): Promise<void> {
    return this.db.withTenant(context, (tx) =>
      this.close(tx, context.clubId, context, reportId, input),
    );
  }

  closeOpsReport(
    operator: ActorContext,
    reportId: string,
    input: CloseFriendCommentReportInput,
  ): Promise<void> {
    return this.db.withActor(operator, async (tx) => {
      await this.close(tx, null, operator, reportId, input);
      await operatorActions.record(tx, {
        action: "friend_comment.report_closed",
        resourceType: "workout_friend_comment_report",
        resourceId: reportId,
        reason: null,
      });
    });
  }

  // --- "Download my data" -------------------------------------------------------------------------------

  /** As the one who asked for the file may read it; null for others. */
  async exportInTx(tx: Tx, personId: string, requesterId: string) {
    const subject = (await trainingSubjects(tx, requesterId, this.now())).find(
      (s) => s.personId === personId,
    );
    const page = subject && (await repo.friendsPage(tx, personId));
    if (!page) return null;
    const comments: {
      workoutId: string | null;
      mine: boolean;
      text: string;
      createdAt: Date;
    }[] = [];
    for (const { id, sealed, ...c } of await repo.commentsForExport(tx, personId)) {
      comments.push({ ...c, text: await this.encryption.decrypt(tx, sealed, commentAad(id)) });
    }
    return {
      sharing: page.share && {
        scope: page.share.scope,
        since: page.share.since && iso(page.share.since),
        textVersion: page.share.textVersion,
        agreedAt: iso(page.share.agreedAt),
      },
      friends: await repo.friendshipsForExport(tx, personId),
      choices: await repo.choicesForExport(tx, personId),
      cheers: await repo.cheersForExport(tx, personId),
      comments,
    };
  }

  // -----------------------------------------------------------------------------------------------

  /** Only for oneself: neither a guardian nor anybody acting for the person. */
  private own<T>(context: ActorContext, run: (tx: Tx, me: string) => Promise<T>): Promise<T> {
    const me = actorPersonId(context);
    if (context.onBehalfOf) throw new DomainError("not_allowed");
    return this.db.withActor(context, (tx) => run(tx, me));
  }

  private async requireAgreed(tx: Tx, me: string): Promise<void> {
    if ((await repo.agreedVersion(tx, me)) === null) {
      throw new DomainError("training_friends_consent");
    }
  }

  private async subject(
    tx: Tx,
    context: ActorContext,
    personId: string | undefined,
  ): Promise<SubjectView> {
    const people = await trainingSubjects(tx, actorPersonId(context), this.now());
    return pickSubject(context, people, personId);
  }

  private write(
    context: ActorContext,
    workoutId: string,
    friendId: string | null,
    text: string,
  ): Promise<string> {
    return this.own(context, async (tx) => {
      const id = uuidv7();
      const sealed = await this.encryption.encrypt(tx, null, text, commentAad(id));
      const result = await repo.writeComment(tx, { id, workoutId, friendId, sealed });
      if (result === "full") throw new DomainError("workout_comments_full");
      if (!result) throw new DomainError("not_found");
      await record(tx, "friend_comment.written", id);
      await outbox.publish(tx, "friend_comment.written", { commentId: id });
      return id;
    });
  }

  private async thread(
    tx: Tx,
    rows: readonly repo.FriendCommentRow[],
    who: { owner: TrainingFriendPerson; friend: TrainingFriendPerson; ownerReads: boolean },
  ): Promise<FriendComment[]> {
    const comments: FriendComment[] = [];
    for (const { id, byOwner, sealed, createdAt } of rows) {
      comments.push({
        id,
        author: byOwner ? who.owner : who.friend,
        mine: byOwner === who.ownerReads,
        text: await this.encryption.decrypt(tx, sealed, commentAad(id)),
        createdAt: iso(createdAt),
      });
    }
    return comments;
  }

  /** A comment the caller reads and that is not theirs, or their child's. */
  private async report(
    tx: Tx,
    comments: readonly repo.FriendCommentRow[],
    onOwn: boolean,
    commentId: string,
    input: ReportFriendCommentInput,
  ): Promise<void> {
    const found = comments.find((c) => c.id === commentId);
    if (found && found.byOwner === onOwn) throw new DomainError("chat_report_own");
    const id = uuidv7();
    const text = found && (await this.encryption.decrypt(tx, found.sealed, commentAad(found.id)));
    const sealed =
      text === undefined ? null : await this.encryption.encrypt(tx, null, text, reportAad(id));
    // Pressed twice: hidden already, and one case.
    const made = await repo.report(tx, { id, commentId, sealed, ...input });
    if (!made) throw new DomainError("not_found");
    if (!made.isNew) return;
    await record(tx, "friend_comment.reported", id);
    await outbox.publish(tx, "friend_comment.reported", { reportId: id, clubId: made.clubId });
  }

  private async reports(
    tx: Tx,
    clubId: string | null,
    context: ActorContext,
    query: FriendCommentReportsQuery,
  ): Promise<{ items: FriendReportView[]; nextCursor: string | null }> {
    const rows = await repo.reports(tx, clubId, actorPersonId(context), {
      status: query.status ?? null,
      cursor: query.cursor ?? null,
      limit: query.limit + 1,
    });
    const items: FriendReportView[] = [];
    for (const { sealed, author, ...row } of rows.slice(0, query.limit)) {
      const text = await this.encryption.decrypt(tx, sealed, reportAad(row.id));
      items.push({ ...row, text, author: author && person(author) });
    }
    return { items, nextCursor: rows.length > query.limit ? items.at(-1)!.id : null };
  }

  private async close(
    tx: Tx,
    clubId: string | null,
    context: ActorContext,
    reportId: string,
    input: CloseFriendCommentReportInput,
  ): Promise<void> {
    const by = actorPersonId(context);
    const report = await repo.lockReport(tx, clubId, reportId, by);
    if (!report) throw new DomainError("not_found");
    if (report.status === "closed") throw new DomainError("chat_report_closed");
    await repo.closeReport(tx, reportId, { outcome: input.outcome, note: input.note || null, by });
    await record(tx, "friend_comment.report_closed", reportId);
  }
}

const item = (row: repo.FriendWorkoutRow): FriendWorkout => ({
  id: row.id,
  person: person(row.friend),
  form: row.form,
  day: row.day,
  durationS: row.durationS,
  distanceM: row.distanceM,
  climbM: row.climbM,
  cheered: row.cheered,
});

/** What each event is about. */
const RESOURCES = {
  "training_friends.agreed": "person",
  "training_friends.changed": "person",
  "training_friends.withdrawn": "person",
  "training_friend.asked": "training_friendship",
  "training_friend.accepted": "training_friendship",
  "training_friend.declined": "training_friendship",
  "training_friend.ended": "training_friendship",
  "training_friend.code_made": "person",
  "training_friend.code_used": "training_friendship",
  "friend_workout.cheered": "friend_workout",
  "workout_share.workout_changed": "workout",
  "friend_comment.written": "workout_friend_comment",
  "friend_comment.removed": "workout_friend_comment",
  "friend_comment.reported": "workout_friend_comment_report",
  "friend_comment.report_closed": "workout_friend_comment_report",
} as const satisfies Partial<Record<AuditAction, string>>;

const record = (tx: Tx, action: keyof typeof RESOURCES, resourceId: string | null): Promise<void> =>
  audit.record(tx, { action, resourceType: RESOURCES[action], resourceId });
