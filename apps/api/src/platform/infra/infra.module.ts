// SPDX-License-Identifier: AGPL-3.0-only
import type { Logger } from "@laganda/server-kit";
import type { InstallationFeatures } from "@laganda/server-kit/features";
import type { InstallationSecrets } from "@laganda/server-kit/installation-secrets";
import { Global, Inject, Module, type OnApplicationShutdown } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { FIELD_ENCRYPTION, FieldEncryption } from "../crypto/field-encryption.ts";
import { APP_LOGGER } from "../logging/app-logger.ts";
import { createApiDatabase, DATABASE, type OptionalDatabase } from "./database.ts";
import { createFeatures, FEATURES } from "./features.ts";
import { createObjectStorage, OBJECT_STORAGE } from "./object-storage.ts";
import { createSecrets, SECRETS } from "./secrets.ts";
import { createValkeyClient, VALKEY_CLIENT, type ValkeyClient } from "./valkey.ts";

@Global()
@Module({
  providers: [
    {
      provide: DATABASE,
      inject: [API_CONFIG, VALKEY_CLIENT],
      useFactory: (config: ApiConfig, valkey: ValkeyClient) =>
        createApiDatabase(config.DATABASE_URL, config.DATABASE_POOL_MAX, valkey),
    },
    {
      provide: FIELD_ENCRYPTION,
      inject: [API_CONFIG],
      useFactory: (config: ApiConfig) => FieldEncryption.fromConfig(config),
    },
    {
      provide: OBJECT_STORAGE,
      inject: [API_CONFIG],
      useFactory: (config: ApiConfig) => createObjectStorage(config),
    },
    {
      provide: VALKEY_CLIENT,
      inject: [API_CONFIG],
      useFactory: async (config: ApiConfig) => {
        const client = createValkeyClient(config.VALKEY_URL);
        // Connect early so rate limiting works from the first request; if
        // Valkey is down, the API still starts and /health/ready reports it.
        await client?.connect().catch(() => undefined);
        return client;
      },
    },
    {
      provide: FEATURES,
      inject: [API_CONFIG, DATABASE, VALKEY_CLIENT, APP_LOGGER],
      useFactory: async (
        config: ApiConfig,
        db: OptionalDatabase,
        valkey: ValkeyClient,
        logger: Logger,
      ) => {
        const features = createFeatures(config, db, valkey, logger);
        // Before the first request; without the database the API starts all the same.
        await features.start();
        return features;
      },
    },
    {
      provide: SECRETS,
      inject: [API_CONFIG, DATABASE, VALKEY_CLIENT, APP_LOGGER],
      useFactory: async (
        config: ApiConfig,
        db: OptionalDatabase,
        valkey: ValkeyClient,
        logger: Logger,
      ) => {
        const secrets = createSecrets(config, db, valkey, logger);
        await secrets.start();
        return secrets;
      },
    },
  ],
  exports: [DATABASE, FEATURES, FIELD_ENCRYPTION, OBJECT_STORAGE, SECRETS, VALKEY_CLIENT],
})
export class InfraModule implements OnApplicationShutdown {
  private readonly db: OptionalDatabase;
  private readonly valkey: ValkeyClient;
  private readonly features: InstallationFeatures;
  private readonly secrets: InstallationSecrets;

  constructor(
    @Inject(DATABASE) db: OptionalDatabase,
    @Inject(VALKEY_CLIENT) valkey: ValkeyClient,
    @Inject(FEATURES) features: InstallationFeatures,
    @Inject(SECRETS) secrets: InstallationSecrets,
  ) {
    this.db = db;
    this.valkey = valkey;
    this.features = features;
    this.secrets = secrets;
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled([this.features.stop(), this.secrets.stop()]);
    await Promise.allSettled([this.db?.close(), this.valkey?.quit()]);
  }
}
