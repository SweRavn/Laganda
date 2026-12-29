// SPDX-License-Identifier: AGPL-3.0-only
// "Anmäl" on programmes that leaders give, and the club's safeguarding
// officers' page for them (P3.38 part B). 404 while FEATURE_MY_TRAINING is off.
import {
  type CloseGivenProgrammeReportInput,
  CloseGivenProgrammeReportSchema,
  ClubParamsSchema,
  GivenProgrammeParamsSchema,
  type GivenProgrammeReport,
  type GivenProgrammeReportDetail,
  GivenProgrammeReportDetailSchema,
  type GivenProgrammeReportPage,
  GivenProgrammeReportPageSchema,
  GivenProgrammeReportParamsSchema,
  type GivenProgrammeReportsQuery,
  GivenProgrammeReportsQuerySchema,
  type PersonSummary,
  type ReportGivenProgrammeInput,
  ReportGivenProgrammeSchema,
  TrainingProgrammeParamsSchema,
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
} from "../authorization/index.ts";
import { PeopleService } from "../people/index.ts";
import type { ReportRow } from "./given-programme-reports.repository.ts";
import { GivenProgrammeReportsService } from "./given-programme-reports.service.ts";
import { TrainingNames } from "./training-names.ts";

type ReportParams = z.infer<typeof GivenProgrammeReportParamsSchema>;

const toReport = (
  r: ReportRow,
  people: ReadonlyMap<string, PersonSummary>,
): GivenProgrammeReport => ({
  id: r.id,
  groupId: r.groupId,
  toOne: r.toOne,
  reporter: people.get(r.reporterId) ?? null,
  reported: people.get(r.reportedId) ?? null,
  reason: r.reason,
  note: r.note,
  writtenAt: r.writtenAt.toISOString(),
  status: r.status,
  outcome: r.outcome,
  outcomeNote: r.outcomeNote,
  createdAt: r.createdAt.toISOString(),
  closedAt: r.closedAt?.toISOString() ?? null,
});

@Controller()
export class GivenProgrammeReportsController {
  private readonly service: GivenProgrammeReportsService;
  private readonly names: TrainingNames;

  constructor(
    reports: GivenProgrammeReportsService,
    people: PeopleService,
    presenter: PersonPresenter,
  ) {
    this.service = reports;
    this.names = new TrainingNames(people, presenter);
  }

  @Endpoint({
    method: "POST",
    path: "given-programmes/:givenProgrammeId/report",
    summary: "Report a programme that a leader gave: hidden at once, judged by others than them",
    tags: ["my-training"],
    access: { permission: "given_programme.read", resource: "given_programme" },
    request: { params: GivenProgrammeParamsSchema, body: ReportGivenProgrammeSchema },
    response: z.null(),
    status: 204,
  })
  async report(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: ReportGivenProgrammeInput,
  ): Promise<null> {
    await this.reports.report(authz.context, resourceOf(authz, "given_programme").id, body);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "me/training-programmes/:trainingProgrammeId/report",
    summary: "Report the programme that this copy was made of, also when the leader's is gone",
    tags: ["my-training"],
    access: { permission: "training_programme.read", resource: "training_programme" },
    request: { params: TrainingProgrammeParamsSchema, body: ReportGivenProgrammeSchema },
    response: z.null(),
    status: 204,
  })
  async reportCopy(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: ReportGivenProgrammeInput,
  ): Promise<null> {
    await this.reports.reportCopy(authz.context, resourceOf(authz, "training_programme").id, body);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/safeguarding/given-programmes",
    summary: "Reported programmes from leaders, newest first; never those about oneself",
    tags: ["safeguarding"],
    access: { permission: "club.safeguarding.handle", resource: "club" },
    request: { params: ClubParamsSchema, query: GivenProgrammeReportsQuerySchema },
    response: GivenProgrammeReportPageSchema,
  })
  async list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: GivenProgrammeReportsQuery,
  ): Promise<GivenProgrammeReportPage> {
    const { clubId } = resourceOf(authz, "club");
    const page = await this.reports.list(tenantContext(authz, clubId), query);
    const people = await this.peopleIn(authz, clubId, page.items);
    return { items: page.items.map((r) => toReport(r, people)), nextCursor: page.nextCursor };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/safeguarding/given-programmes/:reportId",
    summary: "One of them, with what was reported",
    tags: ["safeguarding"],
    access: { permission: "club.safeguarding.handle", resource: "club" },
    request: { params: GivenProgrammeReportParamsSchema },
    response: GivenProgrammeReportDetailSchema,
  })
  async one(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ReportParams,
  ): Promise<GivenProgrammeReportDetail> {
    const { clubId } = resourceOf(authz, "club");
    const found = await this.reports.one(tenantContext(authz, clubId), params.reportId);
    const people = await this.peopleIn(authz, clubId, [found.report]);
    return {
      ...toReport(found.report, people),
      content: found.content,
      media: found.media,
    };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/safeguarding/given-programmes/:reportId/close",
    summary: "Close a report: shown again, or gone for everybody, copies too",
    tags: ["safeguarding"],
    access: { permission: "club.safeguarding.handle", resource: "club" },
    request: { params: GivenProgrammeReportParamsSchema, body: CloseGivenProgrammeReportSchema },
    response: z.null(),
    status: 204,
  })
  async close(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ReportParams,
    @Body() body: CloseGivenProgrammeReportInput,
  ): Promise<null> {
    const context = tenantContext(authz, resourceOf(authz, "club").clubId);
    await this.reports.close(context, params.reportId, body);
    return null;
  }

  private peopleIn(authz: RequestAuthorization, clubId: string, rows: readonly ReportRow[]) {
    return this.names.inClub(
      authz,
      clubId,
      rows.flatMap((r) => [r.reporterId, r.reportedId]),
    );
  }

  /** The service while the tool is on; else its addresses do not exist. */
  private get reports(): GivenProgrammeReportsService {
    if (!this.service.switchedOn) throw new DomainError("not_found");
    return this.service;
  }
}
