// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "../../platform/infra/object-storage.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ForumController } from "./forum.controller.ts";
import { ForumService } from "./forum.service.ts";
import { ForumModerationService } from "./forum-moderation.service.ts";
import { OpsForumController } from "./ops-forum.controller.ts";

@Module({
  imports: [AuthorizationModule],
  controllers: [ForumController, OpsForumController],
  providers: [
    {
      provide: ForumService,
      inject: [DATABASE, OBJECT_STORAGE, API_CONFIG],
      useFactory: (db: OptionalDatabase, storage: OptionalObjectStorage, config: ApiConfig) =>
        new ForumService(requireDatabase(db), { storage, switchedOn: config.FEATURE_FORUM }),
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
  ],
  exports: [ForumService, ForumModerationService],
})
export class ForumModule {}
