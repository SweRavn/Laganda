// SPDX-License-Identifier: AGPL-3.0-only
// Plans for one person's development (P3.41): the club's and the team's
// switches, and what a team's leader gets. Every address answers 404 while
// FEATURE_DEVELOPMENT_PLANS, the club's switch or the team's is off, except the
// switches themselves. Nothing here says who has no plan or has said no.
import {
  type ClubDevelopmentSettings,
  ClubDevelopmentSettingsSchema,
  ClubParamsSchema,
  DEVELOPMENT_PLAN_LIMITS,
  type DevelopmentId,
  DevelopmentIdSchema,
  DevelopmentTemplateParamsSchema,
  type DevelopmentTemplates,
  DevelopmentTemplatesSchema,
  GroupParamsSchema,
  type OfferDevelopmentPlanInput,
  OfferDevelopmentPlanSchema,
  type PageQuery,
  PageQuerySchema,
  type SentDevelopmentOffers,
  SentDevelopmentOffersSchema,
  type TeamDevelopmentPlans,
  TeamDevelopmentPlansSchema,
  type TeamDevelopmentSettings,
  TeamDevelopmentSettingsSchema,
  type UpdateClubDevelopmentSettingsInput,
  UpdateClubDevelopmentSettingsSchema,
  type UpdateTeamDevelopmentSettingsInput,
  UpdateTeamDevelopmentSettingsSchema,
  type WriteDevelopmentTemplateInput,
  WriteDevelopmentTemplateSchema,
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
import { TrainingNames } from "../my-training/index.ts";
import { PeopleService } from "../people/index.ts";
import { DevelopmentPlansService } from "./development-plans.service.ts";

const TAGS = ["development-plans"];
const LEAD = { permission: "group.development_plans.lead", resource: "group" } as const;
const CLUB = { permission: "club.development_plans.configure", resource: "club" } as const;
type TemplateParams = z.infer<typeof DevelopmentTemplateParamsSchema>;
const OFFER_MS = DEVELOPMENT_PLAN_LIMITS.offerDays * 86_400_000;

@Controller()
export class TeamDevelopmentPlansController {
  private readonly service: DevelopmentPlansService;
  private readonly names: TrainingNames;

  constructor(service: DevelopmentPlansService, people: PeopleService, presenter: PersonPresenter) {
    this.service = service;
    this.names = new TrainingNames(people, presenter);
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/development-plan-settings",
    summary: "Whether the club's teams may use plans for one person's development",
    tags: TAGS,
    access: CLUB,
    request: { params: ClubParamsSchema },
    response: ClubDevelopmentSettingsSchema,
  })
  clubSettings(
    @CurrentAuthorization() authz: RequestAuthorization,
  ): Promise<ClubDevelopmentSettings> {
    return this.plans.clubSettings(tenantContext(authz, resourceOf(authz, "club").clubId));
  }

  @Endpoint({
    method: "PUT",
    path: "clubs/:clubId/development-plan-settings",
    summary: "Turn plans on or off; on asks for an assessment, or the reason to go on without",
    tags: TAGS,
    access: CLUB,
    request: { params: ClubParamsSchema, body: UpdateClubDevelopmentSettingsSchema },
    response: ClubDevelopmentSettingsSchema,
  })
  async updateClubSettings(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: UpdateClubDevelopmentSettingsInput,
  ): Promise<ClubDevelopmentSettings> {
    const context = tenantContext(authz, resourceOf(authz, "club").clubId);
    await this.plans.updateClubSettings(context, body);
    return this.plans.clubSettings(context);
  }

  // --- The club's templates for a follow-up (part C) ------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/development-followup-templates",
    summary: "The club's templates for a follow-up",
    tags: TAGS,
    access: CLUB,
    request: { params: ClubParamsSchema },
    response: DevelopmentTemplatesSchema,
  })
  async templates(
    @CurrentAuthorization() authz: RequestAuthorization,
  ): Promise<DevelopmentTemplates> {
    return { items: await this.plans.clubTemplates(this.club(authz)) };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/development-followup-templates",
    summary: "Write a template: headings and questions, copied into a follow-up when it is chosen",
    tags: TAGS,
    access: CLUB,
    request: { params: ClubParamsSchema, body: WriteDevelopmentTemplateSchema },
    response: DevelopmentIdSchema,
    status: 201,
  })
  async createTemplate(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: WriteDevelopmentTemplateInput,
  ): Promise<DevelopmentId> {
    return { id: await this.plans.createTemplate(this.club(authz), body) };
  }

  @Endpoint({
    method: "PUT",
    path: "clubs/:clubId/development-followup-templates/:templateId",
    summary: "Change a template; what is written already stays as it is",
    tags: TAGS,
    access: CLUB,
    request: { params: DevelopmentTemplateParamsSchema, body: WriteDevelopmentTemplateSchema },
    response: z.null(),
    status: 204,
  })
  async changeTemplate(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { templateId }: TemplateParams,
    @Body() body: WriteDevelopmentTemplateInput,
  ): Promise<null> {
    await this.plans.changeTemplate(this.club(authz), templateId, body);
    return null;
  }

  @Endpoint({
    method: "DELETE",
    path: "clubs/:clubId/development-followup-templates/:templateId",
    summary: "Delete a template; what is written already stays as it is",
    tags: TAGS,
    access: CLUB,
    request: { params: DevelopmentTemplateParamsSchema },
    response: z.null(),
    status: 204,
  })
  async removeTemplate(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { templateId }: TemplateParams,
  ): Promise<null> {
    await this.plans.removeTemplate(this.club(authz), templateId);
    return null;
  }

  private club(authz: RequestAuthorization) {
    return tenantContext(authz, resourceOf(authz, "club").clubId);
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/development-plan-settings",
    summary: "Whether the team I lead uses development plans",
    tags: TAGS,
    access: LEAD,
    request: { params: GroupParamsSchema },
    response: TeamDevelopmentSettingsSchema,
  })
  teamSettings(
    @CurrentAuthorization() authz: RequestAuthorization,
  ): Promise<TeamDevelopmentSettings> {
    const group = resourceOf(authz, "group");
    return this.plans.teamSettings(tenantContext(authz, group.clubId), group.groupId);
  }

  @Endpoint({
    method: "PUT",
    path: "groups/:groupId/development-plan-settings",
    summary: "Turn development plans on or off in the team I lead",
    tags: TAGS,
    access: LEAD,
    request: { params: GroupParamsSchema, body: UpdateTeamDevelopmentSettingsSchema },
    response: TeamDevelopmentSettingsSchema,
  })
  async updateTeamSettings(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: UpdateTeamDevelopmentSettingsInput,
  ): Promise<TeamDevelopmentSettings> {
    const group = resourceOf(authz, "group");
    const context = tenantContext(authz, group.clubId);
    await this.plans.updateTeamSettings(context, group, body.plansOn);
    return this.plans.teamSettings(context, group.groupId);
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/development-plans",
    summary: "Those the team I lead has a plan with; nothing about anybody else",
    tags: TAGS,
    access: LEAD,
    request: { params: GroupParamsSchema, query: PageQuerySchema },
    response: TeamDevelopmentPlansSchema,
  })
  async list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PageQuery,
  ): Promise<TeamDevelopmentPlans> {
    const group = resourceOf(authz, "group");
    const page = await this.plans.teamPlans(
      tenantContext(authz, group.clubId),
      group.groupId,
      query,
    );
    const people = await this.names.inClub(
      authz,
      group.clubId,
      page.items.map((p) => p.personId),
      group,
    );
    return {
      nextCursor: page.nextCursor,
      items: page.items.flatMap(({ id, personId, changedAt }) => {
        const person = people.get(personId);
        return person ? [{ id, person, changedAt: changedAt.toISOString() }] : [];
      }),
    };
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/development-plan-offers",
    summary: "The plans I have offered in the last 30 days, without what was answered",
    tags: TAGS,
    access: LEAD,
    request: { params: GroupParamsSchema, query: PageQuerySchema },
    response: SentDevelopmentOffersSchema,
  })
  async offers(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PageQuery,
  ): Promise<SentDevelopmentOffers> {
    const group = resourceOf(authz, "group");
    const page = await this.plans.sentOffers(
      tenantContext(authz, group.clubId),
      group.groupId,
      query,
    );
    const people = await this.names.inClub(
      authz,
      group.clubId,
      page.items.map((o) => o.personId),
      group,
    );
    return {
      nextCursor: page.nextCursor,
      items: page.items.flatMap(({ id, personId, createdAt }) => {
        const person = people.get(personId);
        return person
          ? [
              {
                id,
                person,
                createdAt: createdAt.toISOString(),
                expiresAt: new Date(createdAt.getTime() + OFFER_MS).toISOString(),
              },
            ]
          : [];
      }),
    };
  }

  @Endpoint({
    method: "POST",
    path: "groups/:groupId/development-plan-offers",
    summary: "Offer somebody in the team a plan; the answer is the same whatever they have said",
    tags: TAGS,
    access: LEAD,
    request: { params: GroupParamsSchema, body: OfferDevelopmentPlanSchema },
    response: z.null(),
    status: 204,
  })
  async offer(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() { personId }: OfferDevelopmentPlanInput,
  ): Promise<null> {
    const group = resourceOf(authz, "group");
    const { plans } = this;
    // Somebody whose name the leader may not see is not there to them.
    const people = await this.names.inClub(authz, group.clubId, [personId], group);
    if (!people.has(personId)) throw new DomainError("not_found");
    await plans.offer(tenantContext(authz, group.clubId), group.groupId, personId);
    return null;
  }

  private get plans(): DevelopmentPlansService {
    if (!this.service.switchedOn) throw new DomainError("not_found");
    return this.service;
  }
}
