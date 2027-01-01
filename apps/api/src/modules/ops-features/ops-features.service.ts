// SPDX-License-Identifier: AGPL-3.0-only
// The installation's functions, on or off (P3.46, ADR 0107). Every process
// has the choices in memory (InstallationFeatures); this is where they are
// made, so it reads the stored ones.
import { type ActorContext, audit, type Database, operatorActions, outbox } from "@laganda/db";
import type { InstallationFeatures } from "@laganda/server-kit/features";
import {
  featureChange,
  type FeatureChoices,
  type FeatureNeed,
  featureNeeds,
  featureRequires,
  hasConditions,
  INSTALLATION_FEATURES,
  type InstallationFeature,
  type OpsFeatureList,
  resolveFeatures,
  type SetOpsFeatureInput,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import * as repo from "./ops-features.repository.ts";

export class OpsFeaturesService {
  private readonly db: Database;
  private readonly features: InstallationFeatures;
  /** What is set up on the server: neither changes while it runs. */
  private readonly has: Readonly<Record<FeatureNeed, boolean>>;

  constructor(
    db: Database,
    deps: { features: InstallationFeatures; has: Readonly<Record<FeatureNeed, boolean>> },
  ) {
    this.db = db;
    this.features = deps.features;
    this.has = deps.has;
  }

  list(operator: ActorContext): Promise<OpsFeatureList> {
    return this.db.withActor(operator, async (tx) => this.toList(await repo.choices(tx)));
  }

  async set(
    operator: ActorContext,
    feature: InstallationFeature,
    input: SetOpsFeatureInput,
  ): Promise<OpsFeatureList> {
    const { env } = this.features;
    const { list, changed } = await this.db.withActor(operator, async (tx) => {
      // One at a time: what a choice turns on depends on the others.
      await repo.lock(tx);
      const rows = await repo.choices(tx);
      const choices = choicesOf(rows);
      const from = choices[feature] ?? "env";
      if (from === input.choice) return { list: this.toList(rows), changed: false };
      const { on } = featureChange(env, choices, feature, input.choice);
      if (input.choice === "on" && this.missing(feature, choices).length > 0) {
        throw new DomainError("feature_missing");
      }
      // Also those that come along, and when `.env` is what turns it on.
      const conditions = on.some(hasConditions);
      if (conditions && !input.confirmed) throw new DomainError("feature_unconfirmed");

      const row = await repo.save(tx, feature, input.choice);
      const change = { action: "platform.feature.changed", resourceType: "feature" } as const;
      await audit.record(tx, {
        ...change,
        resourceId: row.id,
        changedFields: [
          feature,
          `from:${from}`,
          `to:${input.choice}`,
          ...(conditions ? ["confirmed"] : []),
        ],
      });
      // No typed reason: the change says what it is.
      await operatorActions.record(tx, { ...change, resourceId: row.id, reason: null });
      const now = { ...choices, [feature]: input.choice };
      await outbox.publish(tx, "ops.feature.changed", {
        feature,
        on: resolveFeatures(env, now)[feature],
      });
      return {
        list: this.toList([...rows.filter((r) => r.feature !== feature), row]),
        changed: true,
      };
    });
    // Here before the answer, the other processes in a moment.
    if (changed) await this.features.changed();
    return list;
  }

  /** What has to be there before the function works: other functions, and the server's setup. */
  private missing(feature: InstallationFeature, choices: FeatureChoices): string[] {
    const states = resolveFeatures(this.features.env, choices);
    return [
      ...featureRequires(feature).filter((f) => !states[f]),
      ...featureNeeds(feature).filter((need) => !this.has[need]),
    ];
  }

  private toList(rows: repo.FeatureRow[]): OpsFeatureList {
    const { env } = this.features;
    const choices = choicesOf(rows);
    const states = resolveFeatures(env, choices);
    return {
      items: INSTALLATION_FEATURES.map((feature) => {
        const row = rows.find((r) => r.feature === feature);
        const missing = this.missing(feature, choices);
        return {
          feature,
          on: states[feature] && missing.length === 0,
          choice: choices[feature] ?? "env",
          env: env[feature],
          missing,
          changedAt: row?.changedAt ?? null,
          changedBy: row?.changedBy ?? null,
        };
      }),
    };
  }
}

const choicesOf = (rows: repo.FeatureRow[]): FeatureChoices =>
  Object.fromEntries(rows.map((r) => [r.feature, r.choice]));
