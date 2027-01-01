// SPDX-License-Identifier: AGPL-3.0-only
// Keys to services outside and the mail server (P3.47, ADR 0108), for operators
// with `secrets`, a second factor and, for a change, a recent login. No answer
// contains a value or anything about one.
import {
  type ConfirmMailInput,
  ConfirmMailSchema,
  type MailServer,
  MailServerSchema,
  OpsSecretParamsSchema,
  type OpsSecrets,
  OpsSecretsSchema,
  type RestoreMailInput,
  RestoreMailSchema,
  type SetOpsSecretInput,
  SetOpsSecretSchema,
  type TypedSecret,
} from "@laganda/shared";
import { Body, Controller, Param } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { OPERATOR_RECENT_LOGIN_MINUTES, RecentAuth } from "../../platform/http/recent-auth.ts";
import {
  CurrentAuthorization,
  operatorActor,
  type RequestAuthorization,
} from "../authorization/index.ts";
import { MailServerService } from "./mail-server.service.ts";
import { OpsSecretsService } from "./ops-secrets.service.ts";

const TAGS = ["ops"];
const ACCESS = { permission: "ops.secrets.manage", resource: "platform" } as const;

@Controller()
export class OpsSecretsController {
  private readonly secrets: OpsSecretsService;
  private readonly mail: MailServerService;

  constructor(secrets: OpsSecretsService, mail: MailServerService) {
    this.secrets = secrets;
    this.mail = mail;
  }

  @Endpoint({
    method: "GET",
    path: "ops/secrets",
    summary: "Which secrets are set and from where; never a value",
    tags: TAGS,
    access: ACCESS,
    response: OpsSecretsSchema,
  })
  list(@CurrentAuthorization() authz: RequestAuthorization): Promise<OpsSecrets> {
    return this.secrets.list(operatorActor(authz.context));
  }

  @Endpoint({
    method: "PUT",
    path: "ops/secrets/:name",
    summary: "Type in a key to a service outside; it goes before `.env`",
    tags: TAGS,
    access: ACCESS,
    request: { params: OpsSecretParamsSchema, body: SetOpsSecretSchema },
    response: OpsSecretsSchema,
  })
  @RecentAuth(OPERATOR_RECENT_LOGIN_MINUTES)
  set(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("name") name: TypedSecret,
    @Body() body: SetOpsSecretInput,
  ): Promise<OpsSecrets> {
    return this.secrets.set(operatorActor(authz.context), name, body.value);
  }

  @Endpoint({
    method: "DELETE",
    path: "ops/secrets/:name",
    summary: "Back to `.env`: the key that was typed in is deleted",
    tags: TAGS,
    access: ACCESS,
    request: { params: OpsSecretParamsSchema },
    response: OpsSecretsSchema,
  })
  @RecentAuth(OPERATOR_RECENT_LOGIN_MINUTES)
  clear(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("name") name: TypedSecret,
  ): Promise<OpsSecrets> {
    return this.secrets.clear(operatorActor(authz.context), name);
  }

  @Endpoint({
    method: "POST",
    path: "ops/secrets/mail/trial",
    summary: "Try a mail server: a code is sent to the caller through it",
    tags: TAGS,
    access: ACCESS,
    request: { body: MailServerSchema },
    status: 200,
    response: OpsSecretsSchema,
  })
  @RecentAuth(OPERATOR_RECENT_LOGIN_MINUTES)
  async try(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: MailServer,
  ): Promise<OpsSecrets> {
    const operator = operatorActor(authz.context);
    await this.mail.try(operator, body);
    return this.secrets.list(operator);
  }

  @Endpoint({
    method: "POST",
    path: "ops/secrets/mail/confirm",
    summary: "The code in the trial message: the mail server counts from now on",
    tags: TAGS,
    access: ACCESS,
    request: { body: ConfirmMailSchema },
    status: 200,
    response: OpsSecretsSchema,
  })
  @RecentAuth(OPERATOR_RECENT_LOGIN_MINUTES)
  async confirm(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: ConfirmMailInput,
  ): Promise<OpsSecrets> {
    const operator = operatorActor(authz.context);
    await this.mail.confirm(operator, body.code);
    return this.secrets.list(operator);
  }

  @Endpoint({
    method: "POST",
    path: "ops/secrets/mail/restore",
    summary: "Back to the mail server before the last change, or to `.env`",
    tags: TAGS,
    access: ACCESS,
    request: { body: RestoreMailSchema },
    status: 200,
    response: OpsSecretsSchema,
  })
  @RecentAuth(OPERATOR_RECENT_LOGIN_MINUTES)
  async restore(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: RestoreMailInput,
  ): Promise<OpsSecrets> {
    const operator = operatorActor(authz.context);
    await this.mail.restore(operator, body.to);
    return this.secrets.list(operator);
  }
}
