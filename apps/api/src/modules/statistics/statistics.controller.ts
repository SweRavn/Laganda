// SPDX-License-Identifier: AGPL-3.0-only
// The statistics page of the console (P3.48 part A), for operators with
// `maintenance`.
import {
  type OpsStatistics,
  type OpsStatisticsQuery,
  OpsStatisticsQuerySchema,
  OpsStatisticsSchema,
} from "@laganda/shared";
import { Controller, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  operatorActor,
  type RequestAuthorization,
} from "../authorization/index.ts";
import { StatisticsService } from "./statistics.service.ts";

@Controller()
export class StatisticsController {
  private readonly statistics: StatisticsService;

  constructor(statistics: StatisticsService) {
    this.statistics = statistics;
  }

  @Endpoint({
    method: "GET",
    path: "ops/statistics",
    summary:
      'The server\'s load, memory, disk and data over time; clubs, people and logins per day; requests by platform. Numbers under five are given as "few"',
    tags: ["ops"],
    access: { permission: "ops.maintenance.read", resource: "platform" },
    request: { query: OpsStatisticsQuerySchema },
    response: OpsStatisticsSchema,
  })
  read(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: OpsStatisticsQuery,
  ): Promise<OpsStatistics> {
    return this.statistics.read(operatorActor(authz.context), query.period);
  }
}
