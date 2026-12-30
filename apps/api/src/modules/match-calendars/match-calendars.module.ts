// SPDX-License-Identifier: AGPL-3.0-only
import type { Logger } from "@laganda/server-kit";
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { FIELD_ENCRYPTION, type FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { APP_LOGGER } from "../../platform/logging/app-logger.ts";
import { ActivitiesModule, ActivitiesService } from "../activities/index.ts";
import { ActivityProfilesModule, ActivityProfilesService } from "../activity-profiles/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { calendarFetch } from "./calendar-fetch.ts";
import { MatchCalendarsController } from "./match-calendars.controller.ts";
import { MatchCalendarsService } from "./match-calendars.service.ts";

@Module({
  imports: [AuthorizationModule, ActivitiesModule, ActivityProfilesModule, ClubsModule],
  controllers: [MatchCalendarsController],
  providers: [
    {
      provide: MatchCalendarsService,
      inject: [
        DATABASE,
        ActivitiesService,
        ClubsService,
        ActivityProfilesService,
        FIELD_ENCRYPTION,
        API_CONFIG,
        APP_LOGGER,
      ],
      useFactory: (
        db: OptionalDatabase,
        activities: ActivitiesService,
        clubs: ClubsService,
        profiles: ActivityProfilesService,
        encryption: FieldEncryption,
        config: ApiConfig,
        logger: Logger,
      ) =>
        new MatchCalendarsService(requireDatabase(db), {
          activities,
          clubs,
          profiles,
          encryption,
          fetch: calendarFetch(config.WATCH_FETCH_PRIVATE_HOSTS),
          log: (fields, message) => logger.info(fields, message),
        }),
    },
  ],
  exports: [MatchCalendarsService],
})
export class MatchCalendarsModule {}
