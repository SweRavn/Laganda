// SPDX-License-Identifier: AGPL-3.0-only
// The statistics page of the console (P3.48), for operators with
// `maintenance`, and what the web and the app count for it (part B), from
// anybody who is logged in.
import {
  CLIENT_PLATFORM_HEADER,
  type CountUseInput,
  CountUseSchema,
  type OpsStatistics,
  type OpsStatisticsQuery,
  OpsStatisticsQuerySchema,
  OpsStatisticsSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Headers, Query } from "@nestjs/common";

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
      'The server\'s load, memory, disk and data over time; clubs, people and logins per day; requests by platform; functions opened and repeated presses. Numbers under five are given as "few"',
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

/**
 * Per account. The app sends about once a minute, the web for each page that is
 * left; a person who opens more pages than this in a minute is not counted
 * further, and nobody can add more than 30 times what one call may hold.
 */
const USE_LIMIT = { max: 30, timeWindowMs: 60_000 };

@Controller()
export class UseController {
  private readonly statistics: StatisticsService;

  constructor(statistics: StatisticsService) {
    this.statistics = statistics;
  }

  @Endpoint({
    method: "POST",
    path: "statistics/use",
    summary:
      "Count functions opened and repeated presses, as sums. Who sends it is neither stored nor logged; while the function is off (`useStatistics` in /me) nothing is counted",
    tags: ["statistics"],
    access: { authenticated: true },
    request: { body: CountUseSchema },
    response: z.null(),
    status: 204,
    rateLimit: USE_LIMIT,
  })
  count(
    @Headers(CLIENT_PLATFORM_HEADER) platform: string | undefined,
    @Body() use: CountUseInput,
  ): null {
    this.statistics.countUse(platform, use);
    return null;
  }
}
