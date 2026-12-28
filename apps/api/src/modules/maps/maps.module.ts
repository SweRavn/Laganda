// SPDX-License-Identifier: AGPL-3.0-only
import { ObjectStorage } from "@laganda/server-kit/object-storage";
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "../../platform/infra/object-storage.ts";
import { MapsController } from "./maps.controller.ts";
import { MapsService } from "./maps.service.ts";

@Module({
  controllers: [MapsController],
  providers: [
    {
      provide: MapsService,
      inject: [OBJECT_STORAGE, API_CONFIG],
      useFactory: (storage: OptionalObjectStorage, config: ApiConfig) =>
        new MapsService(
          storage ? new ObjectStorage({ ...storage.config, bucket: config.S3_BUCKET_MAPS }) : null,
        ),
    },
  ],
  exports: [MapsService],
})
export class MapsModule {}
