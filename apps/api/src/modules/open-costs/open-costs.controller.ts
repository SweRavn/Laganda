// SPDX-License-Identifier: AGPL-3.0-only
// What running the installation costs (D.1 part A), for operators with
// `billing` and a second factor; also with BILLING_ENABLED=false.
import {
  CostEntryMonthParamsSchema,
  CostEntryParamsSchema,
  type CreateCostEntryInput,
  CreateCostEntrySchema,
  OkSchema,
  type OpenCosts,
  type OpenCostsQuery,
  OpenCostsQuerySchema,
  OpenCostsSchema,
  type PutCostMonthInput,
  PutCostMonthSchema,
  type UpdateCostEntryInput,
  UpdateCostEntrySchema,
  type UpdateCostSettingsInput,
  UpdateCostSettingsSchema,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  operatorActor,
  type RequestAuthorization,
} from "../authorization/index.ts";
import { OpenCostsService } from "./open-costs.service.ts";

const TAGS = ["ops"];
const ACCESS = { permission: "ops.costs.manage", resource: "platform" } as const;
const OK = { ok: true } as const;

@Controller()
export class OpenCostsController {
  private readonly costs: OpenCostsService;

  constructor(costs: OpenCostsService) {
    this.costs = costs;
  }

  @Endpoint({
    method: "GET",
    path: "ops/costs",
    summary: "What running the installation costs, month by month, and how long the money lasts",
    tags: TAGS,
    access: ACCESS,
    request: { query: OpenCostsQuerySchema },
    response: OpenCostsSchema,
  })
  read(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: OpenCostsQuery,
  ): Promise<OpenCosts> {
    return this.costs.read(operatorActor(authz.context), query);
  }

  @Endpoint({
    method: "POST",
    path: "ops/costs/entries",
    summary: "Write down money paid in, or a cost, once or every month from this one",
    tags: TAGS,
    access: ACCESS,
    request: { body: CreateCostEntrySchema },
    response: OkSchema,
    status: 201,
  })
  async create(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreateCostEntryInput,
  ) {
    await this.costs.create(operatorActor(authz.context), body);
    return OK;
  }

  @Endpoint({
    method: "PATCH",
    path: "ops/costs/entries/:entryId",
    summary: "Change what does not repeat, or the last month of what does",
    tags: TAGS,
    access: ACCESS,
    request: { params: CostEntryParamsSchema, body: UpdateCostEntrySchema },
    response: OkSchema,
  })
  async update(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("entryId") entryId: string,
    @Body() body: UpdateCostEntryInput,
  ) {
    await this.costs.update(operatorActor(authz.context), entryId, body);
    return OK;
  }

  @Endpoint({
    method: "PUT",
    path: "ops/costs/entries/:entryId/months/:month",
    summary: "Confirm or correct one month of a cost that repeats",
    tags: TAGS,
    access: ACCESS,
    request: { params: CostEntryMonthParamsSchema, body: PutCostMonthSchema },
    response: OkSchema,
  })
  async putMonth(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("entryId") entryId: string,
    @Param("month") month: string,
    @Body() body: PutCostMonthInput,
  ) {
    await this.costs.putMonth(operatorActor(authz.context), entryId, month, body);
    return OK;
  }

  @Endpoint({
    method: "DELETE",
    path: "ops/costs/entries/:entryId",
    summary: "Remove an entry; a month of a cost that repeats is expected again",
    tags: TAGS,
    access: ACCESS,
    request: { params: CostEntryParamsSchema },
    response: OkSchema,
  })
  async remove(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("entryId") entryId: string,
  ) {
    await this.costs.remove(operatorActor(authz.context), entryId);
    return OK;
  }

  @Endpoint({
    method: "PUT",
    path: "ops/costs/settings",
    summary: "When to warn, the limit, and the account's currency",
    tags: TAGS,
    access: ACCESS,
    request: { body: UpdateCostSettingsSchema },
    response: OkSchema,
  })
  async updateSettings(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: UpdateCostSettingsInput,
  ) {
    await this.costs.updateSettings(operatorActor(authz.context), body);
    return OK;
  }
}
