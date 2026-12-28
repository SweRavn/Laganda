// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { ActivitiesModule, ActivitiesService } from "../activities/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { EntitlementsModule, EntitlementsService } from "../entitlements/index.ts";
import { IntegrationsModule, IntegrationsService } from "../integrations/index.ts";
import { PeopleModule, PeopleService } from "../people/index.ts";
import { BookingsController } from "./bookings.controller.ts";
import { BookingsService } from "./bookings.service.ts";

@Module({
  imports: [
    AuthorizationModule,
    PeopleModule,
    ClubsModule,
    ActivitiesModule,
    EntitlementsModule,
    IntegrationsModule,
  ],
  controllers: [BookingsController],
  providers: [
    {
      provide: BookingsService,
      inject: [
        DATABASE,
        ActivitiesService,
        ClubsService,
        PeopleService,
        EntitlementsService,
        IntegrationsService,
      ],
      useFactory: (
        db: OptionalDatabase,
        activities: ActivitiesService,
        clubs: ClubsService,
        people: PeopleService,
        entitlements: EntitlementsService,
        integrations: IntegrationsService,
      ) =>
        new BookingsService(requireDatabase(db), {
          activities,
          clubs,
          people,
          entitlements,
          integrations,
        }),
    },
  ],
  exports: [BookingsService],
})
export class BookingsModule {}
