// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ServerMaintenanceService } from "./server-maintenance.service.ts";
import { ServerUpdatesController } from "./server-updates.controller.ts";
import { ServerUpdatesService } from "./server-updates.service.ts";

@Module({
  imports: [AuthorizationModule],
  controllers: [ServerUpdatesController],
  providers: [
    {
      provide: ServerUpdatesService,
      inject: [DATABASE, API_CONFIG],
      useFactory: (db: OptionalDatabase, config: ApiConfig) =>
        new ServerUpdatesService(requireDatabase(db), {
          version: config.APP_VERSION,
          commit: config.GIT_COMMIT,
          testServer: config.TEST_SERVER,
        }),
    },
    {
      provide: ServerMaintenanceService,
      inject: [DATABASE],
      useFactory: (db: OptionalDatabase) => new ServerMaintenanceService(requireDatabase(db)),
    },
  ],
})
export class ServerUpdatesModule {}
