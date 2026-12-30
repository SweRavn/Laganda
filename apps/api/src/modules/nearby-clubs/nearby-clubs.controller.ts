// SPDX-License-Identifier: AGPL-3.0-only
// Clubs with the same activity nearby (P3.42 part A, ADR 0104 decisions 2-5):
// for everyone in the club, also a child's own account, since it is about
// clubs. Whether the own club is shown to others, and its place, are club
// settings (PATCH /clubs/{clubId}/settings).

import {
  ClubParamsSchema,
  type NearbyClubs,
  type NearbyClubsQuery,
  NearbyClubsQuerySchema,
  NearbyClubsSchema,
} from "@laganda/shared";
import { Controller, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { NearbyClubsService } from "./nearby-clubs.service.ts";

@Controller("clubs/:clubId")
export class NearbyClubsController {
  private readonly nearby: NearbyClubsService;

  constructor(nearby: NearbyClubsService) {
    this.nearby = nearby;
  }

  @Endpoint({
    method: "GET",
    path: "nearby-clubs",
    summary:
      "Clubs with one of the club's activities, the nearest first, in steps of distance; never where they are",
    tags: ["clubs"],
    access: { permission: "club.read", resource: "club" },
    request: { params: ClubParamsSchema, query: NearbyClubsQuerySchema },
    response: NearbyClubsSchema,
  })
  list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: NearbyClubsQuery,
  ): Promise<NearbyClubs> {
    return this.nearby.list(tenantContext(authz, resourceOf(authz, "club").clubId), query);
  }
}
