// SPDX-License-Identifier: AGPL-3.0-only
// Reported comments between friends (P3.25 part E). One that somebody under 18
// wrote goes to the safeguarding officers of the club whose team the two have
// in common; one between adults to the operators who moderate the forum too.
// Nobody is shown one about themselves.
import {
  type CloseFriendCommentReportInput,
  CloseFriendCommentReportSchema,
  ClubFriendCommentReportParamsSchema,
  ClubParamsSchema,
  type FriendCommentReportPage,
  FriendCommentReportPageSchema,
  type FriendCommentReportsQuery,
  FriendCommentReportsQuerySchema,
  type OpsFriendCommentReportPage,
  OpsFriendCommentReportPageSchema,
  OpsFriendCommentReportParamsSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Header, Param, Query } from "@nestjs/common";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  operatorActor,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { PeopleService } from "../people/index.ts";
import { type FriendReportView, TrainingFriendsService } from "./training-friends.service.ts";
import { TrainingNames } from "./training-names.ts";

const SAFEGUARDING = { permission: "club.safeguarding.handle", resource: "club" } as const;
const NO_STORE = ["Cache-Control", "no-store"] as const;

const shown = (r: FriendReportView) => ({
  id: r.id,
  reason: r.reason,
  note: r.note,
  text: r.text,
  writtenAt: r.writtenAt.toISOString(),
  commentRemains: r.commentRemains,
  status: r.status,
  outcome: r.outcome,
  outcomeNote: r.outcomeNote,
  createdAt: r.createdAt.toISOString(),
  closedAt: r.closedAt?.toISOString() ?? null,
});

@Controller()
export class FriendCommentReportsController {
  private readonly service: TrainingFriendsService;
  private readonly names: TrainingNames;

  constructor(friends: TrainingFriendsService, people: PeopleService, presenter: PersonPresenter) {
    this.service = friends;
    this.names = new TrainingNames(people, presenter);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/safeguarding/friend-comments",
    summary: "Reported comments between friends under 18, newest first; never those about oneself",
    tags: ["safeguarding"],
    access: SAFEGUARDING,
    request: { params: ClubParamsSchema, query: FriendCommentReportsQuerySchema },
    response: FriendCommentReportPageSchema,
  })
  async clubReports(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: FriendCommentReportsQuery,
  ): Promise<FriendCommentReportPage> {
    const { clubId } = resourceOf(authz, "club");
    const page = await this.friends.clubReports(tenantContext(authz, clubId), query);
    const people = await this.names.inClub(
      authz,
      clubId,
      page.items.flatMap((r) => [r.reporterId, r.reportedId]),
    );
    return {
      items: page.items.map((r) => ({
        ...shown(r),
        reporter: people.get(r.reporterId) ?? null,
        reported: people.get(r.reportedId) ?? null,
      })),
      nextCursor: page.nextCursor,
    };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/safeguarding/friend-comments/:reportId/close",
    summary: "Close a report: the comment is shown again, removed, or stays hidden",
    tags: ["safeguarding"],
    access: SAFEGUARDING,
    request: {
      params: ClubFriendCommentReportParamsSchema,
      body: CloseFriendCommentReportSchema,
    },
    response: z.null(),
    status: 204,
  })
  async closeClubReport(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubFriendCommentReportParamsSchema>,
    @Body() body: CloseFriendCommentReportInput,
  ): Promise<null> {
    const context = tenantContext(authz, resourceOf(authz, "club").clubId);
    await this.friends.closeClubReport(context, params.reportId, body);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "ops/training-friends/reports",
    summary: "Reported comments between adult friends: the text and its author, never the workout",
    tags: ["ops"],
    access: { permission: "ops.forum.read", resource: "platform" },
    request: { query: FriendCommentReportsQuerySchema },
    response: OpsFriendCommentReportPageSchema,
  })
  @Header(...NO_STORE)
  async opsReports(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: FriendCommentReportsQuery,
  ): Promise<OpsFriendCommentReportPage> {
    const page = await this.friends.opsReports(operatorActor(authz.context), query);
    return {
      items: page.items.map((r) => ({ ...shown(r), author: r.author })),
      nextCursor: page.nextCursor,
    };
  }

  @Endpoint({
    method: "POST",
    path: "ops/training-friends/reports/:reportId/close",
    summary: "Close one of them: the comment is shown again, removed, or stays hidden",
    tags: ["ops"],
    access: { permission: "ops.forum.manage", resource: "platform" },
    request: {
      params: OpsFriendCommentReportParamsSchema,
      body: CloseFriendCommentReportSchema,
    },
    response: z.null(),
    status: 204,
  })
  async closeOpsReport(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof OpsFriendCommentReportParamsSchema>,
    @Body() body: CloseFriendCommentReportInput,
  ): Promise<null> {
    await this.friends.closeOpsReport(operatorActor(authz.context), params.reportId, body);
    return null;
  }

  private get friends(): TrainingFriendsService {
    if (!this.service.switchedOn) throw new DomainError("not_found");
    return this.service;
  }
}
