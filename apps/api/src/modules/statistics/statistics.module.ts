// SPDX-License-Identifier: AGPL-3.0-only
import { Inject, Module, type OnApplicationShutdown, type OnModuleInit } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { StatisticsController } from "./statistics.controller.ts";
import { StatisticsService } from "./statistics.service.ts";

@Module({
  imports: [AuthorizationModule],
  controllers: [StatisticsController],
  providers: [
    {
      provide: StatisticsService,
      inject: [DATABASE],
      useFactory: (db: OptionalDatabase) => new StatisticsService(requireDatabase(db)),
    },
  ],
})
export class StatisticsModule implements OnModuleInit, OnApplicationShutdown {
  private readonly statistics: StatisticsService;

  constructor(@Inject(StatisticsService) statistics: StatisticsService) {
    this.statistics = statistics;
  }

  onModuleInit(): void {
    this.statistics.start();
  }

  onApplicationShutdown(): Promise<void> {
    return this.statistics.stop();
  }
}
