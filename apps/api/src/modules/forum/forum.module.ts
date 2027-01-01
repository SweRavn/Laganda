// SPDX-License-Identifier: AGPL-3.0-only
import type { InstallationFeatures } from "@laganda/server-kit/features";
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { FEATURES } from "../../platform/infra/features.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "../../platform/infra/object-storage.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { PeopleModule } from "../people/index.ts";
import { RealtimeModule, RealtimePublisher } from "../realtime/index.ts";
import { ForumController } from "./forum.controller.ts";
import { ForumService } from "./forum.service.ts";
import { ForumChatController } from "./forum-chat.controller.ts";
import { ForumChatService } from "./forum-chat.service.ts";
import { ForumModerationService } from "./forum-moderation.service.ts";
import { SubjectForumService } from "./forum-subjects.service.ts";
import { OpsForumController } from "./ops-forum.controller.ts";
import { OpsSubjectForumsController } from "./ops-subject-forums.controller.ts";
import { SubjectForumsController } from "./subject-forums.controller.ts";

@Module({
  imports: [AuthorizationModule, PeopleModule, RealtimeModule],
  controllers: [
    ForumController,
    SubjectForumsController,
    ForumChatController,
    OpsForumController,
    OpsSubjectForumsController,
  ],
  providers: [
    {
      provide: ForumService,
      inject: [DATABASE, OBJECT_STORAGE, FEATURES, RealtimePublisher],
      useFactory: (
        db: OptionalDatabase,
        storage: OptionalObjectStorage,
        features: InstallationFeatures,
        publisher: RealtimePublisher,
      ) =>
        new ForumService(requireDatabase(db), {
          storage,
          publisher,
          switchedOn: () => features.isOn("forum"),
        }),
    },
    {
      provide: ForumChatService,
      inject: [DATABASE, ForumService, FEATURES, RealtimePublisher],
      useFactory: (
        db: OptionalDatabase,
        forum: ForumService,
        features: InstallationFeatures,
        publisher: RealtimePublisher,
      ) =>
        new ForumChatService(requireDatabase(db), {
          forum,
          publisher,
          switchedOn: () => features.isOn("forum"),
        }),
    },
    {
      provide: ForumModerationService,
      inject: [DATABASE, ForumService, FEATURES],
      useFactory: (db: OptionalDatabase, forum: ForumService, features: InstallationFeatures) =>
        new ForumModerationService(requireDatabase(db), {
          forum,
          switchedOn: () => features.isOn("forum"),
        }),
    },
    {
      provide: SubjectForumService,
      inject: [DATABASE, FEATURES],
      useFactory: (db: OptionalDatabase, features: InstallationFeatures) =>
        new SubjectForumService(requireDatabase(db), { switchedOn: () => features.isOn("forum") }),
    },
  ],
  exports: [ForumService, ForumChatService, ForumModerationService, SubjectForumService],
})
export class ForumModule {}
