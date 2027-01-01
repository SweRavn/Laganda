// SPDX-License-Identifier: AGPL-3.0-only
import type { InstallationFeatures } from "@laganda/server-kit/features";
import { ObjectStorage } from "@laganda/server-kit/object-storage";
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { FIELD_ENCRYPTION, type FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { FEATURES } from "../../platform/infra/features.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "../../platform/infra/object-storage.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { EntitlementsService } from "../entitlements/index.ts";
import { PeopleModule } from "../people/index.ts";
import { PrivacyAssessmentsService, PrivacyModule } from "../privacy/index.ts";
import { FilmsController } from "./films.controller.ts";
import { FilmsService } from "./films.service.ts";
import { PublicFilmsController } from "./public-films.controller.ts";

@Module({
  imports: [AuthorizationModule, PeopleModule, PrivacyModule],
  controllers: [FilmsController, PublicFilmsController],
  providers: [
    {
      provide: FilmsService,
      inject: [
        DATABASE,
        OBJECT_STORAGE,
        API_CONFIG,
        FEATURES,
        EntitlementsService,
        PrivacyAssessmentsService,
        FIELD_ENCRYPTION,
      ],
      useFactory: (
        db: OptionalDatabase,
        storage: OptionalObjectStorage,
        config: ApiConfig,
        features: InstallationFeatures,
        entitlements: EntitlementsService,
        assessments: PrivacyAssessmentsService,
        encryption: FieldEncryption,
      ) =>
        new FilmsService(requireDatabase(db), {
          enabled: () => features.isOn("film"),
          storage: storage
            ? new ObjectStorage({ ...storage.config, bucket: config.S3_BUCKET_FILMS })
            : null,
          entitlements,
          assessments,
          encryption,
          webUrl: config.PUBLIC_WEB_URL.replace(/\/$/, ""),
        }),
    },
  ],
  exports: [FilmsService],
})
export class FilmsModule {}
