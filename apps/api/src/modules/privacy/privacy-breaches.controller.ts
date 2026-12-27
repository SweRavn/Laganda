// SPDX-License-Identifier: AGPL-3.0-only
// The club's record of personal data breaches (P3.31 part C, ADR 0091), for
// those who answer questions about personal data. With a second factor, and
// also while the club's access is limited: the 72 hours run anyway.

import {
  type BreachesQuery,
  BreachesQuerySchema,
  type BreachLetter,
  BreachLetterParamsSchema,
  breachMissing,
  type BreachPage,
  BreachPageSchema,
  type BreachParams,
  BreachParamsSchema,
  BreachSchema,
  type BreachSummary,
  ClubParamsSchema,
  platformMessageText,
  type PrivacyBreach,
  privacyCaseReference,
  type RecordBreachInput,
  RecordBreachSchema,
  type TellBreachInput,
  TellBreachSchema,
  type UpdateBreachInput,
  UpdateBreachSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  type RequestAuthorization,
  tenantContext,
} from "../authorization/index.ts";
import { type BreachRow, PrivacyBreachesService } from "./privacy-breaches.service.ts";

const TAGS = ["privacy"];
const EmptySchema = z.object({}).openapi("Empty");
const CreatedSchema = z.object({ id: z.uuid() }).openapi("PrivacyBreachCreated");
const HANDLE = { permission: "club.privacy.cases.manage", resource: "club" } as const;
const clubAccess = "export" as const;
const LocaleQuerySchema = z.object({ locale: z.string().max(35).optional() });

const iso = (date: Date | null) => date?.toISOString() ?? null;

const summaryOf = (row: BreachRow): BreachSummary => ({
  id: row.id,
  reference: privacyCaseReference(row.id),
  source: row.source,
  state: row.state,
  risk: row.risk,
  authority: row.authority,
  people: row.people,
  knownAt: row.knownAt.toISOString(),
  dueAt: row.dueAt.toISOString(),
  late: row.state === "open" && row.authority === "undecided" && row.dueAt.getTime() < Date.now(),
  closedAt: iso(row.closedAt),
});

@Controller()
export class PrivacyBreachesController {
  private readonly breaches: PrivacyBreachesService;

  constructor(breaches: PrivacyBreachesService) {
    this.breaches = breaches;
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/privacy/breaches",
    summary: "The club's personal data breaches, open or closed, the latest first",
    tags: TAGS,
    access: HANDLE,
    request: { params: ClubParamsSchema, query: BreachesQuerySchema },
    response: BreachPageSchema,
    clubAccess,
  })
  async list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Query() query: BreachesQuery,
  ): Promise<BreachPage> {
    const page = await this.breaches.list(tenantContext(authz, params.clubId), query);
    return { items: page.items.map(summaryOf), nextCursor: page.nextCursor };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/privacy/breaches",
    summary: "Record a personal data breach; the 72 hours run from when the club got to know",
    tags: TAGS,
    access: HANDLE,
    request: { params: ClubParamsSchema, body: RecordBreachSchema },
    response: CreatedSchema,
    status: 201,
    clubAccess,
  })
  async record(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Body() body: RecordBreachInput,
  ) {
    return { id: await this.breaches.record(tenantContext(authz, params.clubId), body) };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/privacy/breaches/:breachId",
    summary: "A personal data breach: what happened, whom to tell and what is left to decide",
    tags: TAGS,
    access: HANDLE,
    request: { params: BreachParamsSchema, query: LocaleQuerySchema },
    response: BreachSchema,
    clubAccess,
  })
  async detail(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: BreachParams,
    @Query() query: { locale?: string },
  ): Promise<PrivacyBreach> {
    const { row, details, authority } = await this.breaches.breach(
      tenantContext(authz, params.clubId),
      params.breachId,
    );
    return {
      ...summaryOf(row),
      ...details,
      happenedAt: iso(row.happenedAt),
      dataKinds: row.dataKinds,
      peopleCount: row.peopleCount,
      authorityAt: iso(row.authorityAt),
      peopleAt: iso(row.peopleAt),
      fromOperator: row.operatorTexts ? platformMessageText(row.operatorTexts, query.locale) : null,
      authorityContact: authority,
      missing: row.state === "open" ? breachMissing(row) : [],
    };
  }

  @Endpoint({
    method: "PATCH",
    path: "clubs/:clubId/privacy/breaches/:breachId",
    summary: "Fill in the facts of a breach and assess its risk",
    tags: TAGS,
    access: HANDLE,
    request: { params: BreachParamsSchema, body: UpdateBreachSchema },
    response: EmptySchema,
    clubAccess,
  })
  async update(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: BreachParams,
    @Body() body: UpdateBreachInput,
  ) {
    await this.breaches.update(tenantContext(authz, params.clubId), params.breachId, body);
    return {};
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/privacy/breaches/:breachId/tell",
    summary: "Note that the authority or the people were told, or why they need not be",
    tags: TAGS,
    access: HANDLE,
    request: { params: BreachParamsSchema, body: TellBreachSchema },
    response: EmptySchema,
    status: 200,
    clubAccess,
  })
  async tell(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: BreachParams,
    @Body() body: TellBreachInput,
  ) {
    await this.breaches.tell(tenantContext(authz, params.clubId), params.breachId, body);
    return {};
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/privacy/breaches/:breachId/close",
    summary: "Close a breach when the risk and whom to tell are decided",
    tags: TAGS,
    access: HANDLE,
    request: { params: BreachParamsSchema },
    response: EmptySchema,
    status: 200,
    clubAccess,
  })
  async close(@CurrentAuthorization() authz: RequestAuthorization, @Param() params: BreachParams) {
    await this.breaches.close(tenantContext(authz, params.clubId), params.breachId);
    return {};
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/privacy/breaches/:breachId/reopen",
    summary: "Open a closed breach again",
    tags: TAGS,
    access: HANDLE,
    request: { params: BreachParamsSchema },
    response: EmptySchema,
    status: 200,
    clubAccess,
  })
  async reopen(@CurrentAuthorization() authz: RequestAuthorization, @Param() params: BreachParams) {
    await this.breaches.reopen(tenantContext(authz, params.clubId), params.breachId);
    return {};
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/privacy/breaches/:breachId/letters/:letter",
    summary: "The text for the authority, or for the people affected, to send oneself",
    tags: TAGS,
    access: HANDLE,
    request: { params: BreachLetterParamsSchema },
    response: z.string(),
    responseType: "text/plain",
    clubAccess,
  })
  async letter(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: BreachParams & { letter: BreachLetter },
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    const file = await this.breaches.letter(
      tenantContext(authz, params.clubId),
      params.breachId,
      params.letter,
    );
    void reply.header("content-type", "text/plain; charset=utf-8");
    void reply.header("content-disposition", `attachment; filename="${file.fileName}"`);
    void reply.header("cache-control", "no-store");
    return file.text;
  }
}
