// SPDX-License-Identifier: AGPL-3.0-only
// "Min utveckling över tid" (P3.38 part D): the choice, and one's own figures
// over time. No address takes a person's ID. Every address answers 404 while
// FEATURE_MY_TRAINING is off, and to whoever is under 16 or has not turned it on.
import {
  DevelopmentFormParamsSchema,
  type ExerciseDevelopment,
  ExerciseDevelopmentSchema,
  ExerciseParamsSchema,
  type FormDevelopment,
  FormDevelopmentSchema,
  type PutTrainingDevelopmentInput,
  PutTrainingDevelopmentSchema,
  type TrainingDevelopment,
  TrainingDevelopmentSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Header, Param } from "@nestjs/common";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import { CurrentAuthorization, type RequestAuthorization } from "../authorization/index.ts";
import { TrainingDevelopmentService } from "./training-development.service.ts";

const TAGS = ["my-training"];
/** Worked out for this answer, and kept nowhere on the way. */
const NO_STORE = ["Cache-Control", "no-store"] as const;

@Controller("me")
export class TrainingDevelopmentController {
  private readonly service: TrainingDevelopmentService;

  constructor(service: TrainingDevelopmentService) {
    this.service = service;
  }

  @Endpoint({
    method: "GET",
    path: "training/development",
    summary: "Whether I see my own figures over time, and for which forms (from 16)",
    tags: TAGS,
    access: { authenticated: true },
    response: TrainingDevelopmentSchema,
  })
  @Header(...NO_STORE)
  get(@CurrentAuthorization() authz: RequestAuthorization): Promise<TrainingDevelopment> {
    return this.development.get(authz.context);
  }

  @Endpoint({
    method: "PUT",
    path: "training/development",
    summary: "Turn my own figures over time on, agreeing to the text that was shown",
    tags: TAGS,
    access: { authenticated: true },
    request: { body: PutTrainingDevelopmentSchema },
    response: z.null(),
    status: 204,
  })
  async turnOn(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: PutTrainingDevelopmentInput,
  ): Promise<null> {
    await this.development.turnOn(authz.context, body.textVersion);
    return null;
  }

  @Endpoint({
    method: "DELETE",
    path: "training/development",
    summary:
      "Turn my own figures over time off: the choice is deleted, the workouts are not touched",
    tags: TAGS,
    access: { authenticated: true },
    response: z.null(),
    status: 204,
  })
  async turnOff(@CurrentAuthorization() authz: RequestAuthorization): Promise<null> {
    await this.development.turnOff(authz.context);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "training/development/:form",
    summary: "My longest distance, shortest times and two years month by month in one form",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: DevelopmentFormParamsSchema },
    response: FormDevelopmentSchema,
  })
  @Header(...NO_STORE)
  form(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof DevelopmentFormParamsSchema>,
  ): Promise<FormDevelopment> {
    return this.development.form(authz.context, params.form);
  }

  @Endpoint({
    method: "GET",
    path: "exercises/:exerciseId/development",
    summary: "My heaviest set of one exercise, and the most times with each weight",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: ExerciseParamsSchema },
    response: ExerciseDevelopmentSchema,
  })
  @Header(...NO_STORE)
  exercise(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ExerciseParamsSchema>,
  ): Promise<ExerciseDevelopment> {
    return this.development.exercise(authz.context, params.exerciseId);
  }

  /** The service while the tool is on; else its addresses do not exist. */
  private get development(): TrainingDevelopmentService {
    if (!this.service.switchedOn) throw new DomainError("not_found");
    return this.service;
  }
}
