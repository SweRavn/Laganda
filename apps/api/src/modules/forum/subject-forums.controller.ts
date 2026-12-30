// SPDX-License-Identifier: AGPL-3.0-only
// Forums on any subject (P3.42 part C1, ADR 0104). Like the forum about the
// service they answer 404 to everybody they are not for, and while an operator
// has not turned them on. A forum by invitation is not there for anybody
// outside it, and nobody but its moderators is told who is in one.

import {
  AnswerForumNamingSchema,
  type AnswerForumObjectionInput,
  AnswerForumObjectionSchema,
  AnswerForumRequestSchema,
  type ChangeForumInput,
  ChangeForumSchema,
  type ClubForumInvitationPage,
  ClubForumInvitationPageSchema,
  ClubParamsSchema,
  type FindForumsQuery,
  FindForumsQuerySchema,
  type ForumClubsToInvite,
  ForumClubsToInviteSchema,
  ForumInvitationParamsSchema,
  type ForumInvitedClubPage,
  ForumInvitedClubPageSchema,
  type ForumJoined,
  ForumJoinedSchema,
  type ForumList,
  ForumListSchema,
  type ForumMemberPage,
  ForumMemberPageSchema,
  ForumMemberParamsSchema,
  type ForumModeration,
  ForumModerationSchema,
  ForumModeratorsQuerySchema,
  type ForumModeratorsToAsk,
  ForumModeratorsToAskSchema,
  ForumNameQuerySchema,
  ForumNamingParamsSchema,
  ForumOwnDecisionParamsSchema,
  ForumOwnPostParamsSchema,
  ForumOwnReportParamsSchema,
  type ForumPageQuery,
  ForumPageQuerySchema,
  ForumParamsSchema,
  type ForumRequestPage,
  ForumRequestPageSchema,
  ForumRequestParamsSchema,
  ForumStartedSchema,
  type HideForumPostInput,
  HideForumPostSchema,
  InviteClubToForumSchema,
  JoinForumSchema,
  type NameForumModeratorInput,
  NameForumModeratorSchema,
  OkSchema,
  type OpsForumDecisionPage,
  OpsForumDecisionPageSchema,
  type OpsForumDecisionsQuery,
  OpsForumDecisionsQuerySchema,
  type OpsForumReportPage,
  OpsForumReportPageSchema,
  type OpsForumReportsQuery,
  OpsForumReportsQuerySchema,
  type ShutOutOfForumInput,
  ShutOutOfForumSchema,
  type StartForumInput,
  StartForumSchema,
  type SubjectForum,
  SubjectForumSchema,
  type TakeAwayForumMemberInput,
  TakeAwayForumMemberSchema,
} from "@laganda/shared";
import { Body, Controller, Header, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  PersonPresenter,
  type RequestAuthorization,
  tenantContext,
} from "../authorization/index.ts";
import { PeopleService } from "../people/index.ts";
import { aboutForum, reader } from "./forum.context.ts";
import { ForumModerationService } from "./forum-moderation.service.ts";
import { SubjectForumService } from "./forum-subjects.service.ts";

const TAGS = ["forum"];
const OK = { ok: true } as const;
const NO_STORE = ["Cache-Control", "no-store"] as const;
const ME = { authenticated: true } as const;
const SEE = { permission: "forum.see", resource: "forum" } as const;
const JOIN = { permission: "forum.join", resource: "forum" } as const;
const MODERATE = { permission: "forum.moderate", resource: "forum" } as const;
const START = { permission: "club.forums.start", resource: "club" } as const;
/** What is done by hand: the limits of a day are in FORUM_LIMITS. */
const BY_HAND = { max: 20, timeWindowMs: 60_000 };
const SEARCHES = { max: 60, timeWindowMs: 60_000 };

@Controller()
export class SubjectForumsController {
  private readonly forums: SubjectForumService;
  private readonly moderation: ForumModerationService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(
    forums: SubjectForumService,
    moderation: ForumModerationService,
    people: PeopleService,
    presenter: PersonPresenter,
  ) {
    this.forums = forums;
    this.moderation = moderation;
    this.people = people;
    this.presenter = presenter;
  }

  @Endpoint({
    method: "GET",
    path: "forums",
    summary:
      "Forums on any subject: mine first, then those my clubs are invited to, those for my clubs' activities, and the rest",
    tags: TAGS,
    access: ME,
    request: { query: FindForumsQuerySchema },
    response: ForumListSchema,
    rateLimit: SEARCHES,
  })
  @Header(...NO_STORE)
  find(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: FindForumsQuery,
  ): Promise<ForumList> {
    return this.forums.find(authz.context, query);
  }

