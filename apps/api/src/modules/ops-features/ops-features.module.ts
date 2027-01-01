// SPDX-License-Identifier: AGPL-3.0-only
import type { InstallationFeatures } from "@laganda/server-kit/features";
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { FEATURES } from "../../platform/infra/features.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "../../platform/infra/object-storage.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { OpsFeaturesController } from "./ops-features.controller.ts";
import { OpsFeaturesService } from "./ops-features.service.ts";

@Module({
  imports: [AuthorizationModule],
  controllers: [OpsFeaturesController],
  providers: [
    {
      provide: OpsFeaturesService,
      inject: [DATABASE, FEATURES, API_CONFIG, OBJECT_STORAGE],
      useFactory: (
        db: OptionalDatabase,
        features: InstallationFeatures,
        config: ApiConfig,
        storage: OptionalObjectStorage,
      ) =>
        new OpsFeaturesService(requireDatabase(db), {
          features,
          has: {
            film_storage: storage !== null,
            calendar_key: config.CALENDAR_TOKEN_KEY !== undefined,
          },
        }),
    },
  ],
})
export class OpsFeaturesModule {}
