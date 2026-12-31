// SPDX-License-Identifier: AGPL-3.0-only
// Friends in "Min träning" (P3.25 part E): who they are, what one shares with
// them, what they show, "Heja!" and the comments. A guardian of somebody aged
// 13–17 reads with `personId`. Every address answers 404 while
// FEATURE_TRAINING_FRIENDS is off.
import {
  type AnswerFriendCommentInput,
  AnswerFriendCommentSchema,
  type AnswerTrainingFriendInput,
  AnswerTrainingFriendSchema,
  type AskedTrainingFriend,
  AskedTrainingFriendSchema,
  type AskTrainingFriendInput,
  AskTrainingFriendSchema,
  FriendCommentCreatedSchema,
  type FriendFeedQuery,
  FriendFeedQuerySchema,
  FriendQuestionParamsSchema,
  type FriendsQuery,
  FriendsQuerySchema,
  FriendWorkoutCommentParamsSchema,
  type FriendWorkoutPage,
  FriendWorkoutPageSchema,
  FriendWorkoutParamsSchema,
  type FriendWorkoutView,
  FriendWorkoutViewSchema,
  GroupParamsSchema,
  type MyFriendCommentPage,
  MyFriendCommentPageSchema,
  MyFriendCommentParamsSchema,
  type PageQuery,
  PageQuerySchema,
  type PutFriendSharingInput,
  PutFriendSharingSchema,
  type PutWorkoutFriendsInput,
  PutWorkoutFriendsSchema,
  type ReportFriendCommentInput,
  ReportFriendCommentSchema,
  type TrainingFriendCandidatePage,
  TrainingFriendCandidatePageSchema,
  type TrainingFriendCode,
  TrainingFriendCodeSchema,
  TrainingFriendParamsSchema,
  type TrainingFriendPerson,
  TrainingFriendPersonSchema,
  type TrainingFriends,
  TrainingFriendsSchema,
  type UseTrainingFriendCodeInput,
  UseTrainingFriendCodeSchema,
  WorkoutCommentParamsSchema,
  type WorkoutFriends,
  WorkoutFriendsSchema,
  WorkoutParamsSchema,
  type WriteFriendCommentInput,
  WriteFriendCommentSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Header, Param, Query } from "@nestjs/common";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  friendWorkoutRights,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
  workoutRights,
} from "../authorization/index.ts";
import { PeopleService } from "../people/index.ts";
import { TrainingFriendsService } from "./training-friends.service.ts";
import { TrainingNames } from "./training-names.ts";

const TAGS = ["my-training"];
const NO_STORE = ["Cache-Control", "no-store"] as const;
const READ = { permission: "friend_workout.read", resource: "friend_workout" } as const;
const WRITE = { permission: "friend_workout.write", resource: "friend_workout" } as const;

@Controller()
export class TrainingFriendsController {
  private readonly service: TrainingFriendsService;
  private readonly names: TrainingNames;

  constructor(friends: TrainingFriendsService, people: PeopleService, presenter: PersonPresenter) {
    this.service = friends;
    this.names = new TrainingNames(people, presenter);
  }

