// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { FIELD_ENCRYPTION, type FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ChatModule, ChatService } from "../chat/index.ts";
import { MyTrainingModule, TrainingProgrammesService } from "../my-training/index.ts";
import { PeopleModule } from "../people/index.ts";
import { PrivacyAssessmentsService, PrivacyModule } from "../privacy/index.ts";
import { TrainingLibraryModule, TrainingLibraryService } from "../training-library/index.ts";
import { DevelopmentPlansController } from "./development-plans.controller.ts";
import { DevelopmentPlansService } from "./development-plans.service.ts";
import { TeamDevelopmentPlansController } from "./team-development-plans.controller.ts";

@Module({
  imports: [
    AuthorizationModule,
    PeopleModule,
    ChatModule,
    PrivacyModule,
    TrainingLibraryModule,
    MyTrainingModule,
  ],
  controllers: [DevelopmentPlansController, TeamDevelopmentPlansController],
  providers: [
    {
      provide: DevelopmentPlansService,
      inject: [
        DATABASE,
        FIELD_ENCRYPTION,
        ChatService,
        PrivacyAssessmentsService,
        TrainingLibraryService,
        TrainingProgrammesService,
        API_CONFIG,
      ],
      useFactory: (
        db: OptionalDatabase,
        encryption: FieldEncryption,
        chat: ChatService,
        assessments: PrivacyAssessmentsService,
        library: TrainingLibraryService,
        programmes: TrainingProgrammesService,
        config: ApiConfig,
      ) =>
        new DevelopmentPlansService(requireDatabase(db), {
          encryption,
          chat,
          assessments,
          library,
          programmes,
          switchedOn: config.FEATURE_DEVELOPMENT_PLANS,
        }),
    },
  ],
  exports: [DevelopmentPlansService],
})
export class DevelopmentPlansModule {}
