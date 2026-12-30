// SPDX-License-Identifier: AGPL-3.0-only
// The forum in the operator console (P3.42 part B): operators with `forum`,
// always with a second factor. Nobody is shown who reported or who voted.

import {
  type AnswerForumObjectionInput,
  AnswerForumObjectionSchema,
  ClubParamsSchema,
  ForumDecisionParamsSchema,
  ForumPostParamsSchema,
  type ForumPostsQuery,
  ForumPostsQuerySchema,
  ForumReportParamsSchema,
  ForumThreadParamsSchema,
  type ForumWritten,
  ForumWrittenSchema,
  type HideForumPostInput,
  HideForumPostSchema,
  LookAtForumAnswerSchema,
  OkSchema,
  type OpsForum,
  type OpsForumAnswerPage,
  OpsForumAnswerPageSchema,
  type OpsForumClubChange,
  OpsForumClubChangeSchema,
  OpsForumClubQuerySchema,
  type OpsForumClubs,
  OpsForumClubsSchema,
  type OpsForumDecisionPage,
  OpsForumDecisionPageSchema,
  type OpsForumDecisionsQuery,
  OpsForumDecisionsQuerySchema,
  type OpsForumReportPage,
  OpsForumReportPageSchema,
  type OpsForumReportsQuery,
  OpsForumReportsQuerySchema,
  OpsForumSchema,
  type OpsForumUpdate,
  OpsForumUpdateSchema,
  type PictureUploadStarted,
  PictureUploadStartedSchema,
  type ShutOutOfForumInput,
  ShutOutOfForumSchema,
  type StartForumPictureInput,
  StartForumPictureSchema,
  type UpdateForumPostInput,
  UpdateForumPostSchema,
  type WriteForumNewsInput,
  WriteForumNewsSchema,
} from "@laganda/shared";
import { Body, Controller, Header, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  operatorActor,
  type RequestAuthorization,
} from "../authorization/index.ts";
import { ForumService } from "./forum.service.ts";
import { ForumModerationService } from "./forum-moderation.service.ts";

const TAGS = ["ops"];
const OK = { ok: true } as const;
const NO_STORE = ["Cache-Control", "no-store"] as const;
const READ = { permission: "ops.forum.read", resource: "platform" } as const;
const MANAGE = { permission: "ops.forum.manage", resource: "platform" } as const;

@Controller()
export class OpsForumController {
  private readonly moderation: ForumModerationService;
  private readonly forum: ForumService;

  constructor(moderation: ForumModerationService, forum: ForumService) {
    this.moderation = moderation;
    this.forum = forum;
  }

  @Endpoint({
    method: "GET",
    path: "ops/forum",
    summary: "Whom the forum is open for, how many moderate it and what waits",
    tags: TAGS,
    access: READ,
    response: OpsForumSchema,
  })
  @Header(...NO_STORE)
  overview(@CurrentAuthorization() authz: RequestAuthorization): Promise<OpsForum> {
    return this.moderation.overview(operatorActor(authz.context));
  }

  @Endpoint({
    method: "PATCH",
    path: "ops/forum",
    summary: "Open the forum for nobody, the chosen clubs or, when at least two moderate, everyone",
    tags: TAGS,
    access: MANAGE,
    request: { body: OpsForumUpdateSchema },
    response: OkSchema,
  })
  async update(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: OpsForumUpdate,
  ): Promise<{ ok: true }> {
    await this.moderation.update(operatorActor(authz.context), body);
    return OK;
  }

  @Endpoint({
    method: "GET",
    path: "ops/forum/clubs",
    summary: "Clubs by a part of their name, to choose those that try the forum",
    tags: TAGS,
    access: MANAGE,
    request: { query: OpsForumClubQuerySchema },
    response: OpsForumClubsSchema,
  })
  @Header(...NO_STORE)
  clubs(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() { q }: { q: string },
  ): Promise<OpsForumClubs> {
    return this.moderation.findClubs(operatorActor(authz.context), q);
  }

