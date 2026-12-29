// SPDX-License-Identifier: AGPL-3.0-only
// How much the pictures and films of training programmes may take (P3.38), for
// operators with `maintenance` and a second factor.
import {
  type StorageUse,
  StorageUseSchema,
  type UpdateStorageSettingsInput,
  UpdateStorageSettingsSchema,
} from "@laganda/shared";
import { Body, Controller } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  operatorActor,
  type RequestAuthorization,
} from "../authorization/index.ts";
import { StorageLimitsService } from "./storage-limits.service.ts";

const TAGS = ["ops"];
const ACCESS = { permission: "ops.storage.manage", resource: "platform" } as const;

@Controller()
export class StorageLimitsController {
  private readonly storage: StorageLimitsService;

  constructor(storage: StorageLimitsService) {
    this.storage = storage;
  }

  @Endpoint({
    method: "GET",
    path: "ops/storage",
    summary: "How much training programmes' pictures and films may take, and how much they take",
    tags: TAGS,
    access: ACCESS,
    response: StorageUseSchema,
  })
  read(@CurrentAuthorization() authz: RequestAuthorization): Promise<StorageUse> {
    return this.storage.read(operatorActor(authz.context));
  }

  @Endpoint({
    method: "PUT",
    path: "ops/storage",
    summary: "Change the limits; a lower one stops new files and deletes nothing",
    tags: TAGS,
    access: ACCESS,
    request: { body: UpdateStorageSettingsSchema },
    response: StorageUseSchema,
  })
  update(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: UpdateStorageSettingsInput,
  ): Promise<StorageUse> {
    return this.storage.update(operatorActor(authz.context), body);
  }
}
