// SPDX-License-Identifier: AGPL-3.0-only
// The installation's functions, on or off (P3.46, ADR 0107), for operators
// with `features`, a second factor and, for a change, a recent login.
import {
  type InstallationFeature,
  type OpsFeatureList,
  OpsFeatureListSchema,
  OpsFeatureParamsSchema,
  type SetOpsFeatureInput,
  SetOpsFeatureSchema,
} from "@laganda/shared";
import { Body, Controller, Param } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { OPERATOR_RECENT_LOGIN_MINUTES, RecentAuth } from "../../platform/http/recent-auth.ts";
import {
  CurrentAuthorization,
  operatorActor,
  type RequestAuthorization,
} from "../authorization/index.ts";
import { OpsFeaturesService } from "./ops-features.service.ts";

const TAGS = ["ops"];
const ACCESS = { permission: "ops.features.manage", resource: "platform" } as const;

@Controller()
export class OpsFeaturesController {
  private readonly features: OpsFeaturesService;

  constructor(features: OpsFeaturesService) {
    this.features = features;
  }

  @Endpoint({
    method: "GET",
    path: "ops/features",
    summary: "Which of the installation's functions are on, and what decides it",
    tags: TAGS,
    access: ACCESS,
    response: OpsFeatureListSchema,
  })
  list(@CurrentAuthorization() authz: RequestAuthorization): Promise<OpsFeatureList> {
    return this.features.list(operatorActor(authz.context));
  }

  @Endpoint({
    method: "PUT",
    path: "ops/features/:feature",
    summary: "Turn a function on or off, or let `.env` decide; nothing is deleted",
    tags: TAGS,
    access: ACCESS,
    request: { params: OpsFeatureParamsSchema, body: SetOpsFeatureSchema },
    response: OpsFeatureListSchema,
  })
  @RecentAuth(OPERATOR_RECENT_LOGIN_MINUTES)
  set(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("feature") feature: InstallationFeature,
    @Body() body: SetOpsFeatureInput,
  ): Promise<OpsFeatureList> {
    return this.features.set(operatorActor(authz.context), feature, body);
  }
}
