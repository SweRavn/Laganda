// SPDX-License-Identifier: AGPL-3.0-only
import type { InstallationSecrets } from "@laganda/server-kit/installation-secrets";
import { mailDelivery } from "@laganda/server-kit/mail";
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { SECRETS } from "../../platform/infra/secrets.ts";
import { AccountsModule, AccountsService } from "../accounts/index.ts";
import { MembershipsModule, MembershipsService } from "../memberships/index.ts";
import { PeopleModule, PeopleService } from "../people/index.ts";
import { GuardianshipsService } from "./guardianships.service.ts";

@Module({
  imports: [PeopleModule, AccountsModule, MembershipsModule],
  providers: [
    {
      provide: GuardianshipsService,
      inject: [DATABASE, API_CONFIG, PeopleService, AccountsService, MembershipsService, SECRETS],
      useFactory: (
        db: OptionalDatabase,
        config: ApiConfig,
        people: PeopleService,
        accounts: AccountsService,
        memberships: MembershipsService,
        secrets: InstallationSecrets,
      ) =>
        new GuardianshipsService(requireDatabase(db), {
          people,
          accounts,
          memberships,
          tokenKey: config.INVITATION_TOKEN_KEY,
          webUrl: config.PUBLIC_WEB_URL,
          mailDelivery: mailDelivery(config, () => secrets.mail() !== null),
        }),
    },
  ],
  exports: [GuardianshipsService],
})
export class GuardianshipsModule {}
