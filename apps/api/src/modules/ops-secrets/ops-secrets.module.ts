// SPDX-License-Identifier: AGPL-3.0-only
import type { Logger } from "@laganda/server-kit";
import { type InstallationSecrets, keyringFrom } from "@laganda/server-kit/installation-secrets";
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { FIELD_ENCRYPTION, type FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { SECRETS } from "../../platform/infra/secrets.ts";
import { APP_LOGGER } from "../../platform/logging/app-logger.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { LoginMail } from "./login-mail.ts";
import { MailServerService } from "./mail-server.service.ts";
import { OpsSecretsController } from "./ops-secrets.controller.ts";
import { OpsSecretsService } from "./ops-secrets.service.ts";

/** Null where nobody logs in through a login service (DEV_AUTH). */
function loginMail(config: ApiConfig): LoginMail | null {
  const baseUrl = config.ZITADEL_API_URL ?? config.AUTH_ISSUER;
  if (!baseUrl) return null;
  return new LoginMail({
    baseUrl,
    token: config.ZITADEL_API_TOKEN ?? "",
    senderName: config.PRODUCT_NAME,
  });
}

@Module({
  imports: [AuthorizationModule],
  controllers: [OpsSecretsController],
  providers: [
    {
      provide: MailServerService,
      inject: [DATABASE, SECRETS, API_CONFIG, FIELD_ENCRYPTION, APP_LOGGER],
      useFactory: (
        db: OptionalDatabase,
        secrets: InstallationSecrets,
        config: ApiConfig,
        encryption: FieldEncryption,
        logger: Logger,
      ) =>
        new MailServerService(requireDatabase(db), {
          secrets,
          encryption,
          keyring: keyringFrom(config),
          login: loginMail(config),
          canWrite: Boolean(config.NOTIFICATION_TOKEN_KEY),
          sender: config.MAIL_FROM_ADDRESS,
          logger,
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
  exports: [MailServerService],
})
export class OpsSecretsModule {}
