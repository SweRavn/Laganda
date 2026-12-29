// SPDX-License-Identifier: AGPL-3.0-only
// Groups for one occasion (P3.39 part C, ADR 0101 decisions 10-14): making
// one, its last day and its groups, and the answers of the groups' leaders.

import {
  type AddOccasionGroupsInput,
  AddOccasionGroupsSchema,
  type AnswerOccasionInput,
  AnswerOccasionSchema,
  ClubParamsSchema,
  type CreateOccasionInput,
  CreateOccasionSchema,
  GroupOccasionParamsSchema,
  type GroupOccasions,
  GroupOccasionsSchema,
  GroupParamsSchema,
  type Occasion,
  OccasionGroupParamsSchema,
  OccasionSchema,
  type UpdateOccasionInput,
  UpdateOccasionSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param } from "@nestjs/common";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  AuthorizationService,
  canManageGroupActivities,
  CurrentAuthorization,
  permits,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { PeopleService } from "../people/index.ts";
import {
  type GroupOccasionView,
  OccasionsService,
  type OccasionView,
} from "./occasions.service.ts";

const TAGS = ["groups"];

@Controller()
export class OccasionsController {
  private readonly occasions: OccasionsService;
  private readonly authorization: AuthorizationService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(
    occasions: OccasionsService,
    authorization: AuthorizationService,
    people: PeopleService,
    presenter: PersonPresenter,
  ) {
    this.occasions = occasions;
    this.authorization = authorization;
    this.people = people;
    this.presenter = presenter;
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/occasions",
    summary:
      "Make a group for one occasion: the groups the caller leads are in it at once, the leaders of the others are asked",
    tags: TAGS,
    access: { permission: "club.occasions.create", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateOccasionSchema },
    response: OccasionSchema,
    status: 201,
  })
  async create(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreateOccasionInput,
  ): Promise<Occasion> {
    const { clubId } = resourceOf(authz, "club");
    const leads = await this.ledBy(authz, clubId, body.groupIds ?? []);
    return toOccasion(
      await this.occasions.create(tenantContext(authz, clubId), body, leads),
      leads,
      true,
    );
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/occasion",
    summary: "The last day and the groups of a group for one occasion (409 for other kinds)",
    tags: TAGS,
    access: { permission: "group.occasion.read", resource: "group" },
    request: { params: GroupParamsSchema },
    response: OccasionSchema,
  })
  async get(@CurrentAuthorization() authz: RequestAuthorization): Promise<Occasion> {
    const group = resourceOf(authz, "group");
    return this.shown(
      authz,
      await this.occasions.get(tenantContext(authz, group.clubId), group.groupId),
    );
  }

  @Endpoint({
    method: "PATCH",
    path: "groups/:groupId/occasion",
    summary: "Move the last day, until the group is archived",
    tags: TAGS,
    access: { permission: "group.occasion.manage", resource: "group" },
    request: { params: GroupParamsSchema, body: UpdateOccasionSchema },
    response: OccasionSchema,
  })
  async update(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: UpdateOccasionInput,
  ): Promise<Occasion> {
    const group = resourceOf(authz, "group");
    return this.shown(
      authz,
      await this.occasions.update(tenantContext(authz, group.clubId), group.groupId, body),
    );
  }

  @Endpoint({
    method: "POST",
    path: "groups/:groupId/occasion/groups",
    summary: "Add groups: those the caller leads at once, the leaders of the others are asked",
    tags: TAGS,
    access: { permission: "group.occasion.manage", resource: "group" },
    request: { params: GroupParamsSchema, body: AddOccasionGroupsSchema },
    response: OccasionSchema,
    status: 200,
  })
  async addGroups(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: AddOccasionGroupsInput,
  ): Promise<Occasion> {
    const group = resourceOf(authz, "group");
    const leads = await this.ledBy(authz, group.clubId, body.groupIds);
    return this.shown(
      authz,
      await this.occasions.addGroups(
        tenantContext(authz, group.clubId),
        group.groupId,
        body,
        leads,
      ),
    );
  }

  @Endpoint({
    method: "DELETE",
    path: "groups/:groupId/occasion/groups/:memberGroupId",
    summary: "Take a group out, or take the question to its leaders back",
    tags: TAGS,
    access: { permission: "group.occasion.manage", resource: "group" },
    request: { params: OccasionGroupParamsSchema },
    response: OccasionSchema,
  })
  async removeGroup(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof OccasionGroupParamsSchema>,
  ): Promise<Occasion> {
    const group = resourceOf(authz, "group");
    return this.shown(
      authz,
      await this.occasions.removeGroup(
        tenantContext(authz, group.clubId),
        group.groupId,
        params.memberGroupId,
      ),
    );
  }

  // --- The leaders of a group that is asked ----------------------------------------------

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/occasions",
    summary: "The groups for one occasion that the group is in, or is asked to be in",
    tags: TAGS,
    access: { permission: "group.occasions.answer", resource: "group" },
    request: { params: GroupParamsSchema },
    response: GroupOccasionsSchema,
  })
  async ofGroup(@CurrentAuthorization() authz: RequestAuthorization): Promise<GroupOccasions> {
    const group = resourceOf(authz, "group");
    const context = tenantContext(authz, group.clubId);
    return this.listed(authz, await this.occasions.ofGroup(context, group.groupId));
  }

  @Endpoint({
    method: "PUT",
    path: "groups/:groupId/occasions/:occasionId",
    summary: "Answer for the group: yes and it is in it, or no",
    tags: TAGS,
    access: { permission: "group.occasions.answer", resource: "group" },
    request: { params: GroupOccasionParamsSchema, body: AnswerOccasionSchema },
    response: GroupOccasionsSchema,
  })
  async answer(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupOccasionParamsSchema>,
    @Body() body: AnswerOccasionInput,
  ): Promise<GroupOccasions> {
    const group = resourceOf(authz, "group");
    const context = tenantContext(authz, group.clubId);
    return this.listed(
      authz,
      await this.occasions.answer(context, group.groupId, params.occasionId, body),
    );
  }

  @Endpoint({
    method: "DELETE",
    path: "groups/:groupId/occasions/:occasionId",
    summary: "The group leaves: its people lose the group for the occasion and what is planned",
    tags: TAGS,
    access: { permission: "group.occasions.answer", resource: "group" },
    request: { params: GroupOccasionParamsSchema },
    response: GroupOccasionsSchema,
  })
  async leave(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupOccasionParamsSchema>,
  ): Promise<GroupOccasions> {
    const group = resourceOf(authz, "group");
    const context = tenantContext(authz, group.clubId);
    return this.listed(
      authz,
      await this.occasions.leave(context, group.groupId, params.occasionId),
    );
  }

  // --- Helpers ----------------------------------------------------------------------------

  /** Which of these groups the caller leads and so says yes for. */
  private async ledBy(
    authz: RequestAuthorization,
    clubId: string,
    groupIds: readonly string[],
  ): Promise<Set<string>> {
    const ids = [...new Set(groupIds)];
    if (ids.length === 0 || authz.actor.onBehalfOf) return new Set();
    const refs = await this.authorization.groupRefs(authz, clubId, ids, { occasions: true });
    if (refs.length !== ids.length) throw new DomainError("not_found");
    return new Set(
      refs.filter((r) => canManageGroupActivities(authz.actor, r)).map((r) => r.groupId),
    );
  }

  private async shown(authz: RequestAuthorization, view: OccasionView): Promise<Occasion> {
    const group = resourceOf(authz, "group");
    const leads = await this.ledBy(
      authz,
      group.clubId,
      view.groups.filter((g) => g.status === "in").map((g) => g.groupId),
    );
    return toOccasion(view, leads, permits(authz.actor, "group.occasion.manage", group));
  }

  private async listed(
    authz: RequestAuthorization,
    rows: readonly GroupOccasionView[],
  ): Promise<GroupOccasions> {
    const { clubId } = resourceOf(authz, "group");
    const ids = [...new Set(rows.flatMap((r) => (r.askedBy ? [r.askedBy] : [])))];
    const people = new Map(
      ids.length === 0
        ? []
        : (
            await this.presenter.present(
              authz,
              clubId,
              await this.people.summaries(tenantContext(authz, clubId), ids),
            )
          ).map((p) => [p.id, p]),
    );
    return {
      items: rows.map((r) => ({
        occasion: { id: r.occasionId, name: r.name, kind: "occasion" as const },
        lastDay: r.lastDay,
        status: r.status,
        askedAt: r.askedAt.toISOString(),
        answerBefore: r.answerBefore,
        askedBy: (r.askedBy && people.get(r.askedBy)) || null,
        groups: r.groups,
      })),
    };
  }
}

/** Others than those who manage it see the groups that are in it (or were, at its end). */
function toOccasion(view: OccasionView, leads: ReadonlySet<string>, canManage: boolean): Occasion {
  return {
    groupId: view.groupId,
    name: view.name,
    lastDay: view.lastDay,
    archivesOn: view.archivesOn,
    ended: view.ended,
    archived: view.archived,
    withoutLeader: view.withoutLeader,
    canManage,
    groups: view.groups
      .filter((g) => canManage || g.status === "in" || g.status === "ended")
      .map((g) => ({
        group: { id: g.groupId, name: g.name, kind: g.kind },
        status: g.status,
        askedAt: g.askedAt.toISOString(),
        answeredAt: g.answeredAt?.toISOString() ?? null,
        canLeave: g.status === "in" && leads.has(g.groupId),
      })),
  };
}
