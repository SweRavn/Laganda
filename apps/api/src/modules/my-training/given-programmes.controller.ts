// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes that a leader gives (P3.38 part B, ADR 0100): the
// leader's pages, and the page that everybody a programme is for opens. Every
// address answers 404 while FEATURE_MY_TRAINING is off, and to everybody a
// programme is not for.
import {
  type AddGivenProgrammeInput,
  AddGivenProgrammeSchema,
  type GivenProgramme,
  type GivenProgrammePage,
  GivenProgrammePageSchema,
  GivenProgrammeParamsSchema,
  GivenProgrammeSchema,
  type GivePersonProgrammeInput,
  GivePersonProgrammeSchema,
  type GiveProgrammeInput,
  GiveProgrammeSchema,
  GroupParamsSchema,
  type MyGivenProgrammes,
  MyGivenProgrammesSchema,
  type PageQuery,
  PageQuerySchema,
  PERSON_PROGRAMME_TEXT_VERSION,
  type PersonSummary,
  type TrainingProgramme,
  TrainingProgrammeSchema,
  type TrainingSubjectQuery,
  TrainingSubjectQuerySchema,
  type UpdateGivenProgrammeInput,
  UpdateGivenProgrammeSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Query } from "@nestjs/common";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  changesGivenProgramme,
  CurrentAuthorization,
  givenPeople,
  type GivenProgrammeResource,
  leadsTeam,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  takesBackGivenProgramme,
  tenantContext,
} from "../authorization/index.ts";
import { PeopleService } from "../people/index.ts";
import { type GivenHead, GivenProgrammesService } from "./given-programmes.service.ts";
import { TrainingNames } from "./training-names.ts";
import { withOriginName } from "./training-programmes.controller.ts";
import { TrainingProgrammesService } from "./training-programmes.service.ts";

const TAGS = ["my-training"];

const toHead = (g: GivenHead, author: PersonSummary | null) => ({
  id: g.id,
  clubId: g.clubId,
  clubName: g.clubName,
  groupId: g.groupId,
  groupName: g.groupName,
  toOne: g.forPersonId !== null,
  title: g.title,
  sessions: g.sessions,
  author,
  revision: g.revision,
  givenAt: g.createdAt.toISOString(),
  changedAt: g.revision > 1 ? g.updatedAt.toISOString() : null,
});

/** What a leader is told: a number from five people, or that one person has it. */
const addedOf = (g: GivenHead) => ({
  added: g.forPersonId === null ? g.added : null,
  isAdded: g.forPersonId !== null && g.isAuthor ? g.added === 1 : null,
});

const stateOf = (g: GivenHead, personId: string) =>
  g.answers.find((a) => a.personId === personId)?.answer ?? "new";

@Controller()
export class GivenProgrammesController {
  private readonly service: GivenProgrammesService;
  private readonly programmes: TrainingProgrammesService;
  private readonly names: TrainingNames;

  constructor(
    given: GivenProgrammesService,
    programmes: TrainingProgrammesService,
    people: PeopleService,
    presenter: PersonPresenter,
  ) {
    this.service = given;
    this.programmes = programmes;
    this.names = new TrainingNames(people, presenter);
  }

