// SPDX-License-Identifier: AGPL-3.0-only
// What the endpoints of a plan share: the permission each declares, and the
// plan that the policy let the caller into with what they may do in it.
import {
  type DevelopmentPlanResource,
  type DevelopmentRights,
  developmentRights,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";

/** A plan the endpoint's policy let the caller into, and what they may do in it. */
export interface PlanAccess {
  plan: DevelopmentPlanResource;
  rights: DevelopmentRights;
}

export const TAGS = ["development-plans"];

export const plan = (
  permission:
    | "read"
    | "consent"
    | "decide"
    | "teams"
    | "propose"
    | "write"
    | "converse"
    | "draft"
    | "end"
    | "download",
) => ({ permission: `development_plan.${permission}`, resource: "development_plan" }) as const;

export function accessOf(authz: RequestAuthorization): PlanAccess {
  const resource = resourceOf(authz, "development_plan");
  return { plan: resource, rights: developmentRights(authz.actor, resource) };
}
export const of = (authz: RequestAuthorization) => {
  const access = accessOf(authz);
  return [tenantContext(authz, access.plan.clubId), access] as const;
};
