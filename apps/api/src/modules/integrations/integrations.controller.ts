// SPDX-License-Identifier: AGPL-3.0-only
// A club's connection to a system outside (P3.15 part D, ADR 0051): its
// state, connecting, pausing, syncing now and disconnecting, for those who
// manage the club's plugins (with a second factor); and the outside system's
// webhook. Pausing and disconnecting work without the feature.

import {
  IntegrationActionSchema,
  type IntegrationConnection,
  IntegrationConnectionSchema,
  IntegrationHookParamsSchema,
  IntegrationParamsSchema,
  z,
} from "@laganda/shared";
import type { RawBodyRequest } from "@nestjs/common";
import { Controller, Param, Req } from "@nestjs/common";
import type { FastifyRequest } from "fastify";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  type RequestAuthorization,
  tenantContext,
} from "../authorization/index.ts";
import { RequiresEntitlement } from "../entitlements/index.ts";
import { IntegrationsService } from "./integrations.service.ts";

const TAGS = ["integrations"];
/** Each of these may call the outside system (docs/security.md, "Rate limits"). */
const CONNECT_LIMIT = { max: 10, timeWindowMs: 60_000 };
const PATH = "clubs/:clubId/plugins/:pluginId/connection";
type Params = { clubId: string; pluginId: string };

@Controller()
export class IntegrationsController {
  private readonly integrations: IntegrationsService;

  constructor(integrations: IntegrationsService) {
    this.integrations = integrations;
  }

  @Endpoint({
    method: "GET",
    path: PATH,
    summary: "The state of the club's connection to the system behind a plugin",
    tags: TAGS,
    access: { permission: "club.plugins.manage", resource: "club" },
    request: { params: IntegrationParamsSchema },
    response: IntegrationConnectionSchema,
  })
  state(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: Params,
  ): Promise<IntegrationConnection> {
    return this.integrations.state(tenantContext(authz, params.clubId), params.pluginId);
  }

  @Endpoint({
    method: "POST",
    path: PATH,
    summary: "Connect (again): active once the other system has accepted the club's credentials",
    tags: TAGS,
    access: { permission: "club.plugins.manage", resource: "club" },
    request: { params: IntegrationParamsSchema, body: IntegrationActionSchema },
    response: IntegrationConnectionSchema,
    status: 200,
    rateLimit: CONNECT_LIMIT,
  })
  // The feature of the capability that exists; another capability brings its own route or rule.
  @RequiresEntitlement("facility_booking")
  connect(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: Params,
  ): Promise<IntegrationConnection> {
    return this.integrations.connect(tenantContext(authz, params.clubId), params.pluginId);
  }

  @Endpoint({
    method: "DELETE",
    path: PATH,
    summary: "Disconnect: the credentials are deleted, the club's own bookings stay",
    tags: TAGS,
    access: { permission: "club.plugins.manage", resource: "club" },
    request: { params: IntegrationParamsSchema },
    response: z.null(),
    status: 204,
    rateLimit: CONNECT_LIMIT,
  })
  async disconnect(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: Params,
  ): Promise<null> {
    await this.integrations.disconnect(tenantContext(authz, params.clubId), params.pluginId);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: `${PATH}/pause`,
    summary: "Fetch and send nothing until it is resumed",
    tags: TAGS,
    access: { permission: "club.plugins.manage", resource: "club" },
    request: { params: IntegrationParamsSchema, body: IntegrationActionSchema },
    response: IntegrationConnectionSchema,
    status: 200,
  })
  pause(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: Params,
  ): Promise<IntegrationConnection> {
    return this.integrations.pause(tenantContext(authz, params.clubId), params.pluginId);
  }

  @Endpoint({
    method: "POST",
    path: `${PATH}/resume`,
    summary: "Go on after a pause",
    tags: TAGS,
    access: { permission: "club.plugins.manage", resource: "club" },
    request: { params: IntegrationParamsSchema, body: IntegrationActionSchema },
    response: IntegrationConnectionSchema,
    status: 200,
  })
  @RequiresEntitlement("facility_booking")
  resume(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: Params,
  ): Promise<IntegrationConnection> {
    return this.integrations.resume(tenantContext(authz, params.clubId), params.pluginId);
  }

  @Endpoint({
    method: "POST",
    path: `${PATH}/sync`,
    summary: "Fetch and send within a minute instead of at the next time",
    tags: TAGS,
    access: { permission: "club.plugins.manage", resource: "club" },
    request: { params: IntegrationParamsSchema, body: IntegrationActionSchema },
    response: IntegrationConnectionSchema,
    status: 200,
    rateLimit: CONNECT_LIMIT,
  })
  @RequiresEntitlement("facility_booking")
  sync(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: Params,
  ): Promise<IntegrationConnection> {
    return this.integrations.syncNow(tenantContext(authz, params.clubId), params.pluginId);
  }

  @Endpoint({
    method: "POST",
    path: "integrations/hooks/:token",
    summary:
      "An outside system's signed webhook: a hint to fetch sooner. Always 204; the body is only used to check the signature",
    tags: TAGS,
    access: { public: true },
    request: { params: IntegrationHookParamsSchema },
    response: z.null(),
    status: 204,
    rateLimit: { max: 300, timeWindowMs: 60_000 },
  })
  async hook(
    @Param() params: { token: string },
    @Req() request: RawBodyRequest<FastifyRequest>,
  ): Promise<null> {
    await this.integrations.hook(params.token, request.headers, request.rawBody ?? Buffer.alloc(0));
    return null;
  }
}
