// SPDX-License-Identifier: AGPL-3.0-only
// The next fiscal year and the money that waits for it over REST (issue 69):
// sums per kind and currency, never whose money it is. Booking it needs what
// posting a voucher needs, club.accounting.manage.
import {
  type BookedAfterwards,
  BookedAfterwardsSchema,
  type BookUnbookedInput,
  BookUnbookedSchema,
  ClubParamsSchema,
  type Unbooked,
  UnbookedSchema,
} from "@laganda/shared";
import { Body, Controller, Param } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  type RequestAuthorization,
  tenantContext,
} from "../authorization/index.ts";
import { RequiresEntitlement } from "../entitlements/index.ts";
import { UnbookedService } from "./unbooked.service.ts";

const BASE = "clubs/:clubId/accounting";
const TAGS = ["accounting"];

@Controller()
export class UnbookedController {
  private readonly unbooked: UnbookedService;

  constructor(unbooked: UnbookedService) {
    this.unbooked = unbooked;
  }

  @Endpoint({
    method: "GET",
    path: `${BASE}/unbooked`,
    summary: "The next fiscal year when it is missing, and money no fiscal year covered",
    tags: TAGS,
    access: { permission: "club.accounting.read", resource: "club" },
    request: { params: ClubParamsSchema },
    response: UnbookedSchema,
  })
  @RequiresEntitlement("accounting")
  read(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
  ): Promise<Unbooked> {
    return this.unbooked.unbooked(tenantContext(authz, params.clubId));
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/unbooked/book`,
    summary: "Book a portion of the money no fiscal year covered, once a year does",
    tags: TAGS,
    access: { permission: "club.accounting.manage", resource: "club" },
    request: { params: ClubParamsSchema, body: BookUnbookedSchema },
    response: BookedAfterwardsSchema,
  })
  @RequiresEntitlement("accounting")
  book(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Body() body: BookUnbookedInput,
  ): Promise<BookedAfterwards> {
    return this.unbooked.book(tenantContext(authz, params.clubId), body);
  }
}
