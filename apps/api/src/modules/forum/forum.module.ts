// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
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
      inject: [DATABASE, OBJECT_STORAGE, API_CONFIG, RealtimePublisher],
      useFactory: (
        db: OptionalDatabase,
        storage: OptionalObjectStorage,
        config: ApiConfig,
        publisher: RealtimePublisher,
      ) =>
        new ForumService(requireDatabase(db), {
          storage,
          publisher,
          switchedOn: config.FEATURE_FORUM,
        }),
    },
    {
      provide: ForumChatService,
      inject: [DATABASE, ForumService, API_CONFIG, RealtimePublisher],
      useFactory: (
        db: OptionalDatabase,
        forum: ForumService,
        config: ApiConfig,
        publisher: RealtimePublisher,
      ) =>
        new ForumChatService(requireDatabase(db), {
          forum,
          publisher,
          switchedOn: config.FEATURE_FORUM,
        }),
    },
    {
      provide: ForumModerationService,
      inject: [DATABASE, ForumService, API_CONFIG],
      useFactory: (db: OptionalDatabase, forum: ForumService, config: ApiConfig) =>
        new ForumModerationService(requireDatabase(db), {
          forum,
          switchedOn: config.FEATURE_FORUM,
        }),
    },
    {
      provide: SubjectForumService,
      inject: [DATABASE, API_CONFIG],
      useFactory: (db: OptionalDatabase, config: ApiConfig) =>
        new SubjectForumService(requireDatabase(db), { switchedOn: config.FEATURE_FORUM }),
    },
  ],
  exports: [ForumService, ForumChatService, ForumModerationService, SubjectForumService],
})
export class ForumModule {}
