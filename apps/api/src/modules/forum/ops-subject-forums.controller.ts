// SPDX-License-Identifier: AGPL-3.0-only
// Forums on other subjects in the operator console (P3.42 part C1): whether
// there are any, closing one, and finding somebody for one that nobody
// moderates. What is reported comes with the rest (ops-forum.controller.ts).

import {
  type ForumMemberPage,
  ForumMemberPageSchema,
  type ForumPageQuery,
  ForumPageQuerySchema,
  ForumParamsSchema,
  OkSchema,
  OpsCloseForumSchema,
  OpsForumSubjectsChangeSchema,
  OpsNameForumModeratorSchema,
  type OpsSubjectForumPage,
  OpsSubjectForumPageSchema,
  type OpsSubjectForumsQuery,
  OpsSubjectForumsQuerySchema,
} from "@laganda/shared";
import { Body, Controller, Header, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  operatorActor,
  type RequestAuthorization,
} from "../authorization/index.ts";
import { SubjectForumService } from "./forum-subjects.service.ts";

const TAGS = ["ops"];
const OK = { ok: true } as const;
const NO_STORE = ["Cache-Control", "no-store"] as const;
const READ = { permission: "ops.forum.read", resource: "platform" } as const;
const MANAGE = { permission: "ops.forum.manage", resource: "platform" } as const;

@Controller()
export class OpsSubjectForumsController {
  private readonly forums: SubjectForumService;

  constructor(forums: SubjectForumService) {
    this.forums = forums;
  }

  @Endpoint({
    method: "PUT",
    path: "ops/forum/subjects",
    summary:
      "Whether there are forums on other subjects, for those the forum is open to; nothing is deleted",
    tags: TAGS,
    access: MANAGE,
    request: { body: OpsForumSubjectsChangeSchema },
    response: OkSchema,
  })
  async change(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() { on, reason }: { on: boolean; reason: string },
  ): Promise<{ ok: true }> {
    await this.forums.setSubjects(operatorActor(authz.context), on, reason);
    return OK;
  }

  @Endpoint({
    method: "GET",
    path: "ops/forum/subjects",
    summary:
      "Forums on other subjects, the newest first, or those without a moderator; not what is written in them",
    tags: TAGS,
    access: READ,
    request: { query: OpsSubjectForumsQuerySchema },
    response: OpsSubjectForumPageSchema,
  })
  @Header(...NO_STORE)
  list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: OpsSubjectForumsQuery,
  ): Promise<OpsSubjectForumPage> {
    return this.forums.all(operatorActor(authz.context), query);
  }

  @Endpoint({
    method: "POST",
    path: "ops/forum/subjects/:forumId/close",
    summary: "Close a forum; its moderators read the reason, and cannot open it again",
    tags: TAGS,
    access: MANAGE,
    request: { params: ForumParamsSchema, body: OpsCloseForumSchema },
    response: OkSchema,
    status: 200,
  })
  async close(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Body() { reason }: { reason: string },
  ): Promise<{ ok: true }> {
    await this.forums.closeAsOperator(operatorActor(authz.context), forumId, reason);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "ops/forum/subjects/:forumId/open",
    summary: "Open a forum again that an operator has closed",
    tags: TAGS,
    access: MANAGE,
    request: { params: ForumParamsSchema },
    response: OkSchema,
    status: 200,
  })
  async open(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
  ): Promise<{ ok: true }> {
    await this.forums.openAsOperator(operatorActor(authz.context), forumId);
    return OK;
  }

  @Endpoint({
    method: "GET",
    path: "ops/forum/subjects/:forumId/members",
    summary: "The members of a forum that nobody moderates, to ask one of them",
    tags: TAGS,
    access: MANAGE,
    request: { params: ForumParamsSchema, query: ForumPageQuerySchema },
    response: ForumMemberPageSchema,
  })
  @Header(...NO_STORE)
  members(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Query() query: ForumPageQuery,
  ): Promise<ForumMemberPage> {
    return this.forums.members(operatorActor(authz.context), forumId, query);
  }

  @Endpoint({
    method: "POST",
    path: "ops/forum/subjects/:forumId/moderators",
    summary: "Ask a member to moderate a forum that nobody moderates",
    tags: TAGS,
    access: MANAGE,
    request: { params: ForumParamsSchema, body: OpsNameForumModeratorSchema },
    response: OkSchema,
    status: 201,
  })
  async ask(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Body() body: { memberId: string },
  ): Promise<{ ok: true }> {
    await this.forums.askToModerate(operatorActor(authz.context), forumId, body);
    return OK;
  }
}
