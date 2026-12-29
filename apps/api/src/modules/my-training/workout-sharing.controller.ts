// SPDX-License-Identifier: AGPL-3.0-only
// Sharing workouts with a team's leaders (P3.25 part D): the club's switch,
// the person's choices, what a leader gets, the comments and their reports.
// Every address answers 404 while FEATURE_MY_TRAINING is off.
import type { TenantContext } from "@laganda/db";
import {
  type AnswerWorkoutCommentInput,
  AnswerWorkoutCommentSchema,
  type CloseWorkoutCommentReportInput,
  CloseWorkoutCommentReportSchema,
  ClubParamsSchema,
  type ClubTrainingSettings,
  ClubTrainingSettingsSchema,
  GroupParamsSchema,
  type PersonSummary,
  type PutTrainingShareInput,
  PutTrainingShareSchema,
  type PutWorkoutSharingInput,
  PutWorkoutSharingSchema,
  type ReportWorkoutCommentInput,
  ReportWorkoutCommentSchema,
  SharedWorkoutCommentParamsSchema,
  type SharedWorkoutDetail,
  SharedWorkoutDetailSchema,
  type SharedWorkoutPage,
  SharedWorkoutPageSchema,
  SharedWorkoutParamsSchema,
  type SharedWorkoutQuery,
  SharedWorkoutQuerySchema,
  type SharedWorkoutView,
  SharedWorkoutViewSchema,
  ShareGroupParamsSchema,
  type SharePreviewQuery,
  SharePreviewQuerySchema,
  type TrainingShares,
  TrainingSharesSchema,
  type TrainingSubjectQuery,
  TrainingSubjectQuerySchema,
  type UpdateClubTrainingSettingsInput,
  UpdateClubTrainingSettingsSchema,
  type WorkoutComment,
  WorkoutCommentCreatedSchema,
  WorkoutCommentParamsSchema,
  type WorkoutCommentReportPage,
  WorkoutCommentReportPageSchema,
  WorkoutCommentReportParamsSchema,
  type WorkoutCommentReportsQuery,
  WorkoutCommentReportsQuerySchema,
  type WorkoutComments,
  WorkoutCommentsSchema,
  WorkoutGroupParamsSchema,
  WorkoutParamsSchema,
  type WorkoutSharing,
  WorkoutSharingSchema,
  type WriteWorkoutCommentInput,
  WriteWorkoutCommentSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
  workoutRights,
} from "../authorization/index.ts";
import { PeopleService } from "../people/index.ts";
import { GivenProgrammesService } from "./given-programmes.service.ts";
import { TrainingNames } from "./training-names.ts";
import { type CommentView, WorkoutSharingService } from "./workout-sharing.service.ts";

const TAGS = ["my-training"];

const toComment = (
  c: CommentView,
  author: PersonSummary | null,
  authz: RequestAuthorization,
): WorkoutComment => ({
  id: c.id,
  author,
  writtenAs: c.writtenAs,
  mine: c.authorId === authz.actor.principalPersonId,
  text: c.text,
  createdAt: c.createdAt.toISOString(),
});

const workoutOf = (authz: RequestAuthorization) => {
  const workout = resourceOf(authz, "workout");
  return {
    workout,
    access: { rights: workoutRights(authz.actor, workout), age: workout.age },
  };
};

@Controller()
export class WorkoutSharingController {
  private readonly service: WorkoutSharingService;
  private readonly given: GivenProgrammesService;
  private readonly names: TrainingNames;

  constructor(
    sharing: WorkoutSharingService,
    given: GivenProgrammesService,
    people: PeopleService,
    presenter: PersonPresenter,
  ) {
    this.service = sharing;
    this.given = given;
    this.names = new TrainingNames(people, presenter);
  }

