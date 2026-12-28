// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "../../platform/infra/object-storage.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { DocumentsModule, DocumentsService } from "../documents/index.ts";
import { EntitlementsService } from "../entitlements/index.ts";
import { SponsorsController } from "./sponsors.controller.ts";
import { SponsorsService } from "./sponsors.service.ts";

@Module({
  imports: [AuthorizationModule, DocumentsModule],
  controllers: [SponsorsController],
  providers: [
    {
      provide: SponsorsService,
      inject: [DATABASE, DocumentsService, EntitlementsService, OBJECT_STORAGE],
      useFactory: (
        db: OptionalDatabase,
        documents: DocumentsService,
        entitlements: EntitlementsService,
        storage: OptionalObjectStorage,
      ) => new SponsorsService(requireDatabase(db), { documents, entitlements, storage }),
    },
  ],
  exports: [SponsorsService],
})
export class SponsorsModule {}
