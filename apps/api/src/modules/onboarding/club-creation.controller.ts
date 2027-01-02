// SPDX-License-Identifier: AGPL-3.0-only
// Who may start a club (ADR 0018), for operators with `clubs`, a second
// factor and, for a change, a recent login.
import {
  type OpsClubCreation,
  OpsClubCreationSchema,
  type SetOpsClubCreationInput,
  SetOpsClubCreationSchema,
} from "@laganda/shared";
import { Body, Controller } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { OPERATOR_RECENT_LOGIN_MINUTES, RecentAuth } from "../../platform/http/recent-auth.ts";
import {
  CurrentAuthorization,
  operatorActor,
  type RequestAuthorization,
} from "../authorization/index.ts";
import { ClubCreationService } from "./club-creation.service.ts";

const ACCESS = { permission: "ops.club_creation.manage", resource: "platform" } as const;

@Controller()
export class ClubCreationController {
  private readonly clubCreation: ClubCreationService;

  constructor(clubCreation: ClubCreationService) {
    this.clubCreation = clubCreation;
  }

  @Endpoint({
    method: "GET",
    path: "ops/club-creation",
    summary: "Who may create clubs, and what decides it",
    tags: ["ops"],
    access: ACCESS,
    response: OpsClubCreationSchema,
  })
  read(@CurrentAuthorization() authz: RequestAuthorization): Promise<OpsClubCreation> {
    return this.clubCreation.read(operatorActor(authz.context));
  }

  @Endpoint({
    method: "PUT",
    path: "ops/club-creation",
    summary:
      "Choose who may create clubs, or let `.env` decide, and from what age; waiting requests stay",
    tags: ["ops"],
    access: ACCESS,
    request: { body: SetOpsClubCreationSchema },
    response: OpsClubCreationSchema,
  })
  @RecentAuth(OPERATOR_RECENT_LOGIN_MINUTES)
  set(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: SetOpsClubCreationInput,
  ): Promise<OpsClubCreation> {
    return this.clubCreation.set(operatorActor(authz.context), body);
  }
}
