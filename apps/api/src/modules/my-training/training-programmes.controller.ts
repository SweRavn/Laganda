// SPDX-License-Identifier: AGPL-3.0-only
// One's own training programmes (P3.38 part A, ADR 0100), with their pictures
// and films. Every address answers 404 while FEATURE_MY_TRAINING is off.
import {
  type AddTrainingMediaInput,
  AddTrainingMediaSchema,
  type AddTrainingProgrammeInput,
  AddTrainingProgrammeSchema,
  type TrainingMedia,
  TrainingMediaParamsSchema,
  TrainingMediaSchema,
  type TrainingMediaUpload,
  TrainingMediaUploadSchema,
  type TrainingProgramme,
  TrainingProgrammeParamsSchema,
  type TrainingProgrammes,
  TrainingProgrammeSchema,
  TrainingProgrammesSchema,
  type TrainingSubjectQuery,
  TrainingSubjectQuerySchema,
  type UpdateTrainingProgrammeInput,
  UpdateTrainingProgrammeSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Query } from "@nestjs/common";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  type RequestAuthorization,
  resourceOf,
  workoutRights,
} from "../authorization/index.ts";
import { type ProgrammeAccess, TrainingProgrammesService } from "./training-programmes.service.ts";

const TAGS = ["my-training"];

@Controller("me")
export class TrainingProgrammesController {
  private readonly service: TrainingProgrammesService;

  constructor(service: TrainingProgrammesService) {
    this.service = service;
  }

  @Endpoint({
    method: "GET",
    path: "training-programmes",
    summary: "My (or my child's) own training programmes",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: TrainingSubjectQuerySchema },
    response: TrainingProgrammesSchema,
  })
  list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: TrainingSubjectQuery,
  ): Promise<TrainingProgrammes> {
    return this.programmes.list(authz.context, query.personId);
  }

  @Endpoint({
    method: "POST",
    path: "training-programmes",
    summary: "Save a new programme (the same clientId again: the programme already saved)",
    tags: TAGS,
    access: { authenticated: true },
    request: { body: AddTrainingProgrammeSchema },
    response: TrainingProgrammeSchema,
    status: 200,
  })
  add(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: AddTrainingProgrammeInput,
  ): Promise<TrainingProgramme> {
    return this.programmes.add(authz.context, body);
  }

  @Endpoint({
    method: "GET",
    path: "training-programmes/:trainingProgrammeId",
    summary: "One programme with its pictures and films",
    tags: TAGS,
    access: { permission: "training_programme.read", resource: "training_programme" },
    request: { params: TrainingProgrammeParamsSchema },
    response: TrainingProgrammeSchema,
  })
  get(@CurrentAuthorization() authz: RequestAuthorization): Promise<TrainingProgramme> {
    const { id, access } = this.accessOf(authz);
    return this.programmes.get(authz.context, id, access);
  }

  @Endpoint({
    method: "PUT",
    path: "training-programmes/:trainingProgrammeId",
    summary: "Save the programme as it is to be (what is taken out of it is deleted)",
    tags: TAGS,
    access: { permission: "training_programme.manage", resource: "training_programme" },
    request: { params: TrainingProgrammeParamsSchema, body: UpdateTrainingProgrammeSchema },
    response: TrainingProgrammeSchema,
  })
  update(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: UpdateTrainingProgrammeInput,
  ): Promise<TrainingProgramme> {
    const { id, access } = this.accessOf(authz);
    return this.programmes.update(authz.context, id, body, access);
  }

  @Endpoint({
    method: "DELETE",
    path: "training-programmes/:trainingProgrammeId",
    summary: "Delete a programme with its pictures and films; the workouts stay",
    tags: TAGS,
    access: { permission: "training_programme.manage", resource: "training_programme" },
    request: { params: TrainingProgrammeParamsSchema },
    response: z.null(),
    status: 204,
  })
  async remove(@CurrentAuthorization() authz: RequestAuthorization): Promise<null> {
    await this.programmes.remove(authz.context, this.accessOf(authz).id);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "training-media",
    summary: "Add a picture or film for a programme: an address to send it to",
    tags: TAGS,
    access: { authenticated: true },
    request: { body: AddTrainingMediaSchema },
    response: TrainingMediaUploadSchema,
    status: 200,
  })
  addMedia(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: AddTrainingMediaInput,
  ): Promise<TrainingMediaUpload> {
    return this.programmes.addMedia(authz.context, body);
  }

  @Endpoint({
    method: "POST",
    path: "training-media/:trainingMediaId/sent",
    summary: "The picture or film is sent: it is looked at, and then shown",
    tags: TAGS,
    access: { permission: "training_media.manage", resource: "training_programme" },
    request: { params: TrainingMediaParamsSchema },
    response: TrainingMediaSchema,
    status: 200,
  })
  mediaSent(@CurrentAuthorization() authz: RequestAuthorization): Promise<TrainingMedia> {
    return this.programmes.mediaSent(authz.context, this.accessOf(authz).id);
  }

  @Endpoint({
    method: "GET",
    path: "training-media/:trainingMediaId",
    summary: "One picture or film, with new addresses to look at it by",
    tags: TAGS,
    access: { permission: "training_programme.read", resource: "training_programme" },
    request: { params: TrainingMediaParamsSchema },
    response: TrainingMediaSchema,
  })
  media(@CurrentAuthorization() authz: RequestAuthorization): Promise<TrainingMedia> {
    return this.programmes.media(authz.context, this.accessOf(authz).id);
  }

  private accessOf(authz: RequestAuthorization): { id: string; access: ProgrammeAccess } {
    const resource = resourceOf(authz, "training_programme");
    const rights = workoutRights(authz.actor, resource);
    return { id: resource.id, access: { rights, age: resource.age } };
  }

  /** The service while the tool is on; else its addresses do not exist. */
  private get programmes(): TrainingProgrammesService {
    if (!this.service.switchedOn) throw new DomainError("not_found");
    return this.service;
  }
}