  // --- The leader's ------------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/given-programmes",
    summary: "The programmes given to a team, and how many added each (from five people)",
    tags: TAGS,
    access: { permission: "group.given_programmes.read", resource: "group" },
    request: { params: GroupParamsSchema, query: PageQuerySchema },
    response: GivenProgrammePageSchema,
  })
  listForTeam(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PageQuery,
  ): Promise<GivenProgrammePage> {
    return this.page(authz, query, false);
  }

  @Endpoint({
    method: "POST",
    path: "groups/:groupId/given-programmes",
    summary: "Give a programme to the team I lead (the same clientId again: the one already given)",
    tags: TAGS,
    access: { permission: "group.given_programmes.give", resource: "group" },
    request: { params: GroupParamsSchema, body: GiveProgrammeSchema },
    response: GivenProgrammeSchema,
    status: 200,
  })
  async giveTeam(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: GiveProgrammeInput,
  ): Promise<GivenProgramme> {
    const group = resourceOf(authz, "group");
    const context = tenantContext(authz, group.clubId);
    return this.asLeader(authz, await this.given.give(context, group, null, body));
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/person-programmes",
    summary: "The programmes I have given single persons in the group; nobody else lists them",
    tags: TAGS,
    access: { permission: "group.person_programmes.write", resource: "group" },
    request: { params: GroupParamsSchema, query: PageQuerySchema },
    response: GivenProgrammePageSchema,
  })
  listForPersons(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PageQuery,
  ): Promise<GivenProgrammePage> {
    return this.page(authz, query, true);
  }

  @Endpoint({
    method: "POST",
    path: "groups/:groupId/person-programmes",
    summary: "Give a programme to one person in the group: seen by them and a child's guardians",
    tags: TAGS,
    access: { permission: "group.person_programmes.write", resource: "group" },
    request: { params: GroupParamsSchema, body: GivePersonProgrammeSchema },
    response: GivenProgrammeSchema,
    status: 200,
  })
  async givePerson(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() { personId, ...body }: GivePersonProgrammeInput,
  ): Promise<GivenProgramme> {
    const group = resourceOf(authz, "group");
    const service = this.given;
    // Somebody the caller does not see is not there to be written to.
    const seen = await this.names.inClub(authz, group.clubId, [personId], group);
    if (!seen.has(personId)) throw new DomainError("given_programme_people");
    const context = tenantContext(authz, group.clubId);
    return this.asLeader(authz, await service.give(context, group, personId, body));
  }

  // --- One of them, for everybody who opens it -----------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "given-programmes/:givenProgrammeId",
    summary: "A programme that a leader gave: for whom it is, a child's guardians and its leaders",
    tags: TAGS,
    access: { permission: "given_programme.read", resource: "given_programme" },
    request: { params: GivenProgrammeParamsSchema },
    response: GivenProgrammeSchema,
  })
  get(@CurrentAuthorization() authz: RequestAuthorization): Promise<GivenProgramme> {
    return this.view(authz, resourceOf(authz, "given_programme"));
  }

  @Endpoint({
    method: "PUT",
    path: "given-programmes/:givenProgrammeId",
    summary: "Change a programme I gave; what people have added stays as it is",
    tags: TAGS,
    access: { permission: "given_programme.change", resource: "given_programme" },
    request: { params: GivenProgrammeParamsSchema, body: UpdateGivenProgrammeSchema },
    response: GivenProgrammeSchema,
  })
  async change(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: UpdateGivenProgrammeInput,
  ): Promise<GivenProgramme> {
    const programme = resourceOf(authz, "given_programme");
    await this.given.change(tenantContext(authz, programme.clubId), programme.id, body);
    return this.view(authz, programme);
  }

  @Endpoint({
    method: "DELETE",
    path: "given-programmes/:givenProgrammeId",
    summary: "Take a programme back, with its pictures and films for everybody; added texts stay",
    tags: TAGS,
    access: { permission: "given_programme.take_back", resource: "given_programme" },
    request: { params: GivenProgrammeParamsSchema },
    response: z.null(),
    status: 204,
  })
  async takeBack(@CurrentAuthorization() authz: RequestAuthorization): Promise<null> {
    const { id, clubId, facts } = resourceOf(authz, "given_programme");
    await this.given.takeBack(tenantContext(authz, clubId), id, facts.toOne);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "given-programmes/:givenProgrammeId/add",
    summary: "Add it to my (or my child's) programmes, or take the leader's change into the copy",
    tags: TAGS,
    access: { permission: "given_programme.read", resource: "given_programme" },
    request: { params: GivenProgrammeParamsSchema, body: AddGivenProgrammeSchema },
    response: TrainingProgrammeSchema,
    status: 200,
  })
  async add(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: AddGivenProgrammeInput,
  ): Promise<TrainingProgramme> {
    const programme = resourceOf(authz, "given_programme");
    const copyId = await this.given.add(authz.context, programme.id, body);
    const copy = await this.programmes.mine(authz.context, copyId, body.personId);
    return withOriginName(this.names, authz, copy);
  }

  @Endpoint({
    method: "POST",
    path: "given-programmes/:givenProgrammeId/put-aside",
    summary: "Not now, for me or my child; no leader is told",
    tags: TAGS,
    access: { permission: "given_programme.read", resource: "given_programme" },
    request: { params: GivenProgrammeParamsSchema, query: TrainingSubjectQuerySchema },
    response: z.null(),
    status: 204,
  })
  async putAside(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: TrainingSubjectQuery,
  ): Promise<null> {
    const { id } = resourceOf(authz, "given_programme");
    await this.given.putAside(authz.context, id, query.personId);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "me/training/given-programmes",
    summary: "Programmes from leaders that I (or my child) have got and not added",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: TrainingSubjectQuerySchema },
    response: MyGivenProgrammesSchema,
  })
  async mine(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: TrainingSubjectQuery,
  ): Promise<MyGivenProgrammes> {
    const { subject, items } = await this.given.mine(authz.context, query.personId);
    const nameOf = await this.names.inClubs(
      authz,
      items.map((g) => ({ clubId: g.clubId, personIds: [g.authorId] })),
    );
    return {
      personId: subject.personId,
      items: items.map((g) => ({
        ...toHead(g, nameOf(g.clubId, g.authorId)),
        state: stateOf(g, subject.personId),
        canAnswer: g.forPersonId === null ? subject.rights.manage : subject.rights.consent,
      })),
    };
  }

  // ---------------------------------------------------------------------------------------------------

  private async page(
    authz: RequestAuthorization,
    query: PageQuery,
    toOnes: boolean,
  ): Promise<GivenProgrammePage> {
    const group = resourceOf(authz, "group");
    const context = tenantContext(authz, group.clubId);
    const { on, items, nextCursor } = await this.given.list(context, group, toOnes, query);
    const people = await this.names.inClub(
      authz,
      group.clubId,
      items.flatMap((g) => [g.authorId, ...(g.forPersonId ? [g.forPersonId] : [])]),
      group,
    );
    const leads = leadsTeam(authz.actor, group);
    return {
      canGive: toOnes ? on : leads,
      items: items.map((g) => ({
        ...toHead(g, people.get(g.authorId) ?? null),
        ...addedOf(g),
        person: g.forPersonId ? (people.get(g.forPersonId) ?? null) : null,
        canChange: g.isAuthor && (toOnes || leads),
        canTakeBack: toOnes || leads,
      })),
      nextCursor,
    };
  }

  /** Just given: its giver leads the team, or may write for one person. */
  private async asLeader(authz: RequestAuthorization, id: string): Promise<GivenProgramme> {
    return this.show(authz, id, [], { canChange: true, canTakeBack: true });
  }

  private view(
    authz: RequestAuthorization,
    programme: GivenProgrammeResource,
  ): Promise<GivenProgramme> {
    return this.show(authz, programme.id, givenPeople(authz.actor, programme), {
      canChange: changesGivenProgramme(authz.actor, programme),
      canTakeBack: takesBackGivenProgramme(authz.actor, programme),
    });
  }

  private async show(
    authz: RequestAuthorization,
    id: string,
    mine: ReturnType<typeof givenPeople>,
    may: { canChange: boolean; canTakeBack: boolean },
  ): Promise<GivenProgramme> {
    const g = await this.given.whole(authz.context, id);
    const toOne = g.forPersonId !== null;
    // Only its writer is told whom it is for; the person and the guardians know.
    const person = toOne && g.isAuthor ? g.forPersonId : null;
    const people = await this.names.inClub(authz, g.clubId, [
      g.authorId,
      ...(person ? [person] : []),
    ]);
    return {
      ...toHead(g, people.get(g.authorId) ?? null),
      ...addedOf(g),
      ...may,
      person: person ? (people.get(person) ?? null) : null,
      content: g.content,
      media: g.media,
      people: mine.map(({ personId, rights }) => {
        const answer = g.answers.find((a) => a.personId === personId);
        return {
          personId,
          state: answer?.answer ?? "new",
          canAnswer: toOne ? rights.consent : rights.manage,
          programmeId: answer?.programmeId ?? null,
          newer: (answer?.revision ?? g.revision) < g.revision,
        };
      }),
      textVersion: toOne ? PERSON_PROGRAMME_TEXT_VERSION : null,
      canReport: !g.isAuthor,
    };
  }

  /** The service while the tool is on; else its addresses do not exist. */
  private get given(): GivenProgrammesService {
    if (!this.service.switchedOn) throw new DomainError("not_found");
    return this.service;
  }
}
