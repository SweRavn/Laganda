// SPDX-License-Identifier: AGPL-3.0-only
import type { Logger } from "@laganda/server-kit";
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "../../platform/infra/object-storage.ts";
import { APP_LOGGER } from "../../platform/logging/app-logger.ts";
import { AccountingModule, AccountingService } from "../accounting/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { BudgetOutcomes, BudgetOutcomesModule } from "../budget-outcomes/index.ts";
import { EventsModule, EventsService } from "../events/index.ts";
import { PeopleModule } from "../people/index.ts";
import {
  PLUGIN_REGISTRY,
  PluginRegistry,
  PluginsModule,
  PluginsService,
} from "../plugins/index.ts";
import { PaymentsController } from "./payments.controller.ts";
import { EVENT_FEE_OUTCOMES } from "./payments.outcomes.ts";
import { PaymentsService } from "./payments.service.ts";

@Module({
  imports: [
    AuthorizationModule,
    PeopleModule,
    PluginsModule,
    AccountingModule,
    EventsModule,
    BudgetOutcomesModule,
  ],
  controllers: [PaymentsController],
  providers: [
    {
      provide: PaymentsService,
      inject: [
        DATABASE,
        API_CONFIG,
        PLUGIN_REGISTRY,
        PluginsService,
        AccountingService,
        EventsService,
        BudgetOutcomes,
        OBJECT_STORAGE,
        APP_LOGGER,
      ],
      useFactory: (
        db: OptionalDatabase,
        config: ApiConfig,
        registry: PluginRegistry,
        plugins: PluginsService,
        accounting: AccountingService,
        events: EventsService,
        outcomes: BudgetOutcomes,
        storage: OptionalObjectStorage,
        logger: Logger,
      ) => {
        const payments = new PaymentsService(requireDatabase(db), {
          plugins,
          registry,
          accounting,
          publicApiUrl: config.PUBLIC_API_URL,
          storage,
          logger,
        });
        // Confirmed places with a fee get their requests (P3.6).
        events.setFeeHandler(payments.eventFees());
        outcomes.register(EVENT_FEE_OUTCOMES);
        accounting.registerUnbooked(payments.unbookedEventFees());
        return payments;
      },
    },
  ],
  exports: [PaymentsService],
})
export class PaymentsModule {}
