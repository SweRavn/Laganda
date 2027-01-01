// SPDX-License-Identifier: AGPL-3.0-only
// "Is this club allowed to use X, and how much?" (CLAUDE.md rule 11): the only
// way features ask, whether billing is off (self-hosted) or on (hosted). Also
// enforces the club's access state for every club request: read-only clubs
// refuse changes, suspended clubs everything but exports (ADR 0013).

import { type Database, sql } from "@laganda/db";
import {
  type ClubAccessState,
  type EntitlementFeature,
  type EntitlementLimit,
  type EntitlementsResponse,
  withRequirements,
} from "@laganda/shared";

import type { EntitlementsCache } from "../../platform/entitlements/entitlements.cache.ts";
import type {
  ClubEntitlementsBase,
  EntitlementSource,
} from "../../platform/entitlements/entitlements.source.ts";
import { ProblemError } from "../../platform/http/problem-error.ts";

export interface ClubEntitlements extends ClubEntitlementsBase {
  accessState: ClubAccessState;
  /** Who restricted the club (P1.13): an operator or billing (non-payment). */
  accessStateSource: "operator" | "billing" | null;
}

/** How an endpoint treats restricted clubs (EndpointOptions.clubAccess). */
export type ClubAccessRule = "default" | "export" | "exempt";

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export class EntitlementsService {
  private readonly db: Database;
  private readonly source: EntitlementSource;
  private readonly cache: EntitlementsCache<ClubEntitlements>;
  private readonly enabled: (feature: EntitlementFeature) => boolean;
  readonly billingEnabled: boolean;

  constructor(
    db: Database,
    source: EntitlementSource,
    cache: EntitlementsCache<ClubEntitlements>,
    options: { enabled: (feature: EntitlementFeature) => boolean; billingEnabled: boolean },
  ) {
    this.db = db;
    this.source = source;
    this.cache = cache;
    this.enabled = options.enabled;
    this.billingEnabled = options.billingEnabled;
  }

  /** Whether the feature is on for the whole installation now (`.env` and the console, ADR 0107). */
  isEnabled(feature: EntitlementFeature): boolean {
    return this.enabled(feature);
  }

  async snapshot(clubId: string): Promise<ClubEntitlements> {
    const club = await this.plan(clubId);
    return { ...club, features: this.withInstallation(club.features) };
  }

  /** The club's own, of what the installation has on at this moment: that is never cached. */
  private withInstallation(
    own: Record<EntitlementFeature, boolean>,
  ): Record<EntitlementFeature, boolean> {
    const features = { ...own };
    for (const feature of Object.keys(features) as EntitlementFeature[]) {
      features[feature] &&= this.enabled(feature);
    }
    return withRequirements(features);
  }

  /** What the club has if the installation has everything on: kept for a minute. */
  private plan(clubId: string): Promise<ClubEntitlements> {
    return this.cache.get(clubId, async () => {
      const [base, { accessState, accessStateSource }] = await Promise.all([
        this.source.load(clubId),
        this.loadAccessState(clubId),
      ]);
      return { ...base, accessState, accessStateSource };
    });
  }

  async has(clubId: string, feature: EntitlementFeature): Promise<boolean> {
    return this.enabled(feature) && (await this.snapshot(clubId)).features[feature];
  }

  /**
   * For a service in the middle of a transaction, which must not open
   * another: what the request's guard has just read, or `true` when nothing
   * is known (a job asks `has` before its transaction).
   */
  known(clubId: string, feature: EntitlementFeature): boolean {
    if (!this.enabled(feature)) return false;
    const own = this.cache.peek(clubId)?.features;
    return own ? this.withInstallation(own)[feature] : true;
  }

  /** The limit's value, null for unlimited. */
  async limit(clubId: string, key: EntitlementLimit): Promise<number | null> {
    return (await this.snapshot(clubId)).limits[key];
  }

  invalidate(clubId: string): Promise<void> {
    return this.cache.invalidate(clubId);
  }

  /**
   * The club checks for a request (AuthGuard, after authorization): the
   * access state, then the endpoint's entitlement.
   */
  async enforce(request: {
    clubId: string | null;
    method: string;
    feature: EntitlementFeature | undefined;
    clubAccess: ClubAccessRule;
  }): Promise<void> {
    const { clubId, feature } = request;
    if (feature && !this.enabled(feature)) throw new ProblemError("not-found");
    if (!clubId) {
      // A programming error: @RequiresEntitlement needs a club, group or person resource.
      if (feature) throw new Error("@RequiresEntitlement needs an endpoint resource in a club");
      return;
    }
    const club = await this.snapshot(clubId);
    if (request.clubAccess !== "exempt") {
      if (club.accessState === "suspended" && request.clubAccess !== "export") {
        throw new ProblemError("club-suspended");
      }
      if (
        club.accessState === "read_only" &&
        request.clubAccess !== "export" &&
        !READ_METHODS.has(request.method.toUpperCase())
      ) {
        throw new ProblemError("club-read-only");
      }
    }
    if (feature && !club.features[feature]) {
      throw new ProblemError("entitlement-required", { detail: feature });
    }
  }

  async response(clubId: string): Promise<EntitlementsResponse> {
    const club = await this.snapshot(clubId);
    return {
      features: club.features,
      limits: club.limits,
      accessState: club.accessState,
      billingEnabled: this.billingEnabled,
      plan: club.plan,
      subscriptionStatus: club.subscriptionStatus,
      trialEndsAt: club.trialEndsAt?.toISOString() ?? null,
      ...(this.billingEnabled
        ? {
            pastDueSince: club.pastDueSince?.toISOString() ?? null,
            accessStateSource: club.accessStateSource,
          }
        : {}),
    };
  }

  private async loadAccessState(clubId: string): Promise<{
    accessState: ClubAccessState;
    accessStateSource: "operator" | "billing" | null;
  }> {
    const { rows } = await this.db.withSystem("entitlements:load", { clubId }, (tx) =>
      tx.execute<{
        access_state: ClubAccessState;
        access_state_source: "operator" | "billing" | null;
      }>(sql`SELECT access_state, access_state_source FROM clubs WHERE id = ${clubId}`),
    );
    return {
      accessState: rows[0]?.access_state ?? "active",
      accessStateSource: rows[0]?.access_state_source ?? null,
    };
  }
}
