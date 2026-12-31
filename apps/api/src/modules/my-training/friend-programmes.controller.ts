// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes between friends (P3.38 part C): what one gives, what one
// is given, and what one does with it. A guardian of somebody aged 13–17 reads
// both, and reports what the child got. Every address answers 404 while
// FEATURE_TRAINING_FRIENDS is off.
import {
  type AddFriendProgrammeInput,
  AddFriendProgrammeSchema,
  type FriendProgramme,
  type FriendProgrammeOffers,
  FriendProgrammeOffersSchema,
  FriendProgrammeParamsSchema,
  FriendProgrammeSchema,
  type GivenToFriend,
  type GivenToFriendPage,
  GivenToFriendPageSchema,
  type GivenToFriends,
  GivenToFriendSchema,
  type GivenToFriendsQuery,
  GivenToFriendsQuerySchema,
  GivenToFriendsSchema,
  type GiveToFriendsInput,
  GiveToFriendsSchema,
  type ReportFriendProgrammeInput,
  ReportFriendProgrammeSchema,
  type TrainingProgramme,
  TrainingProgrammeParamsSchema,
  TrainingProgrammeSchema,
  type TrainingSubjectQuery,
  TrainingSubjectQuerySchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Header, Query } from "@nestjs/common";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  friendProgrammeRights,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  trainingRights,
} from "../authorization/index.ts";
import { PeopleService } from "../people/index.ts";
import { FriendProgrammesService } from "./friend-programmes.service.ts";
import { TrainingNames } from "./training-names.ts";
import { withOriginName } from "./training-programmes.controller.ts";
import { TrainingProgrammesService } from "./training-programmes.service.ts";

const TAGS = ["my-training"];
const NO_STORE = ["Cache-Control", "no-store"] as const;
const RESOURCE = "friend_programme" as const;
const ANSWER = { permission: "friend_programme.answer", resource: RESOURCE } as const;
const CHANGE = { permission: "friend_programme.change", resource: RESOURCE } as const;

@Controller()
export class FriendProgrammesController {
  private readonly service: FriendProgrammesService;
  private readonly programmes: TrainingProgrammesService;
  private readonly names: TrainingNames;

  constructor(
    friends: FriendProgrammesService,
    programmes: TrainingProgrammesService,
    people: PeopleService,
    presenter: PersonPresenter,
  ) {
    this.service = friends;
    this.programmes = programmes;
    this.names = new TrainingNames(people, presenter);
  }

  // --- What one gives ----------------------------------------------------------------------------

  @Endpoint({
    method: "POST",
    path: "me/training-programmes/:trainingProgrammeId/friends",
    summary: "Give a programme I wrote to friends (the same clientId again: nobody gets it twice)",
    tags: TAGS,
    access: { permission: "training_programme.manage", resource: "training_programme" },
    request: { params: TrainingProgrammeParamsSchema, body: GiveToFriendsSchema },
    response: GivenToFriendsSchema,
    status: 200,
  })
  @Header(...NO_STORE)
  give(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: GiveToFriendsInput,
  ): Promise<GivenToFriends> {
    return this.friends.give(authz.context, resourceOf(authz, "training_programme").id, body);
  }

