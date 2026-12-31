// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { FIELD_ENCRYPTION, type FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { ActivitiesModule, ActivitiesService } from "../activities/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { PeopleModule } from "../people/index.ts";
import { MatchMovesController } from "./match-moves.controller.ts";
import { MatchMovesService } from "./match-moves.service.ts";
import { PublicMatchMovesController } from "./public-match-moves.controller.ts";

@Module({
  imports: [AuthorizationModule, ActivitiesModule, ClubsModule, PeopleModule],
  controllers: [MatchMovesController, PublicMatchMovesController],
  providers: [
    {
      provide: MatchMovesService,
      inject: [DATABASE, ActivitiesService, ClubsService, FIELD_ENCRYPTION, API_CONFIG],
      useFactory: (
        db: OptionalDatabase,
        activities: ActivitiesService,
        clubs: ClubsService,
        encryption: FieldEncryption,
        config: ApiConfig,
      ) =>
        new MatchMovesService(requireDatabase(db), {
          activities,
          clubs,
          encryption,
          webUrl: config.PUBLIC_WEB_URL.replace(/\/$/, ""),
        }),
    },
  ],
  exports: [MatchMovesService],
})
export class MatchMovesModule {}
