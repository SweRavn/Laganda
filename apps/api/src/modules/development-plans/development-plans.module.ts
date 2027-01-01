// SPDX-License-Identifier: AGPL-3.0-only
import type { InstallationFeatures } from "@laganda/server-kit/features";
import { Module } from "@nestjs/common";

import { FIELD_ENCRYPTION, type FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { FEATURES } from "../../platform/infra/features.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { BadgesModule, BadgesService } from "../badges/index.ts";
import { ChatModule, ChatService, SafeguardingService } from "../chat/index.ts";
import { EntitlementsModule, EntitlementsService } from "../entitlements/index.ts";
import { MembershipsModule, MembershipsService } from "../memberships/index.ts";
import { MyTrainingModule, TrainingProgrammesService } from "../my-training/index.ts";
import { PeopleModule } from "../people/index.ts";
import { PrivacyAssessmentsService, PrivacyModule } from "../privacy/index.ts";
import { RealtimeModule, RealtimePublisher } from "../realtime/index.ts";
import { RepertoireModule, RepertoireService } from "../repertoire/index.ts";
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
    MembershipsModule,
    RepertoireModule,
    BadgesModule,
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
        MembershipsService,
        RepertoireService,
        BadgesService,
        FEATURES,
      ],
      useFactory: (
        db: OptionalDatabase,
        encryption: FieldEncryption,
        chat: ChatService,
        assessments: PrivacyAssessmentsService,
        library: TrainingLibraryService,
        programmes: TrainingProgrammesService,
        conversation: DevelopmentConversationService,
        memberships: MembershipsService,
        repertoire: RepertoireService,
        badges: BadgesService,
        features: InstallationFeatures,
      ) =>
        new DevelopmentPlansService(requireDatabase(db), {
          encryption,
          chat,
          assessments,
          library,
          programmes,
          conversation,
          memberships,
          repertoire,
          badges,
          switchedOn: () => features.isOn("development_plans"),
        }),
    },
  ],
  exports: [DevelopmentPlansService],
})
export class DevelopmentPlansModule {}
