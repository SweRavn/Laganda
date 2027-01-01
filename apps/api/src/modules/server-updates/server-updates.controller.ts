// SPDX-License-Identifier: AGPL-3.0-only
// Updates of the server (P3.26 part E, ADR 0084), for operators with
// `maintenance`; and what a test server says to anybody about its version.

import {
  type MaintenanceRequest,
  MaintenanceRequestSchema,
  type RequestMaintenanceInput,
  RequestMaintenanceSchema,
  type RequestServerUpdateInput,
  RequestServerUpdateSchema,
  type ServerMaintenance,
  ServerMaintenanceSchema,
  type ServerUpdateRequest,
  ServerUpdateRequestSchema,
  type ServerUpdates,
  ServerUpdatesSchema,
  type TestServerStatus,
  TestServerStatusSchema,
} from "@laganda/shared";
import { Body, Controller, Header } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { OPERATOR_RECENT_LOGIN_MINUTES, RecentAuth } from "../../platform/http/recent-auth.ts";
import {
  CurrentAuthorization,
  operatorActor,
  type RequestAuthorization,
} from "../authorization/index.ts";
import { ServerMaintenanceService } from "./server-maintenance.service.ts";
import { ServerUpdatesService } from "./server-updates.service.ts";

@Controller()
export class ServerUpdatesController {
  private readonly updates: ServerUpdatesService;
  private readonly maintenance: ServerMaintenanceService;

  constructor(updates: ServerUpdatesService, maintenance: ServerMaintenanceService) {
    this.updates = updates;
    this.maintenance = maintenance;
  }

  @Endpoint({
    method: "GET",
    path: "ops/server-updates",
    summary: "What this server and the test server run, and the releases that are newer",
    tags: ["ops"],
    access: { permission: "ops.maintenance.read", resource: "platform" },
    response: ServerUpdatesSchema,
  })
  read(@CurrentAuthorization() authz: RequestAuthorization): Promise<ServerUpdates> {
    return this.updates.read(operatorActor(authz.context));
  }

  // Writes a request, which a service on the host checks again and carries out.
  // Asking for the same release again answers with the request that is open.
  @Endpoint({
    method: "POST",
    path: "ops/server-updates",
    summary: "Ask the host to update this server to a release",
    tags: ["ops"],
    access: { permission: "ops.maintenance.run", resource: "platform" },
    request: { body: RequestServerUpdateSchema },
    response: ServerUpdateRequestSchema,
    status: 200,
  })
  @RecentAuth(OPERATOR_RECENT_LOGIN_MINUTES)
  request(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: RequestServerUpdateInput,
  ): Promise<ServerUpdateRequest> {
    return this.updates.request(operatorActor(authz.context), body);
  }

  // The rest of the server (part E2): its services, its packages, its restart.
  @Endpoint({
    method: "GET",
    path: "ops/server-maintenance",
    summary: "The server's security updates, packages and restart, and what can be done now",
    tags: ["ops"],
    access: { permission: "ops.maintenance.read", resource: "platform" },
    response: ServerMaintenanceSchema,
  })
  readMaintenance(@CurrentAuthorization() authz: RequestAuthorization): Promise<ServerMaintenance> {
    return this.maintenance.read(operatorActor(authz.context));
  }

  // Asking for the same again answers with the request that is open.
  @Endpoint({
    method: "POST",
    path: "ops/server-maintenance",
    summary: "Ask the host to do one of a fixed list of things with the server",
    tags: ["ops"],
    access: { permission: "ops.maintenance.run", resource: "platform" },
    request: { body: RequestMaintenanceSchema },
    response: MaintenanceRequestSchema,
    status: 200,
  })
  @RecentAuth(OPERATOR_RECENT_LOGIN_MINUTES)
  requestMaintenance(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: RequestMaintenanceInput,
  ): Promise<MaintenanceRequest> {
    return this.maintenance.request(operatorActor(authz.context), body);
  }

  @Endpoint({
    method: "GET",
    path: "meta/test-server",
    summary: "What a test server runs; 404 on any other server",
    tags: ["meta"],
    access: { public: true },
    response: TestServerStatusSchema,
  })
  @Header("Cache-Control", "public, max-age=30")
  testServer(): Promise<TestServerStatus> {
    return this.updates.testServerStatus();
  }
}
