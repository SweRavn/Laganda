// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { FIELD_ENCRYPTION, type FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ChatModule, ChatService, SafeguardingService } from "../chat/index.ts";
import { EntitlementsModule, EntitlementsService } from "../entitlements/index.ts";
import { MyTrainingModule, TrainingProgrammesService } from "../my-training/index.ts";
import { PeopleModule } from "../people/index.ts";
import { PrivacyAssessmentsService, PrivacyModule } from "../privacy/index.ts";
import { RealtimeModule, RealtimePublisher } from "../realtime/index.ts";
import { TrainingLibraryModule, TrainingLibraryService } from "../training-library/index.ts";
import { DevelopmentConversationController } from "./development-conversation.controller.ts";
import { DevelopmentConversationService } from "./development-conversation.service.ts";
import { DevelopmentPlansController } from "./development-plans.controller.ts";
import { DevelopmentPlansService } from "./development-plans.service.ts";
import { TeamDevelopmentPlansController } from "./team-development-plans.controller.ts";

@Module({
  imports: [
    AuthorizationModule,
    PeopleModule,
    ChatModule,
    EntitlementsModule,
    RealtimeModule,
    PrivacyModule,
    TrainingLibraryModule,
    MyTrainingModule,
  ],
  controllers: [
    DevelopmentPlansController,
    DevelopmentConversationController,
    TeamDevelopmentPlansController,
  ],
  providers: [
    {
      provide: DevelopmentConversationService,
      inject: [
        DATABASE,
        FIELD_ENCRYPTION,
        ChatService,
        SafeguardingService,
        RealtimePublisher,
        EntitlementsService,
      ],
      useFactory: (
        db: OptionalDatabase,
        encryption: FieldEncryption,
        chat: ChatService,
        safeguarding: SafeguardingService,
        publisher: RealtimePublisher,
        entitlements: EntitlementsService,
      ) =>
        new DevelopmentConversationService(requireDatabase(db), {
          encryption,
          chat,
          safeguarding,
          publisher,
          hasChat: (clubId) => entitlements.known(clubId, "chat"),
        }),
    },
    {
      provide: DevelopmentPlansService,
      inject: [
        DATABASE,
        FIELD_ENCRYPTION,
        ChatService,
        PrivacyAssessmentsService,
        TrainingLibraryService,
        TrainingProgrammesService,
        DevelopmentConversationService,
        API_CONFIG,
      ],
      useFactory: (
        db: OptionalDatabase,
        encryption: FieldEncryption,
        chat: ChatService,
        assessments: PrivacyAssessmentsService,
        library: TrainingLibraryService,
        programmes: TrainingProgrammesService,
        conversation: DevelopmentConversationService,
        config: ApiConfig,
      ) =>
        new DevelopmentPlansService(requireDatabase(db), {
          encryption,
          chat,
          assessments,
          library,
          programmes,
          conversation,
          switchedOn: config.FEATURE_DEVELOPMENT_PLANS,
        }),
    },
  ],
  exports: [DevelopmentPlansService],
})
export class DevelopmentPlansModule {}
