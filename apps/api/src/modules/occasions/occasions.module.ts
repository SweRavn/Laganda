// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { ActivitiesModule, ActivitiesService } from "../activities/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { EventsModule, EventsService } from "../events/index.ts";
import { GroupsModule, GroupsService } from "../groups/index.ts";
import { MembershipsModule, MembershipsService } from "../memberships/index.ts";
import { PeopleModule } from "../people/index.ts";
import { OccasionsController } from "./occasions.controller.ts";
import { OccasionsService } from "./occasions.service.ts";

@Module({
  imports: [
    ActivitiesModule,
    AuthorizationModule,
    ClubsModule,
    EventsModule,
    GroupsModule,
    MembershipsModule,
    PeopleModule,
  ],
  controllers: [OccasionsController],
  providers: [
    {
      provide: OccasionsService,
      inject: [
        DATABASE,
        ActivitiesService,
        ClubsService,
        EventsService,
        GroupsService,
        MembershipsService,
      ],
      useFactory: (
        db: OptionalDatabase,
        activities: ActivitiesService,
        clubs: ClubsService,
        events: EventsService,
        groups: GroupsService,
        memberships: MembershipsService,
      ) =>
        new OccasionsService(requireDatabase(db), {
          activities,
          clubs,
          events,
          groups,
          memberships,
        }),
    },
  ],
  exports: [OccasionsService],
})
export class OccasionsModule {}
