// SPDX-License-Identifier: AGPL-3.0-only
import type { Logger } from "@laganda/server-kit";
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { APP_LOGGER } from "../../platform/logging/app-logger.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { EntitlementsModule, EntitlementsService } from "../entitlements/index.ts";
import { PluginsModule, PluginsService } from "../plugins/index.ts";
import { IntegrationsController } from "./integrations.controller.ts";
import { IntegrationsService } from "./integrations.service.ts";

@Module({
  imports: [AuthorizationModule, EntitlementsModule, PluginsModule],
  controllers: [IntegrationsController],
  providers: [
    {
      provide: IntegrationsService,
      inject: [DATABASE, PluginsService, EntitlementsService, API_CONFIG, APP_LOGGER],
      useFactory: (
        db: OptionalDatabase,
        plugins: PluginsService,
        entitlements: EntitlementsService,
        config: ApiConfig,
        logger: Logger,
      ) =>
        new IntegrationsService(requireDatabase(db), {
          plugins,
          entitlements,
          publicApiUrl: config.PUBLIC_API_URL,
          logger,
        }),
    },
  ],
  exports: [IntegrationsService],
})
export class IntegrationsModule {}
