// SPDX-License-Identifier: AGPL-3.0-only
import type { InstallationFeatures } from "@laganda/server-kit/features";
import { Module } from "@nestjs/common";

import { FIELD_ENCRYPTION, type FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { FEATURES } from "../../platform/infra/features.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "../../platform/infra/object-storage.ts";
import { ActivitiesModule, ActivitiesService } from "../activities/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ChatModule, ChatService } from "../chat/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { PeopleModule } from "../people/index.ts";
import { PrivacyAssessmentsService, PrivacyModule } from "../privacy/index.ts";
import { TrainingLibraryModule, TrainingLibraryService } from "../training-library/index.ts";
import { FriendCommentReportsController } from "./friend-comment-reports.controller.ts";
import { FriendProgrammeReportsController } from "./friend-programme-reports.controller.ts";
import { FriendProgrammesController } from "./friend-programmes.controller.ts";
import { FriendProgrammesService } from "./friend-programmes.service.ts";
import { GivenProgrammeReportsController } from "./given-programme-reports.controller.ts";
import { GivenProgrammeReportsService } from "./given-programme-reports.service.ts";
import { GivenProgrammesController } from "./given-programmes.controller.ts";
import { GivenProgrammesService } from "./given-programmes.service.ts";
import { MyTrainingController } from "./my-training.controller.ts";
import { MyTrainingService } from "./my-training.service.ts";
import { TrainingDevelopmentController } from "./training-development.controller.ts";
import { TrainingDevelopmentService } from "./training-development.service.ts";
import { TrainingFriendsController } from "./training-friends.controller.ts";
import { TrainingFriendsService } from "./training-friends.service.ts";
import { TrainingProgrammesController } from "./training-programmes.controller.ts";
import { TrainingProgrammesService } from "./training-programmes.service.ts";
import { TrainingTipsController } from "./training-tips.controller.ts";
import { TrainingTipsService } from "./training-tips.service.ts";
import { WorkoutSharingController } from "./workout-sharing.controller.ts";
import { WorkoutSharingService } from "./workout-sharing.service.ts";

@Module({
  imports: [
    AuthorizationModule,
    PeopleModule,
    ActivitiesModule,
    TrainingLibraryModule,
    ChatModule,
    ClubsModule,
    PrivacyModule,
  ],
  controllers: [
    MyTrainingController,
    TrainingDevelopmentController,
    TrainingProgrammesController,
    WorkoutSharingController,
    TrainingTipsController,
    TrainingFriendsController,
    FriendCommentReportsController,
    FriendProgrammesController,
    FriendProgrammeReportsController,
    GivenProgrammesController,
    GivenProgrammeReportsController,
  ],
  providers: [
    {
      provide: MyTrainingService,
      inject: [DATABASE, FIELD_ENCRYPTION, ActivitiesService, FEATURES],
      useFactory: (
        db: OptionalDatabase,
        encryption: FieldEncryption,
        activities: ActivitiesService,
        features: InstallationFeatures,
      ) =>
        new MyTrainingService(requireDatabase(db), {
          encryption,
          activities,
          switchedOn: () => features.isOn("my_training"),
        }),
    },
    {
      provide: TrainingDevelopmentService,
      inject: [DATABASE, FEATURES],
      useFactory: (db: OptionalDatabase, features: InstallationFeatures) =>
        new TrainingDevelopmentService(requireDatabase(db), {
          switchedOn: () => features.isOn("my_training"),
        }),
    },
    {
      provide: TrainingProgrammesService,
      inject: [DATABASE, FIELD_ENCRYPTION, OBJECT_STORAGE, FEATURES],
      useFactory: (
        db: OptionalDatabase,
        encryption: FieldEncryption,
        storage: OptionalObjectStorage,
        features: InstallationFeatures,
      ) =>
        new TrainingProgrammesService(requireDatabase(db), {
          encryption,
          storage,
          switchedOn: () => features.isOn("my_training"),
          friendsOn: () => features.isOn("training_friends"),
        }),
    },
    {
      provide: WorkoutSharingService,
      inject: [DATABASE, FIELD_ENCRYPTION, ChatService, PrivacyAssessmentsService, FEATURES],
      useFactory: (
        db: OptionalDatabase,
        encryption: FieldEncryption,
        chat: ChatService,
        assessments: PrivacyAssessmentsService,
        features: InstallationFeatures,
      ) =>
        new WorkoutSharingService(requireDatabase(db), {
          encryption,
          chat,
          assessments,
          switchedOn: () => features.isOn("my_training"),
        }),
    },
    {
      provide: TrainingFriendsService,
      inject: [DATABASE, FIELD_ENCRYPTION, FEATURES],
      useFactory: (
        db: OptionalDatabase,
        encryption: FieldEncryption,
        features: InstallationFeatures,
      ) =>
        new TrainingFriendsService(requireDatabase(db), {
          encryption,
          switchedOn: () => features.isOn("training_friends"),
        }),
    },
    {
      provide: FriendProgrammesService,
      inject: [DATABASE, FIELD_ENCRYPTION, OBJECT_STORAGE, FEATURES],
      useFactory: (
        db: OptionalDatabase,
        encryption: FieldEncryption,
        storage: OptionalObjectStorage,
        features: InstallationFeatures,
      ) =>
        new FriendProgrammesService(requireDatabase(db), {
          encryption,
          storage,
          switchedOn: () => features.isOn("training_friends"),
        }),
    },
    {
      provide: TrainingTipsService,
      inject: [DATABASE, ChatService, ClubsService, TrainingLibraryService, FEATURES],
      useFactory: (
        db: OptionalDatabase,
        chat: ChatService,
        clubs: ClubsService,
        library: TrainingLibraryService,
        features: InstallationFeatures,
      ) =>
        new TrainingTipsService(requireDatabase(db), {
          chat,
          clubs,
          library,
          switchedOn: () => features.isOn("my_training"),
        }),
    },
    {
      provide: GivenProgrammesService,
      inject: [
        DATABASE,
        FIELD_ENCRYPTION,
        OBJECT_STORAGE,
        ChatService,
        TrainingLibraryService,
        PrivacyAssessmentsService,
        FEATURES,
      ],
      useFactory: (
        db: OptionalDatabase,
        encryption: FieldEncryption,
        storage: OptionalObjectStorage,
        chat: ChatService,
        library: TrainingLibraryService,
        assessments: PrivacyAssessmentsService,
        features: InstallationFeatures,
      ) =>
        new GivenProgrammesService(requireDatabase(db), {
          encryption,
          storage,
          chat,
          library,
          assessments,
          switchedOn: () => features.isOn("my_training"),
        }),
    },
    {
      provide: GivenProgrammeReportsService,
      inject: [DATABASE, FIELD_ENCRYPTION, OBJECT_STORAGE, GivenProgrammesService],
      useFactory: (
        db: OptionalDatabase,
        encryption: FieldEncryption,
        storage: OptionalObjectStorage,
        given: GivenProgrammesService,
      ) => new GivenProgrammeReportsService(requireDatabase(db), { encryption, storage, given }),
    },
  ],
  exports: [
    MyTrainingService,
    TrainingProgrammesService,
    WorkoutSharingService,
    TrainingFriendsService,
    FriendProgrammesService,
    GivenProgrammesService,
    GivenProgrammeReportsService,
  ],
})
export class MyTrainingModule {}
