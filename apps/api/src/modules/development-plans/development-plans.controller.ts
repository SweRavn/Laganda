// SPDX-License-Identifier: AGPL-3.0-only
// A plan for one person's development (P3.41): one's own and one's children's,
// and one plan for everybody who reads it. Every address answers 404 while
// FEATURE_DEVELOPMENT_PLANS is off, and for whoever does not read the plan.
import { negotiateLocale } from "@laganda/i18n";
import {
  type ChangeDevelopmentFollowupInput,
  ChangeDevelopmentFollowupSchema,
  type ConsentToDevelopmentPlanInput,
  ConsentToDevelopmentPlanSchema,
  DEVELOPMENT_PLAN_LIMITS,
  type DevelopmentDraft,
  DevelopmentDraftSchema,
  type DevelopmentFollowupPage,
  DevelopmentFollowupPageSchema,
  DevelopmentFollowupParamsSchema,
  type DevelopmentFollowupQuery,
  DevelopmentFollowupQuerySchema,
  type DevelopmentGoalChoices,
  DevelopmentGoalChoicesSchema,
  DevelopmentGoalExerciseParamsSchema,
  DevelopmentGoalParamsSchema,
  type DevelopmentId,
  DevelopmentIdSchema,
  DevelopmentOfferParamsSchema,
  type DevelopmentPlan,
  type DevelopmentPlanCreated,
  DevelopmentPlanCreatedSchema,
  DevelopmentPlanParamsSchema,
  DevelopmentPlanSchema,
  DevelopmentPlanTeamParamsSchema,
  type DevelopmentSubjectQuery,
  DevelopmentSubjectQuerySchema,
  type DevelopmentTemplates,
  DevelopmentTemplatesSchema,
  type DevelopmentWaitsFor,
  type MyDevelopmentPlans,
  MyDevelopmentPlansSchema,
  type PageQuery,
  PageQuerySchema,
  type PutDevelopmentDraftInput,
  PutDevelopmentDraftSchema,
  type PutDevelopmentGoalStatusInput,
  PutDevelopmentGoalStatusSchema,
  type PutNextDevelopmentFollowupInput,
  PutNextDevelopmentFollowupSchema,
  type StartDevelopmentPlanInput,
  StartDevelopmentPlanSchema,
  type TrainingVersion,
  TrainingVersionSchema,
  type WriteDevelopmentFollowupInput,
  WriteDevelopmentFollowupSchema,
  type WriteDevelopmentGoalInput,
  WriteDevelopmentGoalSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query, Req, Res } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  PersonPresenter,
  type RequestAuthorization,
  tenantContext,
} from "../authorization/index.ts";
import { TrainingNames } from "../my-training/index.ts";
import { PeopleService } from "../people/index.ts";
import { DevelopmentPlansService } from "./development-plans.service.ts";
import { accessOf, of, plan, TAGS } from "./plan-access.ts";
import { planFile } from "./plan-file.ts";

const DAY_MS = 86_400_000;
type PlanParams = z.infer<typeof DevelopmentPlanParamsSchema>;
type GoalParams = z.infer<typeof DevelopmentGoalParamsSchema>;
type FollowupParams = z.infer<typeof DevelopmentFollowupParamsSchema>;
type TeamParams = z.infer<typeof DevelopmentPlanTeamParamsSchema>;

const isoDay = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;

@Controller()
export class DevelopmentPlansController {
  private readonly service: DevelopmentPlansService;
  private readonly names: TrainingNames;

  constructor(service: DevelopmentPlansService, people: PeopleService, presenter: PersonPresenter) {
    this.service = service;
    this.names = new TrainingNames(people, presenter);
  }

