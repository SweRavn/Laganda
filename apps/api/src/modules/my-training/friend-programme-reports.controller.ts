// SPDX-License-Identifier: AGPL-3.0-only
// Reported programmes between friends (P3.38 part C, K6): the same road and the
// same judges as a friend's comment. Between two under 18 to the safeguarding
// officers of the club whose team they have in common, between adults to the
// operators who moderate. Nobody is shown one about themselves.
import {
  type CloseFriendProgrammeReportInput,
  CloseFriendProgrammeReportSchema,
  ClubFriendCommentReportParamsSchema,
  ClubParamsSchema,
  type FriendCommentReportsQuery,
  FriendCommentReportsQuerySchema,
  type FriendProgrammeReport,
  type FriendProgrammeReportDetail,
  FriendProgrammeReportDetailSchema,
  type FriendProgrammeReportPage,
  FriendProgrammeReportPageSchema,
  OpsFriendCommentReportParamsSchema,
  type OpsFriendProgrammeReport,
  type OpsFriendProgrammeReportDetail,
  OpsFriendProgrammeReportDetailSchema,
  type OpsFriendProgrammeReportPage,
  OpsFriendProgrammeReportPageSchema,
  type PersonSummary,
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
import type { ReportRow } from "./friend-programmes.repository.ts";
import { FriendProgrammesService } from "./friend-programmes.service.ts";
import { TrainingNames } from "./training-names.ts";

const SAFEGUARDING = { permission: "club.safeguarding.handle", resource: "club" } as const;
const NO_STORE = ["Cache-Control", "no-store"] as const;
type ClubReportParams = z.infer<typeof ClubFriendCommentReportParamsSchema>;
type OpsReportParams = z.infer<typeof OpsFriendCommentReportParamsSchema>;

const fields = (r: ReportRow) => ({
  id: r.id,
  reason: r.reason,
  note: r.note,
  writtenAt: r.writtenAt.toISOString(),
  status: r.status,
  outcome: r.outcome,
  outcomeNote: r.outcomeNote,
  createdAt: r.createdAt.toISOString(),
  closedAt: r.closedAt?.toISOString() ?? null,
});
const forClub = (
  r: ReportRow,
  people: ReadonlyMap<string, PersonSummary>,
): FriendProgrammeReport => ({
  ...fields(r),
  reporter: people.get(r.reporterId) ?? null,
  reported: people.get(r.reportedId) ?? null,
});
/** Never who reported. */
const forOperators = (r: ReportRow): OpsFriendProgrammeReport => ({
  ...fields(r),
  giver: r.giver && PersonPresenter.trainingFriend(r.giver),
});

@Controller()
export class FriendProgrammeReportsController {
  private readonly service: FriendProgrammesService;
  private readonly names: TrainingNames;

  constructor(friends: FriendProgrammesService, people: PeopleService, presenter: PersonPresenter) {
    this.service = friends;
    this.names = new TrainingNames(people, presenter);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/safeguarding/friend-programmes",
    summary:
      "Reported programmes between friends under 18, newest first; never those about oneself",
    tags: ["safeguarding"],
    access: SAFEGUARDING,
    request: { params: ClubParamsSchema, query: FriendCommentReportsQuerySchema },
    response: FriendProgrammeReportPageSchema,
  })
  async clubReports(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: FriendCommentReportsQuery,
  ): Promise<FriendProgrammeReportPage> {
    const { clubId } = resourceOf(authz, "club");
    const page = await this.friends.clubReports(tenantContext(authz, clubId), query);
    const people = await this.peopleIn(authz, clubId, page.items);
    return { items: page.items.map((r) => forClub(r, people)), nextCursor: page.nextCursor };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/safeguarding/friend-programmes/:reportId",
    summary: "One of them, with the programme as it was reported",
    tags: ["safeguarding"],
    access: SAFEGUARDING,
    request: { params: ClubFriendCommentReportParamsSchema },
    response: FriendProgrammeReportDetailSchema,
  })
  @Header(...NO_STORE)
  async clubReport(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ClubReportParams,
  ): Promise<FriendProgrammeReportDetail> {
    const { clubId } = resourceOf(authz, "club");
    const { report, ...whole } = await this.friends.clubReport(
      tenantContext(authz, clubId),
      params.reportId,
    );
    return { ...forClub(report, await this.peopleIn(authz, clubId, [report])), ...whole };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/safeguarding/friend-programmes/:reportId/close",
    summary: "Close a report: the programme is shown again, removed, or stays hidden",
    tags: ["safeguarding"],
    access: SAFEGUARDING,
    request: {
      params: ClubFriendCommentReportParamsSchema,
      body: CloseFriendProgrammeReportSchema,
    },
    response: z.null(),
    status: 204,
  })
  async closeClubReport(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ClubReportParams,
    @Body() body: CloseFriendProgrammeReportInput,
  ): Promise<null> {
    const context = tenantContext(authz, resourceOf(authz, "club").clubId);
    await this.friends.closeClubReport(context, params.reportId, body);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "ops/training-friends/programme-reports",
    summary: "Reported programmes between adult friends, and who gave them; never who reported",
    tags: ["ops"],
    access: { permission: "ops.forum.read", resource: "platform" },
    request: { query: FriendCommentReportsQuerySchema },
    response: OpsFriendProgrammeReportPageSchema,
  })
  @Header(...NO_STORE)
  async opsReports(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: FriendCommentReportsQuery,
  ): Promise<OpsFriendProgrammeReportPage> {
    const page = await this.friends.opsReports(operatorActor(authz.context), query);
    return { items: page.items.map(forOperators), nextCursor: page.nextCursor };
  }

  @Endpoint({
    method: "GET",
    path: "ops/training-friends/programme-reports/:reportId",
    summary: "One of them, with the programme as it was reported",
    tags: ["ops"],
    access: { permission: "ops.forum.read", resource: "platform" },
    request: { params: OpsFriendCommentReportParamsSchema },
    response: OpsFriendProgrammeReportDetailSchema,
  })
  @Header(...NO_STORE)
  async opsReport(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: OpsReportParams,
  ): Promise<OpsFriendProgrammeReportDetail> {
    const { report, ...whole } = await this.friends.opsReport(
      operatorActor(authz.context),
      params.reportId,
    );
    return { ...forOperators(report), ...whole };
  }

  @Endpoint({
    method: "POST",
    path: "ops/training-friends/programme-reports/:reportId/close",
    summary: "Close one of them: the programme is shown again, removed, or stays hidden",
    tags: ["ops"],
    access: { permission: "ops.forum.manage", resource: "platform" },
    request: {
      params: OpsFriendCommentReportParamsSchema,
      body: CloseFriendProgrammeReportSchema,
    },
    response: z.null(),
    status: 204,
  })
  async closeOpsReport(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: OpsReportParams,
    @Body() body: CloseFriendProgrammeReportInput,
  ): Promise<null> {
    await this.friends.closeOpsReport(operatorActor(authz.context), params.reportId, body);
    return null;
  }

  private peopleIn(authz: RequestAuthorization, clubId: string, rows: readonly ReportRow[]) {
    return this.names.inClub(
      authz,
      clubId,
      rows.flatMap((r) => [r.reporterId, r.reportedId]),
    );
  }

  private get friends(): FriendProgrammesService {
    if (!this.service.switchedOn) throw new DomainError("not_found");
    return this.service;
  }
}
