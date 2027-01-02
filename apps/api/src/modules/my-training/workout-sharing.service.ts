// SPDX-License-Identifier: AGPL-3.0-only
// Sharing one's workouts with the leaders of a team (P3.25 part D, ADR 0082;
// docs/dpia-my-training.md, section 13).
// - Whoever decides about the workouts chooses, team by team: nothing, those
//   shared one at a time, or all of them. It is a consent of its own.
// - A leader's answer comes from app.shared_workouts(), which asks everything
//   again each time, after the endpoint's policy has asked the same. It never
//   says that something is held back, and nobody is told who has not shared.
// - What is written about a workout is kept with it, per team. Adults who
//   write to children follow the chat's rules (ADR 0047), asked of the chat.
// - Events, the audit log and the history hold IDs, never what was chosen or
//   written.

import {
  type ActorContext,
  audit,
  type Database,
  outbox,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import { isSwitchedOn, type Switch } from "@laganda/server-kit/features";
import {
  type AuditAction,
  type CloseWorkoutCommentReportInput,
  DEFAULT_SHARE_KINDS,
  type ExerciseSet,
  HEALTH_SHARE_KINDS,
  type PutTrainingShareInput,
  PutTrainingShareSchema,
  type PutWorkoutSharingInput,
  PutWorkoutSharingSchema,
  type ReportWorkoutCommentInput,
  type ShareKind,
  TRAINING_SHARE_TEXT_VERSION,
  type UpdateClubTrainingSettingsInput,
  uuidv7,
  WORKOUT_COMMENTS_MAX,
  type WorkoutCommentAuthor,
  type WorkoutSplit,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import { guardiansSeeTraining, type WorkoutResource } from "../authorization/index.ts";
import type { ChatService } from "../chat/index.ts";
import type { PrivacyAssessmentsService } from "../privacy/index.ts";
import {
  assertMaySayYes,
  pickSubject,
  type SubjectView,
  type TrainingAccess,
  trainingSubjects,
} from "./training-subjects.ts";
import { EMPTY_PART, exerciseAad, openWorkoutPart } from "./workout-parts.ts";
import * as repo from "./workout-sharing.repository.ts";

export interface SharedWorkoutItem {
  id: string;
  personId: string;
  form: string;
  day: string;
  durationS: number | null;
  distanceM: number | null;
  climbM: number | null;
  measures: Record<string, unknown>;
  pulse: number | null;
  feeling: string | null;
}
export interface SharedWorkoutWhole extends SharedWorkoutItem {
  exercises: { name: string | null; sets: ExerciseSet[] }[];
  splits: WorkoutSplit[];
}
export interface CommentView {
  id: string;
  authorId: string;
  writtenAs: WorkoutCommentAuthor;
  text: string;
  createdAt: Date;
}
export interface TeamComments {
  groupId: string;
  groupName: string;
  clubId: string;
  shown: boolean;
  comments: CommentView[];
}
export type CommentReportView = Omit<repo.CommentReportRow, "sealed"> & { text: string };

/** The workout and team that `shared_workout.read` let the caller into. */
export interface SharedRef {
  clubId: string;
  groupId: string;
  workoutId: string;
  personId: string;
}

const commentAad = (id: string) => `workout_comments:${id}`;
const reportAad = (id: string) => `workout_comment_reports:${id}`;

/** Pulse and how it felt are asked about once more, when they were not shared before. */
function requireHealthYes(
  kinds: readonly ShareKind[],
  before: readonly ShareKind[],
  confirmed: boolean,
): void {
  const added = HEALTH_SHARE_KINDS.some((k) => kinds.includes(k) && !before.includes(k));
  if (added && !confirmed) throw new DomainError("training_share_health");
}

export class WorkoutSharingService {
  private readonly db: Database;
  private readonly encryption: FieldEncryption;
  private readonly chat: ChatService;
  private readonly assessments: PrivacyAssessmentsService;
  /** FEATURE_MY_TRAINING. */
  private readonly switch: Switch;
  private readonly now: () => Date;

  constructor(
    db: Database,
    deps: {
      encryption: FieldEncryption;
      chat: ChatService;
      assessments: PrivacyAssessmentsService;
      switchedOn: Switch;
    },
    now?: () => Date,
  ) {
    this.db = db;
    this.encryption = deps.encryption;
    this.chat = deps.chat;
    this.assessments = deps.assessments;
    this.switch = deps.switchedOn;
    this.now = now ?? (() => new Date());
  }

  /** Asked each time: the operators turn it on and off (ADR 0107). */
  get switchedOn(): boolean {
    return isSwitchedOn(this.switch);
  }

  // --- The club's switch -------------------------------------------------------------------

  clubSettings(context: TenantContext): Promise<{ sharingOn: boolean }> {
    return this.db.withTenant(context, async (tx) => ({
      sharingOn: await repo.sharingOn(tx, context.clubId),
    }));
  }

  /** Off ends all reading at the next request; what people have chosen stays theirs. */
  async updateClubSettings(
    context: TenantContext,
    input: { sharingOn: boolean } & Pick<UpdateClubTrainingSettingsInput, "withoutAssessment">,
  ): Promise<void> {
    const { clubId } = context;
    await this.db.withTenant(context, async (tx) => {
      if ((await repo.sharingOn(tx, clubId)) === input.sharingOn) return;
      if (input.sharingOn) {
        await this.assessments.turnOnInTx(tx, context, "workout_sharing", input.withoutAssessment);
      }
      await repo.setSharingOn(tx, clubId, input.sharingOn);
      await audit.record(tx, {
        action: "club.workout_sharing.changed",
        resourceType: "club",
        resourceId: clubId,
        changedFields: ["sharing_on"],
      });
    });
  }

  // --- The person's choices ------------------------------------------------------------------

  shares(
    context: ActorContext,
    personId: string | undefined,
  ): Promise<{ personId: string; canChoose: boolean; teams: repo.ShareTeamRow[] }> {
    return this.db.withActor(context, async (tx) => {
      const subject = await this.subject(tx, context, personId);
      return {
        personId: subject.personId,
        canChoose: subject.rights.consent,
        // Nothing is kept, so there is nothing to share.
        teams: subject.consentedAt ? await repo.shareTeams(tx, subject.personId) : [],
      };
    });
  }

  /** What the team's leaders get from now on. `none` ends it at once, with what was chosen. */
  putShare(context: ActorContext, groupId: string, input: PutTrainingShareInput): Promise<void> {
    return this.db.withActor(context, async (tx) => {
      const data = parseInput(PutTrainingShareSchema, input);
      const subject = await this.subject(tx, context, data.personId);
      if (!subject.rights.consent) throw new DomainError("training_consent_age");
      const team = (await repo.shareTeams(tx, subject.personId)).find((t) => t.groupId === groupId);
      if (!team) throw new DomainError("not_found");
      if (data.scope === "none") {
        if (!team.share) return;
        await repo.endShare(tx, team.share.id);
        await record(tx, "workout_share.ended", "workout_share", team.share.id);
        return;
      }
      if (!subject.consentedAt) throw new DomainError("training_consent_required");
      assertMaySayYes(subject);
      if (!team.open) throw new DomainError("training_sharing_off");
      if (data.textVersion !== TRAINING_SHARE_TEXT_VERSION) {
        throw new DomainError("training_share_text");
      }
      // A choice that a guardian made, and that has ended, is nothing to go by.
      const before = team.share?.counts ? team.share : null;
      const kinds = data.kinds ?? before?.kinds ?? DEFAULT_SHARE_KINDS;
      requireHealthYes(kinds, before?.kinds ?? [], data.confirmHealth);
      const id = await repo.putShare(tx, {
        personId: subject.personId,
        groupId,
        clubId: team.clubId,
        scope: data.scope,
        kinds,
        since:
          data.scope === "chosen" || data.includeOlder
            ? null
            : before?.scope === "all" && before.since
              ? before.since
              : "today",
        textVersion: data.textVersion,
        by: actorPersonId(context),
        byGuardian: !subject.self,
        knownLeaders: team.leaderIds,
      });
      await record(tx, "workout_share.changed", "workout_share", id);
    });
  }

  /** For one workout: the teams one shares with, and what each of them gets of it. */
  sharing(context: ActorContext, workout: WorkoutResource): Promise<repo.ShareTeamRow[]> {
    return this.db.withActor(context, async (tx) =>
      (await repo.shareTeams(tx, workout.personId, workout.workoutId)).filter(
        (t) => t.share?.counts,
      ),
    );
  }

  /** Shares one workout with a team, leaves it out, or lets the team's choice apply again. */
  chooseForWorkout(
    context: ActorContext,
    workout: WorkoutResource,
    groupId: string,
    input: PutWorkoutSharingInput,
  ): Promise<void> {
    return this.db.withActor(context, async (tx) => {
      const data = parseInput(PutWorkoutSharingSchema, input);
      const team = (await repo.shareTeams(tx, workout.personId, workout.workoutId)).find(
        (t) => t.groupId === groupId,
      );
      if (!team) throw new DomainError("not_found");
      if (!team.share?.counts) throw new DomainError("training_share_none");
      if (data.choice === "shared") {
        if (team.otherClub) throw new DomainError("training_share_other_club");
        if (!team.open) throw new DomainError("training_sharing_off");
        requireHealthYes(
          data.kinds ?? [],
          [...team.share.kinds, ...(team.choice?.kinds ?? [])],
          data.confirmHealth,
        );
      }
      const by = actorPersonId(context);
      await repo.putChoice(
        tx,
        { workoutId: workout.workoutId, groupId },
        data.choice === "team"
          ? null
          : {
              shared: data.choice === "shared",
              kinds: data.choice === "shared" ? (data.kinds ?? null) : null,
              by,
              byGuardian: by !== workout.personId,
            },
      );
      await record(tx, "workout_share.workout_changed", "workout", workout.workoutId);
    });
  }

  /** "Så här ser tränaren det": what a leader would get with these kinds. */
  preview(
    context: ActorContext,
    workoutId: string,
    kinds: readonly ShareKind[],
  ): Promise<SharedWorkoutWhole> {
    return this.db.withActor(context, async (tx) => {
      const row = await repo.previewWorkout(tx, workoutId, kinds);
      if (!row) throw new DomainError("not_found");
      return this.whole(tx, row);
    });
  }

  // --- What a leader gets ----------------------------------------------------------------------

  list(
    context: TenantContext,
    groupId: string,
    query: { personId?: string | undefined; cursor?: string | undefined; limit: number },
  ): Promise<{ open: boolean; items: SharedWorkoutItem[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const open = await repo.sharingOn(tx, context.clubId);
      const rows = open
        ? await repo.sharedWorkouts(tx, groupId, {
            personId: query.personId ?? null,
            cursor: query.cursor ?? null,
            limit: query.limit + 1,
          })
        : [];
      const page = rows.slice(0, query.limit);
      const items: SharedWorkoutItem[] = [];
      for (const row of page) items.push(await this.item(tx, row));
      return {
        open,
        items,
        nextCursor: rows.length > query.limit ? page.at(-1)!.id : null,
      };
    });
  }

  view(
    context: TenantContext,
    ref: SharedRef,
  ): Promise<{ workout: SharedWorkoutWhole; comments: CommentView[] }> {
    return this.db.withTenant(context, async (tx) => {
      const found = await repo.sharedWorkout(tx, ref.groupId, ref.workoutId);
      if (!found) throw new DomainError("not_found");
      return {
        workout: await this.whole(tx, found.row),
        comments: await this.openComments(tx, found.comments),
      };
    });
  }

  // --- Comments --------------------------------------------------------------------------------

  /** By a leader who gets the workout. */
  comment(context: TenantContext, ref: SharedRef, text: string): Promise<string> {
    return this.db.withTenant(context, async (tx) => {
      await this.chat.requireMayWriteToInTx(tx, ref.clubId, actorPersonId(context), [ref.personId]);
      const before = await repo.sharedComments(tx, ref.groupId, ref.workoutId);
      if (before.length >= WORKOUT_COMMENTS_MAX) throw new DomainError("workout_comments_full");
      const id = uuidv7();
      const sealed = await this.encryption.encrypt(tx, null, text, commentAad(id));
      if (!(await repo.commentAsLeader(tx, { id, ...ref, sealed }))) {
        throw new DomainError("not_found");
      }
      await this.written(tx, ref.clubId, id);
      return id;
    });
  }

  /** By team. A guardian of a child from 13 gets those that adults wrote. */
  comments(
    context: ActorContext,
    workout: WorkoutResource,
    access: TrainingAccess,
  ): Promise<TeamComments[]> {
    return this.db.withActor(context, async (tx) => {
      const teams = new Map<string, TeamComments>();
      const shown = (await repo.shareTeams(tx, workout.personId, workout.workoutId)).filter(
        (t) => t.shown !== null,
      );
      const add = (t: Omit<TeamComments, "comments" | "shown">) => {
        const found = teams.get(t.groupId) ?? {
          groupId: t.groupId,
          groupName: t.groupName,
          clubId: t.clubId,
          shown: shown.some((s) => s.groupId === t.groupId),
          comments: [],
        };
        teams.set(t.groupId, found);
        return found;
      };
      shown.forEach(add);
      const rows = (await repo.commentsOf(tx, workout.workoutId)).filter(
        (c) => access.rights.personal || c.byAdult,
      );
      const views = await this.openComments(tx, rows);
      rows.forEach((row, i) => add(row).comments.push(views[i]!));
      return [...teams.values()];
    });
  }

  /** The person, or the guardian of a child under 13, writes to a team that gets the workout. */
  async answer(
    context: ActorContext,
    workout: WorkoutResource,
    input: { groupId: string; text: string },
  ): Promise<string> {
    const team = await this.db.withActor(context, async (tx) =>
      (await repo.shareTeams(tx, workout.personId, workout.workoutId)).find(
        (t) => t.groupId === input.groupId && t.shown !== null,
      ),
    );
    if (!team) throw new DomainError("training_share_none");
    const { clubId, groupId } = team;
    const me = actorPersonId(context);
    const self = me === workout.personId;
    return this.db.withTenant({ ...context, clubId }, async (tx) => {
      // They answer the team's leaders: only being muted in the club stops it.
      await this.chat.requireMayWriteToInTx(tx, clubId, me, []);
      const before = (await repo.commentsOf(tx, workout.workoutId)).filter(
        (c) => c.groupId === groupId,
      );
      if (before.length >= WORKOUT_COMMENTS_MAX) throw new DomainError("workout_comments_full");
      const id = uuidv7();
      await repo.insertOwnComment(tx, {
        id,
        workoutId: workout.workoutId,
        personId: workout.personId,
        groupId,
        authorId: me,
        writtenAs: self ? "person" : "guardian",
        byAdult: !self || !guardiansSeeTraining(workout.age),
        sealed: await this.encryption.encrypt(tx, null, input.text, commentAad(id)),
      });
      await this.written(tx, clubId, id);
      return id;
    });
  }

  /** Any comment on one's own workout, whoever wrote it. */
  removeComment(context: ActorContext, workoutId: string, commentId: string): Promise<void> {
    return this.db.withActor(context, async (tx) => {
      if (!(await repo.deleteComment(tx, workoutId, commentId))) throw new DomainError("not_found");
      await record(tx, "workout_comment.removed", "workout_comment", commentId);
    });
  }

  /** "Anmäl", by a leader who gets the workout. */
  reportShared(
    context: TenantContext,
    ref: SharedRef,
    commentId: string,
    input: ReportWorkoutCommentInput,
  ): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const found = (await repo.sharedComments(tx, ref.groupId, ref.workoutId)).find(
        (c) => c.id === commentId,
      );
      if (!found) throw new DomainError("not_found");
      await this.reportInTx(tx, context, { ...found, groupId: ref.groupId }, input);
    });
  }

  /** "Anmäl", by the person or a child's guardian: a comment they may read. */
  async reportOwn(
    context: ActorContext,
    workoutId: string,
    commentId: string,
    access: TrainingAccess,
    input: ReportWorkoutCommentInput,
  ): Promise<void> {
    const found = await this.db.withActor(context, async (tx) =>
      (await repo.commentsOf(tx, workoutId)).find(
        (c) => c.id === commentId && (access.rights.personal || c.byAdult),
      ),
    );
    if (!found) throw new DomainError("not_found");
    const tenant = { ...context, clubId: found.clubId };
    await this.db.withTenant(tenant, (tx) => this.reportInTx(tx, tenant, found, input));
  }

  private async reportInTx(
    tx: Tx,
    context: TenantContext,
    comment: repo.CommentRow & { groupId: string },
    input: ReportWorkoutCommentInput,
  ): Promise<void> {
    const me = actorPersonId(context);
    if (comment.authorId === me) throw new DomainError("chat_report_own");
    // Pressed twice: one case.
    if (await repo.openReportBy(tx, comment.id, me)) return;
    const { clubId } = context;
    const id = uuidv7();
    const [text] = await this.openComments(tx, [comment]);
    await repo.insertCommentReport(tx, {
      id,
      clubId,
      groupId: comment.groupId,
      commentId: comment.id,
      reporterId: me,
      reportedId: comment.authorId,
      reason: input.reason,
      note: input.note || null,
      writtenAt: comment.createdAt,
      sealed: await this.encryption.encrypt(tx, null, text!.text, reportAad(id)),
    });
    await record(tx, "workout_comment.reported", "workout_comment_report", id);
    await outbox.publish(tx, "workout_comment.reported", { clubId, reportId: id });
  }

  // --- The safeguarding officers' cases -----------------------------------------------------------

  /** Never one about the officer who asks: for them it does not exist. */
  reports(
    context: TenantContext,
    query: {
      status?: "open" | "closed" | undefined;
      cursor?: string | undefined;
      limit: number;
    },
  ): Promise<{ items: CommentReportView[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.commentReports(tx, context.clubId, actorPersonId(context), {
        status: query.status ?? null,
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      const items: CommentReportView[] = [];
      for (const { sealed, ...row } of rows.slice(0, query.limit)) {
        const text = await this.encryption.decrypt(tx, sealed, reportAad(row.id));
        items.push({ ...row, text });
      }
      return { items, nextCursor: rows.length > query.limit ? items.at(-1)!.id : null };
    });
  }

  closeReport(
    context: TenantContext,
    reportId: string,
    input: CloseWorkoutCommentReportInput,
  ): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const by = actorPersonId(context);
      const report = await repo.lockCommentReport(tx, reportId, by);
      if (!report) throw new DomainError("not_found");
      if (report.status === "closed") throw new DomainError("chat_report_closed");
      await repo.closeCommentReport(tx, reportId, {
        outcome: input.outcome,
        note: input.note || null,
        by,
      });
      await record(tx, "workout_comment.report_closed", "workout_comment_report", reportId);
    });
  }

  // --- "Download my data" ---------------------------------------------------------------------------

  /** As the one who asked for the file may read it; null without a consent, or for others. */
  async exportInTx(tx: Tx, personId: string, requesterId: string) {
    const subject = (await trainingSubjects(tx, requesterId, this.now())).find(
      (s) => s.personId === personId,
    );
    if (!subject) return null;
    const comments = (await repo.commentsForExport(tx, personId)).filter(
      (c) => subject.rights.personal || c.byAdult,
    );
    const texts = await this.openComments(tx, comments);
    return {
      shares: await repo.sharesForExport(tx, personId),
      choices: await repo.choicesForExport(tx, personId),
      comments: comments.map(({ workoutId, groupId, writtenAs, createdAt }, i) => ({
        workoutId,
        groupId,
        writtenAs,
        createdAt,
        text: texts[i]!.text,
      })),
      written: subject.self
        ? (await this.openComments(tx, await repo.writtenForExport(tx, personId))).map((c) => ({
            createdAt: c.createdAt,
            text: c.text,
          }))
        : [],
    };
  }

  // -----------------------------------------------------------------------------------------------

  private async subject(
    tx: Tx,
    context: ActorContext,
    personId: string | undefined,
  ): Promise<SubjectView> {
    const people = await trainingSubjects(tx, actorPersonId(context), this.now());
    return pickSubject(context, people, personId);
  }

  /** What is shared of the sealed part; nothing tells what was there and is not. */
  private async item(tx: Tx, row: repo.SharedWorkoutRow): Promise<SharedWorkoutItem> {
    const { sealed, kinds } = row;
    const part = sealed ? await openWorkoutPart(this.encryption, tx, row.id, sealed) : EMPTY_PART;
    return {
      id: row.id,
      personId: row.personId,
      form: row.form,
      day: row.day,
      durationS: row.durationS,
      distanceM: row.distanceM,
      climbM: row.climbM,
      measures: row.measures,
      pulse: kinds.includes("pulse") ? part.pulse : null,
      feeling: kinds.includes("feeling") ? part.feeling : null,
    };
  }

  private async whole(tx: Tx, row: repo.SharedWorkoutRow): Promise<SharedWorkoutWhole> {
    const exercises: SharedWorkoutWhole["exercises"] = [];
    for (const { id, sealedName, sets } of row.exercises) {
      exercises.push({
        name: sealedName ? await this.encryption.decrypt(tx, sealedName, exerciseAad(id)) : null,
        sets,
      });
    }
    return { ...(await this.item(tx, row)), exercises, splits: row.splits };
  }

  private async openComments(tx: Tx, rows: readonly repo.CommentRow[]): Promise<CommentView[]> {
    const views: CommentView[] = [];
    for (const { id, authorId, writtenAs, sealed, createdAt } of rows) {
      const text = await this.encryption.decrypt(tx, sealed, commentAad(id));
      views.push({ id, authorId, writtenAs, text, createdAt });
    }
    return views;
  }

  private async written(tx: Tx, clubId: string, commentId: string): Promise<void> {
    await record(tx, "workout_comment.written", "workout_comment", commentId);
    await outbox.publish(tx, "workout_comment.written", { clubId, commentId });
  }
}

const record = (
  tx: Tx,
  action: AuditAction,
  resourceType: string,
  resourceId: string,
): Promise<void> => audit.record(tx, { action, resourceType, resourceId });