  // --- One's own and one's children's --------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "me/development-plans",
    summary: "My (or my child's) plans and offers, club by club, and the teams to choose",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: DevelopmentSubjectQuerySchema },
    response: MyDevelopmentPlansSchema,
  })
  async mine(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: DevelopmentSubjectQuery,
  ): Promise<MyDevelopmentPlans> {
    const { items, self, ...mine } = await this.plans.mine(authz.context, query.personId);
    const name = await this.names.inClubs(
      authz,
      items
        .filter((i) => i.offers.length > 0)
        .map((i) => ({ clubId: i.clubId, personIds: i.offers.map((o) => o.offeredBy) })),
    );
    return {
      ...mine,
      as: self ? "person" : "guardian",
      items: items.map(({ deletedAt, offers, ...item }) => ({
        ...item,
        deletedOn: isoDay(deletedAt),
        offers: offers.map((o) => ({
          id: o.id,
          groupId: o.groupId,
          offeredBy: name(item.clubId, o.offeredBy),
          createdAt: o.createdAt.toISOString(),
          expiresAt: new Date(
            o.createdAt.getTime() + DEVELOPMENT_PLAN_LIMITS.offerDays * DAY_MS,
          ).toISOString(),
        })),
      })),
    };
  }

  @Endpoint({
    method: "POST",
    path: "me/development-plans",
    summary: "Start a plan with a team, or say yes to an offer from it: with the consent",
    tags: TAGS,
    access: { authenticated: true },
    request: { body: StartDevelopmentPlanSchema },
    response: DevelopmentPlanCreatedSchema,
    status: 201,
  })
  async start(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: StartDevelopmentPlanInput,
  ): Promise<DevelopmentPlanCreated> {
    return { id: await this.plans.start(authz.context, body) };
  }

  @Endpoint({
    method: "POST",
    path: "me/development-plan-offers/:offerId/decline",
    summary: "Say no to an offer; whoever made it is not told",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: DevelopmentOfferParamsSchema },
    response: z.null(),
    status: 204,
  })
  async decline(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { offerId }: z.infer<typeof DevelopmentOfferParamsSchema>,
  ): Promise<null> {
    await this.plans.declineOffer(authz.context, offerId);
    return null;
  }

  // --- One plan ----------------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "development-plans/:planId",
    summary: "A plan: its goals, its teams, and everybody who can read it",
    tags: TAGS,
    access: plan("read"),
    request: { params: DevelopmentPlanParamsSchema },
    response: DevelopmentPlanSchema,
  })
  async view(@CurrentAuthorization() authz: RequestAuthorization): Promise<DevelopmentPlan> {
    const access = accessOf(authz);
    const { clubId, personId, planId, closed } = access.plan;
    const { rights } = access;
    const view = await this.plans.view(tenantContext(authz, clubId), access);
    const people = await this.names.inClub(authz, clubId, [
      personId,
      ...view.readers.map((r) => r.personId),
      ...view.goals.map((g) => g.proposedBy),
    ]);
    const person = people.get(personId);
    // A protected person whose name the leader may not see: the plan is not there.
    if (!person) throw new DomainError("not_found");
    const readers = view.readers.flatMap(({ personId: id, ...r }) => {
      const reader = people.get(id);
      return reader ? [{ ...r, person: reader }] : [];
    });
    return {
      id: planId,
      clubId,
      person,
      as: rights.as!,
      state: view.state,
      waitingFor: view.waitingFor,
      readOnly: closed,
      deletedOn: isoDay(view.deletedAt),
      can: {
        consent: rights.consent && view.waitingFor.includes(rights.as as DevelopmentWaitsFor),
        decide: rights.decide,
        teams: rights.teams,
        propose: rights.propose,
        writeFollowup: rights.writes !== null,
        end: rights.end,
        download: rights.download,
      },
      teams: view.teams,
      readers,
      readersHidden: new Set(
        view.readers.filter((r) => !people.has(r.personId)).map((r) => r.personId),
      ).size,
      goals: view.goals.map(({ proposedBy, createdAt, agreedAt, closedAt, ...goal }) => ({
        ...goal,
        proposedBy: people.get(proposedBy) ?? null,
        createdAt: createdAt.toISOString(),
        agreedAt: agreedAt?.toISOString() ?? null,
        closedAt: closedAt?.toISOString() ?? null,
      })),
      nextFollowupOn: view.nextFollowupOn,
      createdAt: view.createdAt.toISOString(),
    };
  }

  @Endpoint({
    method: "POST",
    path: "development-plans/:planId/consent",
    summary: "Give the yes that the plan waits for",
    tags: TAGS,
    access: plan("consent"),
    request: { params: DevelopmentPlanParamsSchema, body: ConsentToDevelopmentPlanSchema },
    response: z.null(),
    status: 204,
  })
  async consent(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: ConsentToDevelopmentPlanInput,
  ): Promise<null> {
    await this.plans.consent(...of(authz), body);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "development-plans/:planId/end",
    summary: "End the plan: hidden from the leaders at once, deleted after 30 days",
    tags: TAGS,
    access: plan("end"),
    request: { params: DevelopmentPlanParamsSchema },
    response: z.null(),
    status: 204,
  })
  async end(@CurrentAuthorization() authz: RequestAuthorization): Promise<null> {
    await this.plans.end(...of(authz));
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "development-plans/:planId/download",
    summary: "A copy to take along, as text",
    tags: TAGS,
    access: plan("download"),
    request: { params: DevelopmentPlanParamsSchema },
    response: z.string(),
    responseType: "text/plain",
  })
  async download(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { planId }: PlanParams,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    const [context, access] = of(authz);
    const copy = await this.plans.download(context, access);
    void reply.header("content-type", "text/plain; charset=utf-8");
    void reply.header("content-disposition", `attachment; filename="plan-${planId}.txt"`);
    void reply.header("cache-control", "no-store");
    return planFile(negotiateLocale(request.headers["accept-language"]), copy, {
      readsOwn: access.rights.as === "person",
    });
  }

  @Endpoint({
    method: "PUT",
    path: "development-plans/:planId/teams/:groupId",
    summary: "Let the leaders of another of the person's teams read it",
    tags: TAGS,
    access: plan("teams"),
    request: { params: DevelopmentPlanTeamParamsSchema },
    response: z.null(),
    status: 204,
  })
  async addTeam(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { groupId }: TeamParams,
  ): Promise<null> {
    await this.plans.addTeam(...of(authz), groupId);
    return null;
  }

  @Endpoint({
    method: "DELETE",
    path: "development-plans/:planId/teams/:groupId",
    summary: "The leaders of the team stop reading it, at once",
    tags: TAGS,
    access: plan("teams"),
    request: { params: DevelopmentPlanTeamParamsSchema },
    response: z.null(),
    status: 204,
  })
  async removeTeam(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { groupId }: TeamParams,
  ): Promise<null> {
    await this.plans.removeTeam(...of(authz), groupId);
    return null;
  }

  // --- Goals ---------------------------------------------------------------------------------------

  @Endpoint({
    method: "POST",
    path: "development-plans/:planId/goals",
    summary: "Write a goal: active at once from whoever decides, else a proposal",
    tags: TAGS,
    access: plan("propose"),
    request: { params: DevelopmentPlanParamsSchema, body: WriteDevelopmentGoalSchema },
    response: DevelopmentIdSchema,
    status: 201,
  })
  async writeGoal(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: WriteDevelopmentGoalInput,
  ): Promise<DevelopmentId> {
    return { id: await this.plans.writeGoal(...of(authz), body) };
  }

  @Endpoint({
    method: "PUT",
    path: "development-plans/:planId/goals/:goalId",
    summary: "Change a goal's words and exercises",
    tags: TAGS,
    access: plan("propose"),
    request: { params: DevelopmentGoalParamsSchema, body: WriteDevelopmentGoalSchema },
    response: z.null(),
    status: 204,
  })
  async changeGoal(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { goalId }: GoalParams,
    @Body() body: WriteDevelopmentGoalInput,
  ): Promise<null> {
    await this.plans.changeGoal(...of(authz), goalId, body);
    return null;
  }

  @Endpoint({
    method: "PUT",
    path: "development-plans/:planId/goals/:goalId/status",
    summary: "Say yes to a proposed goal, or say that one is reached, closed or taken up again",
    tags: TAGS,
    access: plan("decide"),
    request: { params: DevelopmentGoalParamsSchema, body: PutDevelopmentGoalStatusSchema },
    response: z.null(),
    status: 204,
  })
  async decideGoal(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { goalId }: GoalParams,
    @Body() body: PutDevelopmentGoalStatusInput,
  ): Promise<null> {
    await this.plans.decideGoal(...of(authz), goalId, body);
    return null;
  }

  @Endpoint({
    method: "DELETE",
    path: "development-plans/:planId/goals/:goalId",
    summary: "Take a proposed goal away",
    tags: TAGS,
    access: plan("propose"),
    request: { params: DevelopmentGoalParamsSchema },
    response: z.null(),
    status: 204,
  })
  async removeGoal(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { goalId }: GoalParams,
  ): Promise<null> {
    await this.plans.removeGoal(...of(authz), goalId);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "development-plans/:planId/goals/:goalId/exercises/:versionId",
    summary: "An exercise under a goal, whole, as the training library has it",
    tags: TAGS,
    access: plan("read"),
    request: { params: DevelopmentGoalExerciseParamsSchema },
    response: TrainingVersionSchema,
  })
  exercise(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { goalId, versionId }: z.infer<typeof DevelopmentGoalExerciseParamsSchema>,
  ): Promise<TrainingVersion> {
    return this.plans.exercise(...of(authz), goalId, versionId);
  }

  @Endpoint({
    method: "GET",
    path: "development-plans/:planId/goal-choices",
    summary: "Works of the person's repertoire and the club's badges, to put under a goal",
    tags: TAGS,
    access: plan("propose"),
    request: { params: DevelopmentPlanParamsSchema, query: PageQuerySchema },
    response: DevelopmentGoalChoicesSchema,
  })
  goalChoices(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PageQuery,
  ): Promise<DevelopmentGoalChoices> {
    return this.plans.goalChoices(...of(authz), query);
  }

  // --- Follow-ups --------------------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "development-plans/:planId/followups",
    summary: "How it goes: what the person and the leaders have written, newest first",
    tags: TAGS,
    access: plan("read"),
    request: { params: DevelopmentPlanParamsSchema, query: DevelopmentFollowupQuerySchema },
    response: DevelopmentFollowupPageSchema,
  })
  async followups(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: DevelopmentFollowupQuery,
  ): Promise<DevelopmentFollowupPage> {
    const [context, access] = of(authz);
    const page = await this.plans.followups(context, access, query);
    const { clubId, personId } = access.plan;
    const people = await this.names.inClub(authz, clubId, [
      personId,
      ...page.items.map((f) => f.authorId),
    ]);
    if (!people.has(personId)) throw new DomainError("not_found");
    return {
      nextCursor: page.nextCursor,
      items: page.items.map(({ authorId, createdAt, ...f }) => ({
        ...f,
        author: people.get(authorId) ?? null,
        createdAt: createdAt.toISOString(),
      })),
    };
  }

  @Endpoint({
    method: "POST",
    path: "development-plans/:planId/followups",
    summary: "Write how it goes: everybody who reads the plan reads it at once",
    tags: TAGS,
    access: plan("write"),
    request: { params: DevelopmentPlanParamsSchema, body: WriteDevelopmentFollowupSchema },
    response: DevelopmentIdSchema,
    status: 201,
  })
  async writeFollowup(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: WriteDevelopmentFollowupInput,
  ): Promise<DevelopmentId> {
    return { id: await this.plans.writeFollowup(...of(authz), body) };
  }

  @Endpoint({
    method: "PUT",
    path: "development-plans/:planId/followups/:followupId",
    summary: "Change what I wrote, for a day",
    tags: TAGS,
    access: plan("write"),
    request: { params: DevelopmentFollowupParamsSchema, body: ChangeDevelopmentFollowupSchema },
    response: z.null(),
    status: 204,
  })
  async changeFollowup(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { followupId }: FollowupParams,
    @Body() body: ChangeDevelopmentFollowupInput,
  ): Promise<null> {
    await this.plans.changeFollowup(...of(authz), followupId, body);
    return null;
  }

  @Endpoint({
    method: "DELETE",
    path: "development-plans/:planId/followups/:followupId",
    summary: "Take away what I wrote, for a day",
    tags: TAGS,
    access: plan("write"),
    request: { params: DevelopmentFollowupParamsSchema },
    response: z.null(),
    status: 204,
  })
  async removeFollowup(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { followupId }: FollowupParams,
  ): Promise<null> {
    await this.plans.removeFollowup(...of(authz), followupId);
    return null;
  }

  // --- Follow-ups on time (part C) -----------------------------------------------------------------------

  @Endpoint({
    method: "PUT",
    path: "development-plans/:planId/next-followup",
    summary:
      "Choose the day for the next follow-up, or none; on it everybody who reads is told once",
    tags: TAGS,
    access: plan("write"),
    request: { params: DevelopmentPlanParamsSchema, body: PutNextDevelopmentFollowupSchema },
    response: z.null(),
    status: 204,
  })
  async putNextFollowup(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: PutNextDevelopmentFollowupInput,
  ): Promise<null> {
    await this.plans.putNextFollowup(...of(authz), body);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "development-plans/:planId/followup-templates",
    summary: "The club's templates to begin a follow-up with; none has to be used",
    tags: TAGS,
    access: plan("write"),
    request: { params: DevelopmentPlanParamsSchema },
    response: DevelopmentTemplatesSchema,
  })
  async templates(
    @CurrentAuthorization() authz: RequestAuthorization,
  ): Promise<DevelopmentTemplates> {
    return { items: await this.plans.planTemplates(...of(authz)) };
  }

  // --- A leader's draft ------------------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "development-plans/:planId/draft",
    summary: "My draft of a follow-up; nobody else can read it",
    tags: TAGS,
    access: plan("draft"),
    request: { params: DevelopmentPlanParamsSchema },
    response: DevelopmentDraftSchema,
  })
  async draft(@CurrentAuthorization() authz: RequestAuthorization): Promise<DevelopmentDraft> {
    const found = await this.plans.draft(...of(authz));
    return {
      draft: found && {
        text: found.text,
        goalId: found.goalId,
        savedAt: found.savedAt.toISOString(),
        expiresAt: new Date(
          found.createdAt.getTime() + DEVELOPMENT_PLAN_LIMITS.draftDays * DAY_MS,
        ).toISOString(),
      },
    };
  }

  @Endpoint({
    method: "PUT",
    path: "development-plans/:planId/draft",
    summary: "Save my draft of a follow-up, for 14 days from the first word",
    tags: TAGS,
    access: plan("draft"),
    request: { params: DevelopmentPlanParamsSchema, body: PutDevelopmentDraftSchema },
    response: z.null(),
    status: 204,
  })
  async putDraft(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: PutDevelopmentDraftInput,
  ): Promise<null> {
    await this.plans.putDraft(...of(authz), body);
    return null;
  }

  @Endpoint({
    method: "DELETE",
    path: "development-plans/:planId/draft",
    summary: "Throw my draft away",
    tags: TAGS,
    access: plan("draft"),
    request: { params: DevelopmentPlanParamsSchema },
    response: z.null(),
    status: 204,
  })
  async deleteDraft(@CurrentAuthorization() authz: RequestAuthorization): Promise<null> {
    await this.plans.deleteDraft(...of(authz));
    return null;
  }

  private get plans(): DevelopmentPlansService {
    if (!this.service.switchedOn) throw new DomainError("not_found");
    return this.service;
  }
}
