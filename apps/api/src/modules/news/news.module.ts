// SPDX-License-Identifier: AGPL-3.0-only
import type { InstallationFeatures } from "@laganda/server-kit/features";
import { Module } from "@nestjs/common";

import { FEATURES } from "../../platform/infra/features.ts";
import { AccountsModule } from "../accounts/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { NewsController } from "./news.controller.ts";
import { NewsService } from "./news.service.ts";

@Module({
  imports: [AccountsModule, AuthorizationModule],
  controllers: [NewsController],
  providers: [
    {
      provide: NewsService,
      inject: [FEATURES],
      useFactory: (features: InstallationFeatures) => new NewsService(features),
    },
  ],
  exports: [NewsService],
})
export class NewsModule {}
