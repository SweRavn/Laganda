// SPDX-License-Identifier: AGPL-3.0-only
// Assessments before a sensitive function is turned on (P3.31 part B, ADR
// 0091): what the club has assessed, writing, advising and deciding.

import {
  type AdviseAssessmentInput,
  AdviseAssessmentSchema,
  type AssessmentList,
  AssessmentListSchema,
  type AssessmentPage,
  AssessmentPageSchema,
  type AssessmentParams,
  AssessmentParamsSchema,
  ClubParamsSchema,
  type DecideAssessmentInput,
  DecideAssessmentSchema,
  type PersonSummary,
  type PrivacyAssessment,
  type WriteAssessmentInput,
  WriteAssessmentSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  PersonPresenter,
  type RequestAuthorization,
  tenantContext,
} from "../authorization/index.ts";
import { PeopleService } from "../people/index.ts";
import { type AssessmentRow, PrivacyAssessmentsService } from "./privacy-assessments.service.ts";

const TAGS = ["privacy"];
const EmptySchema = z.object({}).openapi("Empty");
const WRITE = { permission: "club.privacy.assessments.write", resource: "club" } as const;
const VersionsQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(20).default(5),
});
type VersionsQuery = z.infer<typeof VersionsQuerySchema>;

const iso = (date: Date | null) => date!.toISOString();

@Controller()
export class PrivacyAssessmentsController {
  private readonly assessments: PrivacyAssessmentsService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(
    assessments: PrivacyAssessmentsService,
    people: PeopleService,
    presenter: PersonPresenter,
  ) {
    this.assessments = assessments;
    this.people = people;
    this.presenter = presenter;
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/privacy/assessments",
    summary: "The functions that ask for an assessment: what is on, assessed or asked for",
    tags: TAGS,
    access: WRITE,
    request: { params: ClubParamsSchema },
    response: AssessmentListSchema,
  })
  async list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
  ): Promise<AssessmentList> {
    return { items: await this.assessments.list(tenantContext(authz, params.clubId)) };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/privacy/assessments/:function",
    summary: "A function's assessments with advice and decisions, the latest first",
    tags: TAGS,
    access: WRITE,
    request: { params: AssessmentParamsSchema, query: VersionsQuerySchema },
    response: AssessmentPageSchema,
  })
  async page(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: AssessmentParams,
    @Query() query: VersionsQuery,
  ): Promise<AssessmentPage> {
    const { clubId } = params;
    const page = await this.assessments.page(tenantContext(authz, clubId), params.function, query);
    const people = await this.peopleOf(authz, clubId, page.items);
    return {
      ...page.status,
      items: page.items.map((row) => assessmentOf(row, people)),
      nextCursor: page.nextCursor,
      hasAdviser: page.hasAdviser,
      mayAdvise: authz.actor.holds("club.privacy.assessments.advise", clubId),
      mayDecide: authz.actor.holds("club.privacy.assessments.decide", clubId),
    };
  }

  private async peopleOf(
    authz: RequestAuthorization,
    clubId: string,
    rows: readonly AssessmentRow[],
  ): Promise<Map<string, PersonSummary>> {
    const ids = [...new Set(rows.flatMap((r) => [r.writtenBy, r.advisedBy, r.decidedBy]))].filter(
      (id) => id !== null,
    );
    if (ids.length === 0) return new Map();
    const people = (await this.people.chatPeople(ids)).filter((p) => !p.erased);
    const shown = await this.presenter.present(authz, clubId, people);
    return new Map(shown.map((p) => [p.id, p]));
  }

  @Endpoint({
    method: "PUT",
    path: "clubs/:clubId/privacy/assessments/:function",
    summary: "Write an assessment, or change the one that waits for a decision",
    tags: TAGS,
    access: WRITE,
    request: { params: AssessmentParamsSchema, body: WriteAssessmentSchema },
    response: EmptySchema,
  })
  async write(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: AssessmentParams,
    @Body() body: WriteAssessmentInput,
  ) {
    await this.assessments.write(tenantContext(authz, params.clubId), params.function, body);
    return {};
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/privacy/assessments/:function/advice",
    summary: "The data protection contact's advice on the assessment that waits",
    tags: TAGS,
    access: { permission: "club.privacy.assessments.advise", resource: "club" },
    request: { params: AssessmentParamsSchema, body: AdviseAssessmentSchema },
    response: EmptySchema,
    status: 200,
  })
  async advise(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: AssessmentParams,
    @Body() body: AdviseAssessmentInput,
  ) {
    await this.assessments.advise(tenantContext(authz, params.clubId), params.function, body);
    return {};
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/privacy/assessments/:function/decision",
    summary: "Decide on the assessment that waits; against the advice with a reason",
    tags: TAGS,
    access: { permission: "club.privacy.assessments.decide", resource: "club" },
    request: { params: AssessmentParamsSchema, body: DecideAssessmentSchema },
    response: EmptySchema,
    status: 200,
  })
  async decide(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: AssessmentParams,
    @Body() body: DecideAssessmentInput,
  ) {
    await this.assessments.decide(tenantContext(authz, params.clubId), params.function, body);
    return {};
  }
}

function assessmentOf(
  row: AssessmentRow,
  people: ReadonlyMap<string, PersonSummary>,
): PrivacyAssessment {
  const who = (id: string | null) => people.get(id ?? "") ?? null;
  return {
    id: row.id,
    version: row.version,
    state: row.state,
    written: row.writtenAt
      ? {
          purpose: row.purpose ?? "",
          audience: row.audience ?? "",
          risks: row.risks ?? "",
          measures: row.measures,
          by: who(row.writtenBy),
          at: iso(row.writtenAt),
        }
      : null,
    advice: row.advice
      ? {
          advice: row.advice,
          text: row.adviceText,
          by: who(row.advisedBy),
          at: iso(row.advisedAt),
        }
      : null,
    decision: row.decision
      ? {
          decision: row.decision,
          reason: row.decisionReason,
          by: who(row.decidedBy),
          at: iso(row.decidedAt),
        }
      : null,
  };
}
