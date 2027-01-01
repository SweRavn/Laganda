// SPDX-License-Identifier: AGPL-3.0-only
// Known vulnerabilities in what this server runs (S.8, ADR 0111), for
// operators with `maintenance`. The worker looks every night; this reads what
// it found. Nothing can be changed here: a fix comes as a new version.
import {
  type OpsVulnerabilities,
  OpsVulnerabilitiesSchema,
  type PageQuery,
  PageQuerySchema,
} from "@laganda/shared";
import { Controller, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  operatorActor,
  type RequestAuthorization,
} from "../authorization/index.ts";
import { VulnerabilitiesService } from "./vulnerabilities.service.ts";

@Controller()
export class VulnerabilitiesController {
  private readonly vulnerabilities: VulnerabilitiesService;

  constructor(vulnerabilities: VulnerabilitiesService) {
    this.vulnerabilities = vulnerabilities;
  }

  @Endpoint({
    method: "GET",
    path: "ops/vulnerabilities",
    summary:
      "Known vulnerabilities in the libraries this server runs, those that may matter first; when the server last looked, and whether that look got through",
    tags: ["ops"],
    access: { permission: "ops.maintenance.read", resource: "platform" },
    request: { query: PageQuerySchema },
    response: OpsVulnerabilitiesSchema,
  })
  read(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PageQuery,
  ): Promise<OpsVulnerabilities> {
    return this.vulnerabilities.read(operatorActor(authz.context), query);
  }
}