  @Endpoint({
    method: "GET",
    path: "me/training/friend-programmes/given",
    summary: "What I (or my child) have given friends; never what they did with it",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: GivenToFriendsQuerySchema },
    response: GivenToFriendPageSchema,
  })
  @Header(...NO_STORE)
  given(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: GivenToFriendsQuery,
  ): Promise<GivenToFriendPage> {
    return this.friends.given(authz.context, query);
  }

  @Endpoint({
    method: "POST",
    path: "friend-programmes/:friendProgrammeId/newest",
    summary: "Give the programme as it is now; a copy that was added stays as it is",
    tags: TAGS,
    access: CHANGE,
    request: { params: FriendProgrammeParamsSchema },
    response: GivenToFriendSchema,
    status: 200,
  })
  @Header(...NO_STORE)
  newest(@CurrentAuthorization() authz: RequestAuthorization): Promise<GivenToFriend> {
    return this.friends.giveNewest(authz.context, resourceOf(authz, RESOURCE).id);
  }

  @Endpoint({
    method: "DELETE",
    path: "friend-programmes/:friendProgrammeId",
    summary: "Take it back: a copy that was added keeps its text, without pictures and films",
    tags: TAGS,
    access: CHANGE,
    request: { params: FriendProgrammeParamsSchema },
    response: z.null(),
    status: 204,
  })
  async takeBack(@CurrentAuthorization() authz: RequestAuthorization): Promise<null> {
    await this.friends.takeBack(authz.context, resourceOf(authz, RESOURCE).id);
    return null;
  }

  // --- What one is given ---------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "me/training/friend-programmes",
    summary: "What friends have given me (or my child) that is not added",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: TrainingSubjectQuerySchema },
    response: FriendProgrammeOffersSchema,
  })
  @Header(...NO_STORE)
  offers(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: TrainingSubjectQuery,
  ): Promise<FriendProgrammeOffers> {
    return this.friends.offers(authz.context, query.personId);
  }

  @Endpoint({
    method: "GET",
    path: "friend-programmes/:friendProgrammeId",
    summary: "One programme between friends, for the two and the guardians of a child aged 13–17",
    tags: TAGS,
    access: { permission: "friend_programme.read", resource: RESOURCE },
    request: { params: FriendProgrammeParamsSchema },
    response: FriendProgrammeSchema,
  })
  @Header(...NO_STORE)
  one(@CurrentAuthorization() authz: RequestAuthorization): Promise<FriendProgramme> {
    const resource = resourceOf(authz, RESOURCE);
    const { reads, ...rights } = friendProgrammeRights(authz.actor, resource);
    if (!reads) throw new DomainError("not_found");
    return this.friends.one(authz.context, resource.id, { reads, ...rights });
  }

  @Endpoint({
    method: "POST",
    path: "friend-programmes/:friendProgrammeId/add",
    summary: "Add it to my programmes, or take its newer version into the copy I have",
    tags: TAGS,
    access: ANSWER,
    request: { params: FriendProgrammeParamsSchema, body: AddFriendProgrammeSchema },
    response: TrainingProgrammeSchema,
    status: 200,
  })
  @Header(...NO_STORE)
  async add(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: AddFriendProgrammeInput,
  ): Promise<TrainingProgramme> {
    const { id, friend } = resourceOf(authz, RESOURCE);
    const copyId = await this.friends.add(authz.context, id, body.revision);
    const rights = trainingRights({ self: true, guardian: false, age: friend.age });
    const access = { rights, age: friend.age };
    const copy = await this.programmes.get(authz.context, copyId, access);
    return withOriginName(this.names, authz, copy);
  }

  @Endpoint({
    method: "POST",
    path: "friend-programmes/:friendProgrammeId/put-aside",
    summary: "Not now: it can be added until it goes, and whoever gave it is not told",
    tags: TAGS,
    access: ANSWER,
    request: { params: FriendProgrammeParamsSchema },
    response: z.null(),
    status: 204,
  })
  async putAside(@CurrentAuthorization() authz: RequestAuthorization): Promise<null> {
    await this.friends.putAside(authz.context, resourceOf(authz, RESOURCE).id);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "friend-programmes/:friendProgrammeId/report",
    summary: "Report what a friend gave me (or my child): hidden at once, a copy too",
    tags: TAGS,
    access: { permission: "friend_programme.report", resource: RESOURCE },
    request: { params: FriendProgrammeParamsSchema, body: ReportFriendProgrammeSchema },
    response: z.null(),
    status: 204,
  })
  async report(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: ReportFriendProgrammeInput,
  ): Promise<null> {
    const { id, friend } = resourceOf(authz, RESOURCE);
    await this.friends.report(authz.context, id, friend.personId, body);
    return null;
  }

  /** The service while the function is on; else its addresses do not exist. */
  private get friends(): FriendProgrammesService {
    if (!this.service.switchedOn) throw new DomainError("not_found");
    return this.service;
  }
}
