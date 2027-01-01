// SPDX-License-Identifier: AGPL-3.0-only
import type { InstallationFeatures } from "@laganda/server-kit/features";
import { readLibraryList } from "@laganda/server-kit/vulnerabilities";
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { FEATURES } from "../../platform/infra/features.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { VulnerabilitiesController } from "./vulnerabilities.controller.ts";
import { VulnerabilitiesService } from "./vulnerabilities.service.ts";

@Module({
  imports: [AuthorizationModule],
  controllers: [VulnerabilitiesController],
  providers: [
    {
      provide: VulnerabilitiesService,
      inject: [DATABASE, FEATURES],
      useFactory: (db: OptionalDatabase, features: InstallationFeatures) =>
        new VulnerabilitiesService(requireDatabase(db), {
          switchedOn: () => features.isOn("vulnerability_watch"),
          hasList: () => readLibraryList() !== null,
        }),
    },
  ],
})
export class VulnerabilitiesModule {}