  @Endpoint({
    method: "GET",
    path: "forums/:forumId",
    summary:
      "A forum on any subject as I may see it: what it is, who moderates it, and whether I read and write there",
    tags: TAGS,
    access: SEE,
    request: { params: ForumParamsSchema },
    response: SubjectForumSchema,
  })
  @Header(...NO_STORE)
  read(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
  ): Promise<SubjectForum> {
    return this.forums.read(reader(authz), forumId);
  }

  @Endpoint({
    method: "PUT",
    path: "forums/:forumId/membership",
    summary: "Join an open forum or one that my club is invited to, or ask to be let in",
    tags: TAGS,
    access: JOIN,
    request: { params: ForumParamsSchema, body: JoinForumSchema },
    response: ForumJoinedSchema,
    rateLimit: BY_HAND,
  })
  join(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Body() { clubId }: { clubId: string },
  ): Promise<ForumJoined> {
    return this.forums.join(authz.context, forumId, clubId);
  }

  @Endpoint({
    method: "DELETE",
    path: "forums/:forumId/membership",
    summary:
      "Leave the forum, or take my request back; what I have written stays until I delete it",
    tags: TAGS,
    access: SEE,
    request: { params: ForumParamsSchema },
    response: OkSchema,
  })
  async leave(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
  ): Promise<{ ok: true }> {
    await this.forums.leave(authz.context, forumId);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "forums/:forumId/moderators/answer",
    summary: "Say yes or no to moderating the forum; the first yes opens it",
    tags: TAGS,
    access: SEE,
    request: { params: ForumParamsSchema, body: AnswerForumNamingSchema },
    response: OkSchema,
    status: 200,
  })
  async answerQuestion(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Body() { accept }: { accept: boolean },
  ): Promise<{ ok: true }> {
    await this.forums.answerQuestion(authz.context, forumId, accept);
    return OK;
  }

  // --- Starting one, and the invitations to a club ---------------------------------------------

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/forums",
    summary:
      "Start a forum on any subject from the club, and ask somebody there to moderate it with me",
    tags: TAGS,
    access: START,
    request: { params: ClubParamsSchema, body: StartForumSchema },
    response: ForumStartedSchema,
    status: 201,
    rateLimit: BY_HAND,
  })
  start(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("clubId") clubId: string,
    @Body() body: StartForumInput,
  ): Promise<{ id: string }> {
    return this.forums.start(authz.context, clubId, body);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/forum-moderators",
    summary: "Adults in the club, those I see there, who can be asked to moderate a forum",
    tags: TAGS,
    access: START,
    request: { params: ClubParamsSchema, query: ForumModeratorsQuerySchema },
    response: ForumModeratorsToAskSchema,
    rateLimit: SEARCHES,
  })
  @Header(...NO_STORE)
  async moderatorsToAsk(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("clubId") clubId: string,
    @Query() { q }: { q?: string },
  ): Promise<ForumModeratorsToAsk> {
    const ids = await this.forums.moderatorsToAsk(authz.context, clubId, q);
    const rows = await this.people.summaries(tenantContext(authz, clubId), ids);
    return { items: await this.presenter.present(authz, clubId, rows) };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/forum-invitations",
    summary: "Forums that the club is invited to; nobody outside is told who has seen them",
    tags: TAGS,
    access: START,
    request: { params: ClubParamsSchema, query: ForumPageQuerySchema },
    response: ClubForumInvitationPageSchema,
  })
  @Header(...NO_STORE)
  clubInvitations(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("clubId") clubId: string,
    @Query() query: ForumPageQuery,
  ): Promise<ClubForumInvitationPage> {
    return this.forums.clubInvitations(authz.context, clubId, query);
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/forum-invitations/:invitationId/decline",
    summary: "Say no for the club: the same forum does not ask it again",
    tags: TAGS,
    access: START,
    request: { params: ForumInvitationParamsSchema },
    response: OkSchema,
    status: 200,
  })
  async decline(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("clubId") clubId: string,
    @Param("invitationId") invitationId: string,
  ): Promise<{ ok: true }> {
    await this.forums.decline(authz.context, clubId, invitationId);
    return OK;
  }

  // --- Looking after one's own ------------------------------------------------------------------

  @Endpoint({
    method: "PATCH",
    path: "forums/:forumId",
    summary: "Change the name, the description, the activity, the district or the way in",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumParamsSchema, body: ChangeForumSchema },
    response: OkSchema,
  })
  async change(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Body() body: ChangeForumInput,
  ): Promise<{ ok: true }> {
    await this.forums.change(authz.context, forumId, body);
    return OK;
  }

  @Endpoint({
    method: "DELETE",
    path: "forums/:forumId",
    summary: "Delete the forum, while only I have written in it",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumParamsSchema },
    response: OkSchema,
  })
  async remove(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
  ): Promise<{ ok: true }> {
    await this.forums.remove(authz.context, forumId);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "forums/:forumId/close",
    summary: "Close the forum: it can be read, and nobody writes in it",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumParamsSchema },
    response: OkSchema,
    status: 200,
  })
  async close(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
  ): Promise<{ ok: true }> {
    await this.forums.close(authz.context, forumId);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "forums/:forumId/open",
    summary: "Open a forum again that its moderators have closed",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumParamsSchema },
    response: OkSchema,
    status: 200,
  })
  async open(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
  ): Promise<{ ok: true }> {
    await this.forums.open(authz.context, forumId);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "forums/:forumId/moderators",
    summary: "Ask somebody in one of my clubs, or a member, to moderate the forum",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumParamsSchema, body: NameForumModeratorSchema },
    response: OkSchema,
    status: 201,
    rateLimit: BY_HAND,
  })
  async askToModerate(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Body() body: NameForumModeratorInput,
  ): Promise<{ ok: true }> {
    await this.forums.askToModerate(authz.context, forumId, body);
    return OK;
  }

  @Endpoint({
    method: "DELETE",
    path: "forums/:forumId/namings/:namingId",
    summary: "Take back a question to moderate that has no answer",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumNamingParamsSchema },
    response: OkSchema,
  })
  async takeQuestionBack(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Param("namingId") namingId: string,
  ): Promise<{ ok: true }> {
    await this.forums.takeQuestionBack(authz.context, forumId, namingId);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "forums/:forumId/moderators/step-down",
    summary:
      "Stop moderating, and stay a member; without a moderator the forum is closed for new posts",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumParamsSchema },
    response: OkSchema,
    status: 200,
  })
  async stepDown(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
  ): Promise<{ ok: true }> {
    await this.forums.stepDown(authz.context, forumId);
    return OK;
  }

  @Endpoint({
    method: "GET",
    path: "forums/:forumId/moderation",
    summary: "What waits for the moderators, and who is asked to be one",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumParamsSchema },
    response: ForumModerationSchema,
  })
  @Header(...NO_STORE)
  overview(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
  ): Promise<ForumModeration> {
    return this.forums.moderation(authz.context, forumId);
  }

  @Endpoint({
    method: "GET",
    path: "forums/:forumId/members",
    summary: "The members, as a name and a club: for the moderators only",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumParamsSchema, query: ForumPageQuerySchema },
    response: ForumMemberPageSchema,
  })
  @Header(...NO_STORE)
  members(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Query() query: ForumPageQuery,
  ): Promise<ForumMemberPage> {
    return this.forums.members(authz.context, forumId, query);
  }

  @Endpoint({
    method: "POST",
    path: "forums/:forumId/members/:memberId/take-away",
    summary: "Take a member away; they read the reason and may object",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumMemberParamsSchema, body: TakeAwayForumMemberSchema },
    response: OkSchema,
    status: 200,
  })
  async takeAway(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Param("memberId") memberId: string,
    @Body() body: TakeAwayForumMemberInput,
  ): Promise<{ ok: true }> {
    await this.forums.takeAway(authz.context, forumId, memberId, body);
    return OK;
  }

  @Endpoint({
    method: "GET",
    path: "forums/:forumId/requests",
    summary: "Those who have asked to be let in",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumParamsSchema, query: ForumPageQuerySchema },
    response: ForumRequestPageSchema,
  })
  @Header(...NO_STORE)
  requests(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Query() query: ForumPageQuery,
  ): Promise<ForumRequestPage> {
    return this.forums.requests(authz.context, forumId, query);
  }

  @Endpoint({
    method: "POST",
    path: "forums/:forumId/requests/:forumRequestId/answer",
    summary: "Let somebody in, or say no",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumRequestParamsSchema, body: AnswerForumRequestSchema },
    response: OkSchema,
    status: 200,
  })
  async answerRequest(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Param("forumRequestId") requestId: string,
    @Body() { letIn }: { letIn: boolean },
  ): Promise<{ ok: true }> {
    await this.forums.answerRequest(authz.context, forumId, requestId, letIn);
    return OK;
  }

  @Endpoint({
    method: "GET",
    path: "forums/:forumId/invitations",
    summary: "The clubs that the forum has invited",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumParamsSchema, query: ForumPageQuerySchema },
    response: ForumInvitedClubPageSchema,
  })
  @Header(...NO_STORE)
  invitedClubs(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Query() query: ForumPageQuery,
  ): Promise<ForumInvitedClubPage> {
    return this.forums.invitedClubs(authz.context, forumId, query);
  }

  @Endpoint({
    method: "GET",
    path: "forums/:forumId/clubs",
    summary: "Clubs to invite, by a part of their name",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumParamsSchema, query: ForumNameQuerySchema },
    response: ForumClubsToInviteSchema,
    rateLimit: SEARCHES,
  })
  @Header(...NO_STORE)
  clubsToInvite(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Query() { q }: { q: string },
  ): Promise<ForumClubsToInvite> {
    return this.forums.clubsToInvite(authz.context, forumId, q);
  }

  @Endpoint({
    method: "POST",
    path: "forums/:forumId/invitations",
    summary: "Invite a club: those there who can start forums see it, and join for themselves",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumParamsSchema, body: InviteClubToForumSchema },
    response: OkSchema,
    status: 201,
    rateLimit: BY_HAND,
  })
  async invite(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Body() { clubId }: { clubId: string },
  ): Promise<{ ok: true }> {
    await this.forums.invite(authz.context, forumId, clubId);
    return OK;
  }

  // --- Its reports and decisions, as in the forum about the service ----------------------------------

  @Endpoint({
    method: "GET",
    path: "forums/:forumId/reports",
    summary: "Reported posts that wait in the forum, a child at risk first; never who reported",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumParamsSchema, query: OpsForumReportsQuerySchema },
    response: OpsForumReportPageSchema,
  })
  @Header(...NO_STORE)
  reports(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: OpsForumReportsQuery,
  ): Promise<OpsForumReportPage> {
    return this.moderation.reports(aboutForum(authz), query);
  }

  @Endpoint({
    method: "POST",
    path: "forums/:forumId/reports/:reportId/close",
    summary: "The post stays: every report of it is closed",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumOwnReportParamsSchema },
    response: OkSchema,
    status: 200,
  })
  async closeReport(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("reportId") reportId: string,
  ): Promise<{ ok: true }> {
    await this.moderation.closeReport(aboutForum(authz), reportId);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "forums/:forumId/posts/:postId/hide",
    summary: "Hide a post at once; its author reads the reason and may object",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumOwnPostParamsSchema, body: HideForumPostSchema },
    response: OkSchema,
    status: 200,
  })
  async hide(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("postId") postId: string,
    @Body() body: HideForumPostInput,
  ): Promise<{ ok: true }> {
    await this.moderation.hidePost(aboutForum(authz), postId, body);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "forums/:forumId/posts/:postId/show",
    summary: "Show a hidden post again",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumOwnPostParamsSchema },
    response: OkSchema,
    status: 200,
  })
  async show(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("postId") postId: string,
  ): Promise<{ ok: true }> {
    await this.moderation.showPost(aboutForum(authz), postId);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "forums/:forumId/posts/:postId/shut-out",
    summary:
      "The author of the post no longer writes in this forum, for some days or until further notice",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumOwnPostParamsSchema, body: ShutOutOfForumSchema },
    response: OkSchema,
    status: 200,
  })
  async shutOut(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("postId") postId: string,
    @Body() body: ShutOutOfForumInput,
  ): Promise<{ ok: true }> {
    await this.moderation.shutOut(aboutForum(authz), postId, body);
    return OK;
  }

  @Endpoint({
    method: "GET",
    path: "forums/:forumId/decisions",
    summary: "What has been decided in the forum, or the objections that wait",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumParamsSchema, query: OpsForumDecisionsQuerySchema },
    response: OpsForumDecisionPageSchema,
  })
  @Header(...NO_STORE)
  decisions(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: OpsForumDecisionsQuery,
  ): Promise<OpsForumDecisionPage> {
    return this.moderation.decisions(aboutForum(authz), query);
  }

  @Endpoint({
    method: "POST",
    path: "forums/:forumId/decisions/:decisionId/answer",
    summary: "Answer an objection to somebody else's decision",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumOwnDecisionParamsSchema, body: AnswerForumObjectionSchema },
    response: OkSchema,
    status: 200,
  })
  async answerObjection(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("decisionId") decisionId: string,
    @Body() body: AnswerForumObjectionInput,
  ): Promise<{ ok: true }> {
    await this.moderation.answerObjection(aboutForum(authz), decisionId, body);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "forums/:forumId/decisions/:decisionId/end",
    summary: "Let somebody write again, or ask again to be let in",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumOwnDecisionParamsSchema },
    response: OkSchema,
    status: 200,
  })
  async endDecision(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("decisionId") decisionId: string,
  ): Promise<{ ok: true }> {
    await this.moderation.letIn(aboutForum(authz), decisionId);
    return OK;
  }
}
