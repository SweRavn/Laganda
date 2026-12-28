// SPDX-License-Identifier: AGPL-3.0-only
// Where the money goes in the club (D.2, ADR 0083): the figures for every
// member, or for the board only when the club has chosen so (then a member's
// answer says that and nothing else), the club's choices, and a preview of
// another way to divide the shared costs. The `finance` feature. Totals
// only: no answer has a person, an account or a kind of cost in it.

import {
  ClubParamsSchema,
  type MoneyFlow,
  type MoneyFlowPreviewQuery,
  MoneyFlowPreviewQuerySchema,
  type MoneyFlowQuery,
  MoneyFlowQuerySchema,
  MoneyFlowSchema,
  type MoneyFlowSettings,
  MoneyFlowSettingsSchema,
  type PutMoneyFlowSettingsInput,
  PutMoneyFlowSettingsSchema,
} from "@laganda/shared";
import { Body, Controller, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  permits,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { RequiresEntitlement } from "../entitlements/index.ts";
import { MoneyFlowService } from "./money-flow.service.ts";

const TAGS = ["money-flow"];
const READ_SETTINGS = { permission: "club.budget.read", resource: "club" } as const;
const MANAGE = { permission: "club.budget.manage", resource: "club" } as const;

const contextOf = (authz: RequestAuthorization) =>
  tenantContext(authz, resourceOf(authz, "club").clubId);

@Controller("clubs/:clubId")
export class MoneyFlowController {
  private readonly moneyFlow: MoneyFlowService;

  constructor(moneyFlow: MoneyFlowService) {
    this.moneyFlow = moneyFlow;
  }

  @Endpoint({
    method: "GET",
    path: "money-flow",
    summary:
      "What each section, team and training group brought in and cost in a finished year: totals only, small groups together; no figures when the club shows them to its board only",
    tags: TAGS,
    access: { permission: "club.money_flow.read", resource: "club" },
    request: { params: ClubParamsSchema, query: MoneyFlowQuerySchema },
    response: MoneyFlowSchema,
  })
  @RequiresEntitlement("finance")
  read(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: MoneyFlowQuery,
  ): Promise<MoneyFlow> {
    const club = resourceOf(authz, "club");
    const viewer = {
      readsBudget: permits(authz.actor, "club.budget.read", club),
      canManage: permits(authz.actor, "club.budget.manage", club),
    };
    return this.moneyFlow.read(contextOf(authz), viewer, query);
  }

  @Endpoint({
    method: "GET",
    path: "money-flow/settings",
    summary: "Who sees where the money goes, how shared costs are divided, and the board's comment",
    tags: TAGS,
    access: READ_SETTINGS,
    request: { params: ClubParamsSchema },
    response: MoneyFlowSettingsSchema,
  })
  @RequiresEntitlement("finance")
  settings(@CurrentAuthorization() authz: RequestAuthorization): Promise<MoneyFlowSettings> {
    return this.moneyFlow.settings(contextOf(authz));
  }

  @Endpoint({
    method: "PUT",
    path: "money-flow/settings",
    summary: "Change who sees where the money goes, the way to divide shared costs, or the comment",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema, body: PutMoneyFlowSettingsSchema },
    response: MoneyFlowSettingsSchema,
  })
  @RequiresEntitlement("finance")
  saveSettings(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: PutMoneyFlowSettingsInput,
  ): Promise<MoneyFlowSettings> {
    return this.moneyFlow.saveSettings(contextOf(authz), body);
  }

  @Endpoint({
    method: "GET",
    path: "money-flow/preview",
    summary: "The figures with another way of dividing the shared costs; nothing is saved",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema, query: MoneyFlowPreviewQuerySchema },
    response: MoneyFlowSchema,
  })
  @RequiresEntitlement("finance")
  preview(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: MoneyFlowPreviewQuery,
  ): Promise<MoneyFlow> {
    return this.moneyFlow.preview(contextOf(authz), query);
  }
}
