// SPDX-License-Identifier: AGPL-3.0-only
import { type InstallationSecrets, keyringFrom } from "@laganda/server-kit/installation-secrets";
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { FIELD_ENCRYPTION, type FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { SECRETS } from "../../platform/infra/secrets.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { MailServerService } from "./mail-server.service.ts";
import { OpsSecretsController } from "./ops-secrets.controller.ts";
import { OpsSecretsService } from "./ops-secrets.service.ts";

@Module({
  imports: [AuthorizationModule],
  controllers: [OpsSecretsController],
  providers: [
    {
      provide: MailServerService,
      inject: [DATABASE, SECRETS, API_CONFIG, FIELD_ENCRYPTION],
      useFactory: (
        db: OptionalDatabase,
        secrets: InstallationSecrets,
        config: ApiConfig,
        encryption: FieldEncryption,
      ) =>
        new MailServerService(requireDatabase(db), {
          secrets,
          encryption,
          keyring: keyringFrom(config),
          // Without one (DEV_AUTH) there is no second copy.
          loginService: Boolean(config.ZITADEL_API_URL ?? config.AUTH_ISSUER),
          canWrite: Boolean(config.NOTIFICATION_TOKEN_KEY),
        }),
    },
    {
      provide: OpsSecretsService,
      inject: [DATABASE, SECRETS, FIELD_ENCRYPTION, MailServerService],
      useFactory: (
        db: OptionalDatabase,
        secrets: InstallationSecrets,
        encryption: FieldEncryption,
        mail: MailServerService,
      ) => new OpsSecretsService(requireDatabase(db), { secrets, encryption, mail }),
    },
  ],
})
export class OpsSecretsModule {}
