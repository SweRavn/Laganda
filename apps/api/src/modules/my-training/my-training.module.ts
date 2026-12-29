// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { FIELD_ENCRYPTION, type FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "../../platform/infra/object-storage.ts";
import { ActivitiesModule, ActivitiesService } from "../activities/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { PeopleModule } from "../people/index.ts";
import { TrainingLibraryModule } from "../training-library/index.ts";
import { MyTrainingController } from "./my-training.controller.ts";
import { MyTrainingService } from "./my-training.service.ts";
import { TrainingProgrammesController } from "./training-programmes.controller.ts";
import { TrainingProgrammesService } from "./training-programmes.service.ts";

@Module({
  imports: [AuthorizationModule, PeopleModule, ActivitiesModule, TrainingLibraryModule],
  controllers: [MyTrainingController, TrainingProgrammesController],
  providers: [
    {
      provide: MyTrainingService,
      inject: [DATABASE, FIELD_ENCRYPTION, ActivitiesService, API_CONFIG],
      useFactory: (
        db: OptionalDatabase,
        encryption: FieldEncryption,
        activities: ActivitiesService,
        config: ApiConfig,
      ) =>
        new MyTrainingService(requireDatabase(db), {
          encryption,
          activities,
          switchedOn: config.FEATURE_MY_TRAINING,
        }),
    },
    {
      provide: TrainingProgrammesService,
      inject: [DATABASE, FIELD_ENCRYPTION, OBJECT_STORAGE, API_CONFIG],
      useFactory: (
        db: OptionalDatabase,
        encryption: FieldEncryption,
        storage: OptionalObjectStorage,
        config: ApiConfig,
      ) =>
        new TrainingProgrammesService(requireDatabase(db), {
          encryption,
          storage,
          switchedOn: config.FEATURE_MY_TRAINING,
        }),
    },
  ],
  exports: [MyTrainingService, TrainingProgrammesService],
})
export class MyTrainingModule {}