  // --- The club's switch -------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/training-settings",
    summary: "What the club has turned on: sharing workouts, and programmes for one person",
    tags: TAGS,
    access: { permission: "club.workout_sharing.configure", resource: "club" },
    request: { params: ClubParamsSchema },
    response: ClubTrainingSettingsSchema,
  })
  clubSettings(@CurrentAuthorization() authz: RequestAuthorization): Promise<ClubTrainingSettings> {
    return this.settingsOf(tenantContext(authz, resourceOf(authz, "club").clubId));
  }

  @Endpoint({
    method: "PUT",
    path: "clubs/:clubId/training-settings",
    summary:
      "Turn one of them on or off; on asks for an assessment, or the reason to go on without",
    tags: TAGS,
    access: { permission: "club.workout_sharing.configure", resource: "club" },
    request: { params: ClubParamsSchema, body: UpdateClubTrainingSettingsSchema },
    response: ClubTrainingSettingsSchema,
  })
  async updateClubSettings(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: UpdateClubTrainingSettingsInput,
  ): Promise<ClubTrainingSettings> {
    const context = tenantContext(authz, resourceOf(authz, "club").clubId);
    const { sharingOn, personProgrammesOn, withoutAssessment } = body;
    if (sharingOn !== undefined) {
      await this.sharing.updateClubSettings(context, { sharingOn, withoutAssessment });
    }
    if (personProgrammesOn !== undefined) {
      const { given } = this;
      if (!given.switchedOn) throw new DomainError("not_found");
      await given.switchPersonProgrammes(context, personProgrammesOn, withoutAssessment);
    }
    return this.settingsOf(context);
  }

  private async settingsOf(context: TenantContext): Promise<ClubTrainingSettings> {
    const { sharingOn } = await this.sharing.clubSettings(context);
    return { sharingOn, personProgrammesOn: await this.given.personProgrammesOn(context) };
  }

  // --- The person's choices ------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "me/training/shares",
    summary: "The teams I (or my child) may share workouts with, what is shared and with whom",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: TrainingSubjectQuerySchema },
    response: TrainingSharesSchema,
  })
  async shares(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: TrainingSubjectQuery,
  ): Promise<TrainingShares> {
    const { teams, ...view } = await this.sharing.shares(authz.context, query.personId);
    const nameOf = await this.names.inClubs(
      authz,
      teams.map((t) => ({ clubId: t.clubId, personIds: t.leaderIds })),
    );
    return {
      ...view,
      items: teams.map((t) => {
        const share = t.share?.counts ? t.share : null;
        const leaders = t.leaderIds.flatMap((id) => nameOf(t.clubId, id) ?? []);
        return {
          groupId: t.groupId,
          groupName: t.groupName,
          clubId: t.clubId,
          clubName: t.clubName,
          open: t.open,
          scope: share?.scope ?? "none",
          kinds: share?.kinds ?? [],
          since: share?.since?.toISOString() ?? null,
          chosenAt: share?.chosenAt.toISOString() ?? null,
          endedAtThirteen: t.share !== null && share === null,
          leaders,
          leadersHidden: t.leaderIds.length - leaders.length,
        };
      }),
    };
  }

  @Endpoint({
    method: "PUT",
    path: "me/training/shares/:groupId",
    summary: "Choose what the leaders of a team get: nothing, chosen workouts or all of them",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: ShareGroupParamsSchema, body: PutTrainingShareSchema },
    response: z.null(),
    status: 204,
  })
  async putShare(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ShareGroupParamsSchema>,
    @Body() body: PutTrainingShareInput,
  ): Promise<null> {
    await this.sharing.putShare(authz.context, params.groupId, body);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "me/workouts/:workoutId/sharing",
    summary: "Who gets this workout, team by team, and what of it",
    tags: TAGS,
    access: { permission: "workout.read", resource: "workout" },
    request: { params: WorkoutParamsSchema },
    response: WorkoutSharingSchema,
  })
  async workoutSharing(
    @CurrentAuthorization() authz: RequestAuthorization,
  ): Promise<WorkoutSharing> {
    const { workout, access } = workoutOf(authz);
    const teams = await this.sharing.sharing(authz.context, workout);
    return {
      workoutId: workout.workoutId,
      canChoose: access.rights.consent,
      items: teams.map((t) => ({
        groupId: t.groupId,
        groupName: t.groupName,
        clubId: t.clubId,
        clubName: t.clubName,
        open: t.open,
        scope: t.share!.scope,
        teamKinds: t.share!.kinds,
        choice: t.choice === null ? "team" : t.choice.shared ? "shared" : "left_out",
        kinds: t.shown,
        otherClub: t.otherClub,
      })),
    };
  }

  @Endpoint({
    method: "PUT",
    path: "me/workouts/:workoutId/sharing/:groupId",
    summary: "Share this workout with the team, leave it out, or as the team's choice says",
    tags: TAGS,
    access: { permission: "workout.share", resource: "workout" },
    request: { params: WorkoutGroupParamsSchema, body: PutWorkoutSharingSchema },
    response: z.null(),
    status: 204,
  })
  async chooseForWorkout(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof WorkoutGroupParamsSchema>,
    @Body() body: PutWorkoutSharingInput,
  ): Promise<null> {
    const workout = resourceOf(authz, "workout");
    await this.sharing.chooseForWorkout(authz.context, workout, params.groupId, body);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "me/workouts/:workoutId/as-shared",
    summary: "Exactly what a leader would get of this workout with these kinds, before saving",
    tags: TAGS,
    access: { permission: "workout.share", resource: "workout" },
    request: { params: WorkoutParamsSchema, query: SharePreviewQuerySchema },
    response: SharedWorkoutDetailSchema,
  })
  async preview(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: SharePreviewQuery,
  ): Promise<SharedWorkoutDetail> {
    const { workoutId } = resourceOf(authz, "workout");
    const { personId, ...workout } = await this.sharing.preview(
      authz.context,
      workoutId,
      query.kinds,
    );
    const person = await this.names.ownOrWard(authz, personId);
    if (!person) throw new DomainError("not_found");
    return { ...workout, person };
  }

  // --- Comments, the person's side ---------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "me/workouts/:workoutId/comments",
    summary: "What has been written about the workout, team by team",
    tags: TAGS,
    access: { permission: "workout.read", resource: "workout" },
    request: { params: WorkoutParamsSchema },
    response: WorkoutCommentsSchema,
  })
  async comments(@CurrentAuthorization() authz: RequestAuthorization): Promise<WorkoutComments> {
    const { workout, access } = workoutOf(authz);
    const teams = await this.sharing.comments(authz.context, workout, access);
    const nameOf = await this.names.inClubs(
      authz,
      teams.map((t) => ({ clubId: t.clubId, personIds: t.comments.map((c) => c.authorId) })),
    );
    return {
      canWrite: access.rights.personal,
      teams: teams.map((t) => ({
        groupId: t.groupId,
        groupName: t.groupName,
        shown: t.shown,
        comments: t.comments.map((c) => toComment(c, nameOf(t.clubId, c.authorId), authz)),
      })),
    };
  }

  @Endpoint({
    method: "POST",
    path: "me/workouts/:workoutId/comments",
    summary: "Answer the leaders of a team that gets the workout",
    tags: TAGS,
    access: { permission: "workout.comment", resource: "workout" },
    request: { params: WorkoutParamsSchema, body: AnswerWorkoutCommentSchema },
    response: WorkoutCommentCreatedSchema,
    status: 201,
  })
  async answer(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: AnswerWorkoutCommentInput,
  ): Promise<{ id: string }> {
    return {
      id: await this.sharing.answer(authz.context, resourceOf(authz, "workout"), body),
    };
  }

  @Endpoint({
    method: "DELETE",
    path: "me/workouts/:workoutId/comments/:commentId",
    summary: "Remove any comment on my (or my child's) workout",
    tags: TAGS,
    access: { permission: "workout.comment", resource: "workout" },
    request: { params: WorkoutCommentParamsSchema },
    response: z.null(),
    status: 204,
  })
  async removeComment(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof WorkoutCommentParamsSchema>,
  ): Promise<null> {
    await this.sharing.removeComment(authz.context, params.workoutId, params.commentId);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "me/workouts/:workoutId/comments/:commentId/report",
    summary: "Report a comment to the club's safeguarding officers, never to whom it is about",
    tags: TAGS,
    access: { permission: "workout.read", resource: "workout" },
    request: { params: WorkoutCommentParamsSchema, body: ReportWorkoutCommentSchema },
    response: z.null(),
    status: 204,
  })
  async reportOwn(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof WorkoutCommentParamsSchema>,
    @Body() body: ReportWorkoutCommentInput,
  ): Promise<null> {
    const { workout, access } = workoutOf(authz);
    await this.sharing.reportOwn(authz.context, workout.workoutId, params.commentId, access, body);
    return null;
  }

  // --- The leaders of a team -----------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/shared-workouts",
    summary: "The workouts shared with the team I lead, newest first; or one person's",
    tags: TAGS,
    access: { permission: "group.shared_workouts.read", resource: "group" },
    request: { params: GroupParamsSchema, query: SharedWorkoutQuerySchema },
    response: SharedWorkoutPageSchema,
  })
  async list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: SharedWorkoutQuery,
  ): Promise<SharedWorkoutPage> {
    const group = resourceOf(authz, "group");
    const context = tenantContext(authz, group.clubId);
    const page = await this.sharing.list(context, group.groupId, query);
    const people = await this.names.inClub(
      authz,
      group.clubId,
      page.items.map((w) => w.personId),
      group,
    );
    return {
      ...page,
      items: page.items.flatMap(({ personId, ...workout }) => {
        const person = people.get(personId);
        return person ? [{ ...workout, person }] : [];
      }),
    };
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/shared-workouts/:workoutId",
    summary: "One of them, with its exercises and the comments",
    tags: TAGS,
    access: { permission: "shared_workout.read", resource: "shared_workout" },
    request: { params: SharedWorkoutParamsSchema },
    response: SharedWorkoutViewSchema,
  })
  async view(@CurrentAuthorization() authz: RequestAuthorization): Promise<SharedWorkoutView> {
    const ref = resourceOf(authz, "shared_workout");
    const { workout, comments } = await this.sharing.view(tenantContext(authz, ref.clubId), ref);
    const { personId, ...rest } = workout;
    const people = await this.names.inClub(authz, ref.clubId, [
      personId,
      ...comments.map((c) => c.authorId),
    ]);
    const person = people.get(personId);
    if (!person) throw new DomainError("not_found");
    return {
      ...rest,
      person,
      comments: comments.map((c) => toComment(c, people.get(c.authorId) ?? null, authz)),
    };
  }

  @Endpoint({
    method: "POST",
    path: "groups/:groupId/shared-workouts/:workoutId/comments",
    summary: "Write about it; the person reads it, and the guardians of a child",
    tags: TAGS,
    access: { permission: "shared_workout.comment", resource: "shared_workout" },
    request: { params: SharedWorkoutParamsSchema, body: WriteWorkoutCommentSchema },
    response: WorkoutCommentCreatedSchema,
    status: 201,
  })
  async comment(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: WriteWorkoutCommentInput,
  ): Promise<{ id: string }> {
    const ref = resourceOf(authz, "shared_workout");
    return { id: await this.sharing.comment(tenantContext(authz, ref.clubId), ref, body.text) };
  }

  @Endpoint({
    method: "POST",
    path: "groups/:groupId/shared-workouts/:workoutId/comments/:commentId/report",
    summary: "Report a comment to the club's safeguarding officers, never to whom it is about",
    tags: TAGS,
    access: { permission: "shared_workout.read", resource: "shared_workout" },
    request: { params: SharedWorkoutCommentParamsSchema, body: ReportWorkoutCommentSchema },
    response: z.null(),
    status: 204,
  })
  async report(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof SharedWorkoutCommentParamsSchema>,
    @Body() body: ReportWorkoutCommentInput,
  ): Promise<null> {
    const ref = resourceOf(authz, "shared_workout");
    const context = tenantContext(authz, ref.clubId);
    await this.sharing.reportShared(context, ref, params.commentId, body);
    return null;
  }

  // --- The safeguarding officers -------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/safeguarding/workout-comments",
    summary: "Reported comments about workouts, newest first; never those about oneself",
    tags: ["safeguarding"],
    access: { permission: "club.safeguarding.handle", resource: "club" },
    request: { params: ClubParamsSchema, query: WorkoutCommentReportsQuerySchema },
    response: WorkoutCommentReportPageSchema,
  })
  async reports(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: WorkoutCommentReportsQuery,
  ): Promise<WorkoutCommentReportPage> {
    const { clubId } = resourceOf(authz, "club");
    const page = await this.sharing.reports(tenantContext(authz, clubId), query);
    const people = await this.names.inClub(
      authz,
      clubId,
      page.items.flatMap((r) => [r.reporterId, r.reportedId]),
    );
    return {
      items: page.items.map(({ reporterId, reportedId, commentId, ...r }) => ({
        ...r,
        reporter: people.get(reporterId) ?? null,
        reported: people.get(reportedId) ?? null,
        commentRemains: commentId !== null,
        writtenAt: r.writtenAt.toISOString(),
        createdAt: r.createdAt.toISOString(),
        closedAt: r.closedAt?.toISOString() ?? null,
      })),
      nextCursor: page.nextCursor,
    };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/safeguarding/workout-comments/:reportId/close",
    summary: "Close a report with what was decided; the comment can be removed",
    tags: ["safeguarding"],
    access: { permission: "club.safeguarding.handle", resource: "club" },
    request: { params: WorkoutCommentReportParamsSchema, body: CloseWorkoutCommentReportSchema },
    response: z.null(),
    status: 204,
  })
  async closeReport(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof WorkoutCommentReportParamsSchema>,
    @Body() body: CloseWorkoutCommentReportInput,
  ): Promise<null> {
    const context = tenantContext(authz, resourceOf(authz, "club").clubId);
    await this.sharing.closeReport(context, params.reportId, body);
    return null;
  }

  /** The service while the tool is on; else its addresses do not exist. */
  private get sharing(): WorkoutSharingService {
    if (!this.service.switchedOn) throw new DomainError("not_found");
    return this.service;
  }
}