  // --- The friends ---------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "me/training/friends",
    summary: "My (or my child's) friends, the open questions and what is shared with them",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: FriendsQuerySchema },
    response: TrainingFriendsSchema,
  })
  page(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: FriendsQuery,
  ): Promise<TrainingFriends> {
    return this.friends.page(authz.context, query.personId);
  }

  @Endpoint({
    method: "PUT",
    path: "me/training/friends/sharing",
    summary: "Agree to having friends, and choose what all of them get: nothing, chosen or all",
    tags: TAGS,
    access: { authenticated: true },
    request: { body: PutFriendSharingSchema },
    response: z.null(),
    status: 204,
  })
  async putSharing(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: PutFriendSharingInput,
  ): Promise<null> {
    await this.friends.putSharing(authz.context, body);
    return null;
  }

  @Endpoint({
    method: "DELETE",
    path: "me/training/friends/sharing",
    summary: "Take the consent back: friends, questions, cheers and comments are deleted",
    tags: TAGS,
    access: { authenticated: true },
    response: z.null(),
    status: 204,
  })
  async withdraw(@CurrentAuthorization() authz: RequestAuthorization): Promise<null> {
    await this.friends.withdraw(authz.context);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "me/training/friends/questions",
    summary: "Ask somebody in a team of mine; every refusal reads the same",
    tags: TAGS,
    access: { authenticated: true },
    request: { body: AskTrainingFriendSchema },
    response: AskedTrainingFriendSchema,
  })
  async ask(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: AskTrainingFriendInput,
  ): Promise<AskedTrainingFriend> {
    return { status: await this.friends.ask(authz.context, body.personId) };
  }

  @Endpoint({
    method: "POST",
    path: "me/training/friends/questions/:questionId/answer",
    summary: "Yes or no; whoever asked is not told of a no",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: FriendQuestionParamsSchema, body: AnswerTrainingFriendSchema },
    response: z.null(),
    status: 204,
  })
  async answer(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof FriendQuestionParamsSchema>,
    @Body() body: AnswerTrainingFriendInput,
  ): Promise<null> {
    await this.friends.answer(authz.context, params.questionId, body.accept);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "me/training/friends/code",
    summary: "A code to show somebody: works once and for 24 hours, and ends my last one",
    tags: TAGS,
    access: { authenticated: true },
    response: TrainingFriendCodeSchema,
    status: 201,
  })
  @Header(...NO_STORE)
  async makeCode(@CurrentAuthorization() authz: RequestAuthorization): Promise<TrainingFriendCode> {
    const { code, expiresAt } = await this.friends.makeCode(authz.context);
    return { code, expiresAt: expiresAt.toISOString() };
  }

  @Endpoint({
    method: "POST",
    path: "me/training/friends/code/use",
    summary: "Become friends with whoever showed the code; whoever showed it is told",
    tags: TAGS,
    access: { authenticated: true },
    request: { body: UseTrainingFriendCodeSchema },
    response: TrainingFriendPersonSchema,
  })
  useCode(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: UseTrainingFriendCodeInput,
  ): Promise<TrainingFriendPerson> {
    return this.friends.useCode(authz.context, body.code);
  }

  // Before `friends/:personId`: these are words, not IDs.
  @Endpoint({
    method: "GET",
    path: "me/training/friends/feed",
    summary: "What my (or my child's) friends show of their workouts, newest first",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: FriendFeedQuerySchema },
    response: FriendWorkoutPageSchema,
  })
  feed(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: FriendFeedQuery,
  ): Promise<FriendWorkoutPage> {
    return this.friends.feed(authz.context, query);
  }

  @Endpoint({
    method: "GET",
    path: "me/training/friends/comments",
    summary: "What I have written to friends, newest first, to delete it when I like",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: PageQuerySchema },
    response: MyFriendCommentPageSchema,
  })
  myComments(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PageQuery,
  ): Promise<MyFriendCommentPage> {
    return this.friends.myComments(authz.context, query);
  }

  @Endpoint({
    method: "DELETE",
    path: "me/training/friends/comments/:commentId",
    summary: "Delete a comment I wrote",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: MyFriendCommentParamsSchema },
    response: z.null(),
    status: 204,
  })
  async deleteMyComment(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof MyFriendCommentParamsSchema>,
  ): Promise<null> {
    await this.friends.deleteMyComment(authz.context, params.commentId);
    return null;
  }

  @Endpoint({
    method: "DELETE",
    path: "me/training/friends/:personId",
    summary: "End a friendship at once, or take back my question; the other is not told",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: TrainingFriendParamsSchema },
    response: z.null(),
    status: 204,
  })
  async end(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof TrainingFriendParamsSchema>,
  ): Promise<null> {
    await this.friends.end(authz.context, params.personId);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/training-friends/candidates",
    summary: "Those in a team of mine whom I may ask to be friends",
    tags: TAGS,
    access: { permission: "group.training_friends.ask", resource: "group" },
    request: { params: GroupParamsSchema, query: PageQuerySchema },
    response: TrainingFriendCandidatePageSchema,
  })
  async candidates(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PageQuery,
  ): Promise<TrainingFriendCandidatePage> {
    const group = resourceOf(authz, "group");
    const context = tenantContext(authz, group.clubId);
    const page = await this.friends.candidates(context, group.groupId, query);
    const people = await this.names.inClub(
      authz,
      group.clubId,
      page.items.map((c) => c.personId),
      group,
    );
    return {
      items: page.items.flatMap(({ personId, state }) => {
        const person = people.get(personId);
        return person ? [{ person, state }] : [];
      }),
      nextCursor: page.nextCursor,
    };
  }

  // --- A friend's workout ----------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "friend-workouts/:workoutId",
    summary: "A friend's workout, with its exercises and what the two have written",
    tags: TAGS,
    access: READ,
    request: { params: FriendWorkoutParamsSchema, query: FriendsQuerySchema },
    response: FriendWorkoutViewSchema,
  })
  view(@CurrentAuthorization() authz: RequestAuthorization): Promise<FriendWorkoutView> {
    const ref = resourceOf(authz, "friend_workout");
    return this.friends.view(authz.context, ref, friendWorkoutRights(authz.actor, ref).write);
  }

  @Endpoint({
    method: "PUT",
    path: "friend-workouts/:workoutId/cheer",
    summary: "Say Heja! to a friend about a workout",
    tags: TAGS,
    access: WRITE,
    request: { params: FriendWorkoutParamsSchema },
    response: z.null(),
    status: 204,
  })
  async cheer(@CurrentAuthorization() authz: RequestAuthorization): Promise<null> {
    await this.friends.cheer(authz.context, resourceOf(authz, "friend_workout"), true);
    return null;
  }

  @Endpoint({
    method: "DELETE",
    path: "friend-workouts/:workoutId/cheer",
    summary: "Take my Heja! back",
    tags: TAGS,
    access: WRITE,
    request: { params: FriendWorkoutParamsSchema },
    response: z.null(),
    status: 204,
  })
  async uncheer(@CurrentAuthorization() authz: RequestAuthorization): Promise<null> {
    await this.friends.cheer(authz.context, resourceOf(authz, "friend_workout"), false);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "friend-workouts/:workoutId/comments",
    summary: "Write to a friend about a workout; no other friend reads it",
    tags: TAGS,
    access: WRITE,
    request: { params: FriendWorkoutParamsSchema, body: WriteFriendCommentSchema },
    response: FriendCommentCreatedSchema,
    status: 201,
  })
  async comment(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: WriteFriendCommentInput,
  ): Promise<{ id: string }> {
    const ref = resourceOf(authz, "friend_workout");
    return { id: await this.friends.comment(authz.context, ref, body.text) };
  }

  @Endpoint({
    method: "POST",
    path: "friend-workouts/:workoutId/comments/:commentId/report",
    summary: "Report what a friend wrote to me, or to my child: hidden at once",
    tags: TAGS,
    access: READ,
    request: {
      params: FriendWorkoutCommentParamsSchema,
      query: FriendsQuerySchema,
      body: ReportFriendCommentSchema,
    },
    response: z.null(),
    status: 204,
  })
  async reportToFriend(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof FriendWorkoutCommentParamsSchema>,
    @Body() body: ReportFriendCommentInput,
  ): Promise<null> {
    const ref = resourceOf(authz, "friend_workout");
    await this.friends.reportToFriend(authz.context, ref, params.commentId, body);
    return null;
  }

  // --- One's own workout, as the friends have it --------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "me/workouts/:workoutId/friends",
    summary: "Whether friends get this workout, who cheered and what has been written",
    tags: TAGS,
    access: { permission: "workout.read", resource: "workout" },
    request: { params: WorkoutParamsSchema },
    response: WorkoutFriendsSchema,
  })
  workout(@CurrentAuthorization() authz: RequestAuthorization): Promise<WorkoutFriends> {
    const workout = resourceOf(authz, "workout");
    const { consent } = workoutRights(authz.actor, workout);
    const self = consent && authz.actor.principalPersonId === workout.personId;
    return this.friends.workout(authz.context, workout.workoutId, self);
  }

  @Endpoint({
    method: "PUT",
    path: "me/workouts/:workoutId/friends",
    summary: "Share this workout with my friends, leave it out, or as my choice for all says",
    tags: TAGS,
    access: { permission: "workout.share", resource: "workout" },
    request: { params: WorkoutParamsSchema, body: PutWorkoutFriendsSchema },
    response: z.null(),
    status: 204,
  })
  async choose(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: PutWorkoutFriendsInput,
  ): Promise<null> {
    await this.friends.choose(authz.context, this.ownWorkout(authz), body);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "me/workouts/:workoutId/friends/comments",
    summary: "Write to one friend about my workout; no other friend reads it",
    tags: TAGS,
    access: { permission: "workout.comment", resource: "workout" },
    request: { params: WorkoutParamsSchema, body: AnswerFriendCommentSchema },
    response: FriendCommentCreatedSchema,
    status: 201,
  })
  async answerFriend(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: AnswerFriendCommentInput,
  ): Promise<{ id: string }> {
    const workoutId = this.ownWorkout(authz);
    return {
      id: await this.friends.answerFriend(authz.context, workoutId, body.friendId, body.text),
    };
  }

  @Endpoint({
    method: "DELETE",
    path: "me/workouts/:workoutId/friends/comments/:commentId",
    summary: "Remove any comment on my workout",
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
    await this.friends.removeComment(authz.context, this.ownWorkout(authz), params.commentId);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "me/workouts/:workoutId/friends/comments/:commentId/report",
    summary: "Report what a friend wrote about my (or my child's) workout: hidden at once",
    tags: TAGS,
    access: { permission: "workout.read", resource: "workout" },
    request: { params: WorkoutCommentParamsSchema, body: ReportFriendCommentSchema },
    response: z.null(),
    status: 204,
  })
  async reportOnOwn(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof WorkoutCommentParamsSchema>,
    @Body() body: ReportFriendCommentInput,
  ): Promise<null> {
    const { workoutId } = resourceOf(authz, "workout");
    await this.friends.reportOnOwn(authz.context, workoutId, params.commentId, body);
    return null;
  }

  /** The person's own: a guardian of a child under 13 has nothing to choose here. */
  private ownWorkout(authz: RequestAuthorization): string {
    const { workoutId, personId } = resourceOf(authz, "workout");
    if (authz.actor.principalPersonId !== personId) throw new DomainError("training_friends_age");
    return workoutId;
  }

  /** The service while the function is on; else its addresses do not exist. */
  private get friends(): TrainingFriendsService {
    if (!this.service.switchedOn) throw new DomainError("not_found");
    return this.service;
  }
}
