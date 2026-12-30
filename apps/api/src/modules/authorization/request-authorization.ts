// SPDX-License-Identifier: AGPL-3.0-only
// What the authorization module attaches to a request: the actor (relations
// loaded once per request), the context for domain services (records actor
// and on-behalf-of in history and audit), the resource the endpoint's policy
// was checked against, and per-request memos.

import type { ActorContext, TenantContext } from "@laganda/db";
import type { Permission } from "@laganda/shared";
import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { FastifyRequest } from "fastify";

import type { Principal } from "../../platform/http/principal.ts";
import { ProblemError } from "../../platform/http/problem-error.ts";
import type { PictureRules } from "./authorization-cache.ts";
import type { Resource, Resources } from "./policy.ts";
import type { Actor } from "./relationship-set.ts";

export interface RequestAuthorization {
  principal: Principal;
  actor: Actor;
  /** For domain services: the logged-in person, and the ward when acting on behalf. */
  context: ActorContext;
  /** The resource the endpoint's permission was checked against. */
  resource: Resource | null;
  /** Protected sets per club, loaded at most once per request. */
  protectedSets: Map<string, Promise<ReadonlySet<string>>>;
  /** Picture rules per club (P3.3), loaded at most once per request; absent in older callers. */
  pictureRules?: Map<string, Promise<PictureRules>>;
  /**
   * People whose names the caller does not get although they were there: the
   * players of a team that has left a group for one occasion (ADR 0101
   * decision 12). Set with the resource; hidden by PersonVisibility.
   */
  withheld?: ReadonlySet<string>;
  /** The caller's authorization version (x-authz-version, P1.15 A2). */
  authzVersion?: string;
  /** The reader's languages (Accept-Language), for a word that stands for somebody in a text. */
  language?: string | undefined;
}

declare module "fastify" {
  interface FastifyRequest {
    authz?: RequestAuthorization;
  }
}

/** The service context in a club (for withTenant). */
export function tenantContext(
  authorization: RequestAuthorization,
  clubId: string,
  options: { viewerPrivileged?: boolean } = {},
): TenantContext {
  return {
    ...authorization.context,
    clubId,
    ...(options.viewerPrivileged ? { viewerPrivileged: true } : {}),
  };
}

/**
 * What the caller holds in a club, for a service that must ask while it
 * writes. Nothing when they act for a child.
 */
export function holdsIn(
  authorization: RequestAuthorization,
  clubId: string,
): (permission: Permission) => boolean {
  const { actor } = authorization;
  return (permission) => !actor.onBehalfOf && actor.holds(permission, clubId);
}

/** The checked resource of the expected kind (set by the guard for permission endpoints). */
export function resourceOf<K extends keyof Resources>(
  authorization: RequestAuthorization,
  kind: K,
): Resources[K] {
  const resource = authorization.resource;
  if (resource?.kind !== kind) throw new Error(`endpoint has no ${kind} resource`);
  return resource as Resources[K];
}

/** The request's authorization (endpoints with access `authenticated` or a permission). */
export const CurrentAuthorization = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): RequestAuthorization => {
    const authorization = ctx.switchToHttp().getRequest<FastifyRequest>().authz;
    if (!authorization) throw new ProblemError("unauthenticated");
    return authorization;
  },
);

/** The service context an operator acts in (row-level security: app.is_platform_operator()). */
export const operatorTenant = (
  context: { personId?: string | null; requestId?: string | null },
  clubId: string,
): TenantContext => ({
  actorKind: "operator",
  personId: context.personId ?? null,
  requestId: context.requestId ?? null,
  clubId,
});

/** An operator acting outside a club (global tables, e.g. club creation requests). */
export const operatorActor = (context: {
  personId?: string | null;
  requestId?: string | null;
}): ActorContext => ({
  actorKind: "operator",
  personId: context.personId ?? null,
  requestId: context.requestId ?? null,
});
