// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { OpenCostsController } from "./open-costs.controller.ts";
import { OpenCostsService } from "./open-costs.service.ts";

@Module({
  imports: [AuthorizationModule],
  controllers: [OpenCostsController],
  providers: [
    {
      provide: OpenCostsService,
      inject: [DATABASE],
      useFactory: (db: OptionalDatabase) => new OpenCostsService(requireDatabase(db)),
    },
  ],
})
export class OpenCostsModule {}
