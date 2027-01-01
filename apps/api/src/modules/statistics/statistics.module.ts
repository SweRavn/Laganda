// SPDX-License-Identifier: AGPL-3.0-only
import type { InstallationFeatures } from "@laganda/server-kit/features";
import { Inject, Module, type OnApplicationShutdown, type OnModuleInit } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { FEATURES } from "../../platform/infra/features.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { StatisticsController, UseController } from "./statistics.controller.ts";
import { StatisticsService } from "./statistics.service.ts";

@Module({
  imports: [AuthorizationModule],
  controllers: [StatisticsController, UseController],
  providers: [
    {
      provide: StatisticsService,
      inject: [DATABASE, FEATURES],
      useFactory: (db: OptionalDatabase, features: InstallationFeatures) =>
        new StatisticsService(requireDatabase(db), () => features.isOn("use_statistics")),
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
