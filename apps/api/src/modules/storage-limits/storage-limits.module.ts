// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { StorageLimitsController } from "./storage-limits.controller.ts";
import { StorageLimitsService } from "./storage-limits.service.ts";

@Module({
  imports: [AuthorizationModule],
  controllers: [StorageLimitsController],
  providers: [
    {
      provide: StorageLimitsService,
      inject: [DATABASE],
      useFactory: (db: OptionalDatabase) => new StorageLimitsService(requireDatabase(db)),
    },
  ],
})
export class StorageLimitsModule {}
