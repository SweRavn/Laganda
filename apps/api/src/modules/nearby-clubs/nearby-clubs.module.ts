// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { EntitlementsService } from "../entitlements/index.ts";
import { NearbyClubsController } from "./nearby-clubs.controller.ts";
import { NearbyClubsService } from "./nearby-clubs.service.ts";

@Module({
  imports: [AuthorizationModule],
  controllers: [NearbyClubsController],
  providers: [
    {
      provide: NearbyClubsService,
      inject: [DATABASE, EntitlementsService],
      useFactory: (db: OptionalDatabase, entitlements: EntitlementsService) =>
        new NearbyClubsService(requireDatabase(db), entitlements),
    },
  ],
  exports: [NearbyClubsService],
})
export class NearbyClubsModule {}