  @Endpoint({
    method: "PUT",
    path: "ops/forum/clubs/:clubId",
    summary: "Whether the club tries the forum; its managers read the explanation",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema, body: OpsForumClubChangeSchema },
    response: OkSchema,
    clubAccess: "exempt",
  })
  async changeClub(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("clubId") clubId: string,
    @Body() body: OpsForumClubChange,
  ): Promise<{ ok: true }> {
    await this.moderation.changeClub({ ...operatorActor(authz.context), clubId }, body);
    return OK;
  }

  // --- Reports and decisions -----------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "ops/forum/reports",
    summary: "Reported posts that wait, a child at risk first; never who reported",
    tags: TAGS,
    access: READ,
    request: { query: OpsForumReportsQuerySchema },
    response: OpsForumReportPageSchema,
  })
  @Header(...NO_STORE)
  reports(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: OpsForumReportsQuery,
  ): Promise<OpsForumReportPage> {
    return this.moderation.reports(operatorActor(authz.context), query);
  }

  @Endpoint({
    method: "POST",
    path: "ops/forum/reports/:reportId/close",
    summary: "The post stays: every report of it is closed",
    tags: TAGS,
    access: MANAGE,
    request: { params: ForumReportParamsSchema },
    response: OkSchema,
    status: 200,
  })
  async closeReport(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("reportId") reportId: string,
  ): Promise<{ ok: true }> {
    await this.moderation.closeReport(operatorActor(authz.context), reportId);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "ops/forum/posts/:postId/hide",
    summary: "Hide a post at once; its author reads the reason and may object",
    tags: TAGS,
    access: MANAGE,
    request: { params: ForumPostParamsSchema, body: HideForumPostSchema },
    response: OkSchema,
    status: 200,
  })
  async hide(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("postId") postId: string,
    @Body() body: HideForumPostInput,
  ): Promise<{ ok: true }> {
    await this.moderation.hidePost(operatorActor(authz.context), postId, body);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "ops/forum/posts/:postId/show",
    summary: "Show a hidden post again",
    tags: TAGS,
    access: MANAGE,
    request: { params: ForumPostParamsSchema },
    response: OkSchema,
    status: 200,
  })
  async show(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("postId") postId: string,
  ): Promise<{ ok: true }> {
    await this.moderation.showPost(operatorActor(authz.context), postId);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "ops/forum/posts/:postId/shut-out",
    summary: "The author of the post no longer writes or votes, for a time or until further notice",
    tags: TAGS,
    access: MANAGE,
    request: { params: ForumPostParamsSchema, body: ShutOutOfForumSchema },
    response: OkSchema,
    status: 201,
  })
  async shutOut(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("postId") postId: string,
    @Body() body: ShutOutOfForumInput,
  ): Promise<{ ok: true }> {
    await this.moderation.shutOut(operatorActor(authz.context), postId, body);
    return OK;
  }

  @Endpoint({
    method: "GET",
    path: "ops/forum/decisions",
    summary: "Hidden posts and those shut out, the newest first; or the objections that wait",
    tags: TAGS,
    access: READ,
    request: { query: OpsForumDecisionsQuerySchema },
    response: OpsForumDecisionPageSchema,
  })
  @Header(...NO_STORE)
  decisions(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: OpsForumDecisionsQuery,
  ): Promise<OpsForumDecisionPage> {
    return this.moderation.decisions(operatorActor(authz.context), query);
  }

  @Endpoint({
    method: "POST",
    path: "ops/forum/decisions/:decisionId/answer",
    summary: "Answer an objection: somebody else than the one who decided",
    tags: TAGS,
    access: MANAGE,
    request: { params: ForumDecisionParamsSchema, body: AnswerForumObjectionSchema },
    response: OkSchema,
    status: 200,
  })
  async answer(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("decisionId") decisionId: string,
    @Body() body: AnswerForumObjectionInput,
  ): Promise<{ ok: true }> {
    await this.moderation.answerObjection(operatorActor(authz.context), decisionId, body);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "ops/forum/decisions/:decisionId/end",
    summary: "Let somebody write again before their time is over",
    tags: TAGS,
    access: MANAGE,
    request: { params: ForumDecisionParamsSchema },
    response: OkSchema,
    status: 200,
  })
  async letIn(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("decisionId") decisionId: string,
  ): Promise<{ ok: true }> {
    await this.moderation.letIn(operatorActor(authz.context), decisionId);
    return OK;
  }

  // --- The answers that helped, and news ----------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "ops/forum/answers",
    summary: "Marked answers that nobody has looked through for a year, the oldest first",
    tags: TAGS,
    access: READ,
    request: { query: ForumPostsQuerySchema },
    response: OpsForumAnswerPageSchema,
  })
  @Header(...NO_STORE)
  answers(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: ForumPostsQuery,
  ): Promise<OpsForumAnswerPage> {
    return this.moderation.answers(operatorActor(authz.context), query);
  }

  @Endpoint({
    method: "POST",
    path: "ops/forum/answers/:threadId",
    summary: "The answer is still right, or no longer: then its mark goes",
    tags: TAGS,
    access: MANAGE,
    request: { params: ForumThreadParamsSchema, body: LookAtForumAnswerSchema },
    response: OkSchema,
    status: 200,
  })
  async lookedAt(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("threadId") threadId: string,
    @Body() { outcome }: { outcome: "right" | "outdated" },
  ): Promise<{ ok: true }> {
    await this.moderation.lookedAt(operatorActor(authz.context), threadId, outcome);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "ops/forum/posts",
    summary: "Write news, or answer in a thread, as whoever runs the service",
    tags: TAGS,
    access: MANAGE,
    request: { body: WriteForumNewsSchema },
    response: ForumWrittenSchema,
    status: 201,
  })
  write(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: WriteForumNewsInput,
  ): Promise<ForumWritten> {
    return this.moderation.write(operatorActor(authz.context), body);
  }

  @Endpoint({
    method: "PATCH",
    path: "ops/forum/posts/:postId",
    summary: "Change news or an answer from whoever runs the service",
    tags: TAGS,
    access: MANAGE,
    request: { params: ForumPostParamsSchema, body: UpdateForumPostSchema },
    response: OkSchema,
  })
  async change(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("postId") postId: string,
    @Body() body: UpdateForumPostInput,
  ): Promise<{ ok: true }> {
    await this.forum.updatePost(operatorActor(authz.context), postId, body, { official: true });
    return OK;
  }

  @Endpoint({
    method: "DELETE",
    path: "ops/forum/posts/:postId",
    summary: "Delete news or an answer from whoever runs the service",
    tags: TAGS,
    access: MANAGE,
    request: { params: ForumPostParamsSchema },
    response: OkSchema,
  })
  async remove(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("postId") postId: string,
  ): Promise<{ ok: true }> {
    await this.forum.deletePost(operatorActor(authz.context), postId, { official: true });
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "ops/forum/pictures",
    summary: "Start uploading a picture for news",
    tags: TAGS,
    access: MANAGE,
    request: { body: StartForumPictureSchema },
    response: PictureUploadStartedSchema,
    status: 201,
  })
  startPicture(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: StartForumPictureInput,
  ): Promise<PictureUploadStarted> {
    return this.moderation.startPicture(operatorActor(authz.context), body);
  }
}
