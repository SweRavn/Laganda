// SPDX-License-Identifier: AGPL-3.0-only
// Where a club's entitlements come from (docs/hosting-and-billing.md):
// FlagsEntitlements with billing off (every enabled feature, no limits), or
// the billing module's PlanEntitlements with billing on. Chosen at startup.

import {
  BILLING_OFF_DEFAULTS,
  type EntitlementFeature,
  type EntitlementLimit,
  type InstallationFeature,
  type SubscriptionStatus,
} from "@laganda/shared";

export interface ClubEntitlementsBase {
  features: Record<EntitlementFeature, boolean>;
  limits: Record<EntitlementLimit, number | null>;
  plan: { key: string; name: string } | null;
  subscriptionStatus: SubscriptionStatus | null;
  trialEndsAt: Date | null;
  /** Billing (P1.13): since when an invoice is overdue. */
  pastDueSince?: Date | null;
}

export interface EntitlementSource {
  load(clubId: string): Promise<ClubEntitlementsBase>;
}

export const ENTITLEMENT_SOURCE = Symbol("ENTITLEMENT_SOURCE");

/**
 * Which of the clubs' features the installation has on now (ADR 0107), as a
 * question to ask each time. Film for the team's own learning is all of
 * `streaming` there is so far (P4.1 part A), so without `film` no club has the
 * feature: its routes answer 404 and the clients, which read the entitlements,
 * show nothing.
 */
export const enabledFeatures =
  (isOn: (feature: InstallationFeature) => boolean) =>
  (feature: EntitlementFeature): boolean =>
    isOn(feature) && (feature !== "streaming" || isOn("film"));

/** Billing off: every feature that the installation has on (EntitlementsService asks), no limits, no plan. */
export class FlagsEntitlements implements EntitlementSource {
  load(): Promise<ClubEntitlementsBase> {
    return Promise.resolve({
      features: { ...BILLING_OFF_DEFAULTS.features },
      limits: { ...BILLING_OFF_DEFAULTS.limits },
      plan: null,
      subscriptionStatus: null,
      trialEndsAt: null,
    });
  }
}
