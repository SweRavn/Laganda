// SPDX-License-Identifier: AGPL-3.0-only
// A plugin is its manifest and the capabilities it implements. Every method
// takes and returns JSON and is asynchronous, so the same plugin can later
// run out of process behind HTTP (ADR 0051 decision 2).

import type { BookingSystem } from "./booking-systems.ts";
import type { BackgroundChecks } from "./checks.ts";
import type { GrantReporting } from "./grants.ts";
import { integrationProblems } from "./integrations.ts";
import { type Manifest, type ManifestInput, ManifestSchema } from "./manifest.ts";
import { newsSourceProblems, type NewsSources } from "./news.ts";
import type { Payments } from "./payments.ts";
import type { Payouts } from "./payouts.ts";

export interface Plugin {
  manifest: Manifest;
  grantReporting?: GrantReporting;
  backgroundChecks?: BackgroundChecks;
  payments?: Payments;
  /** 1.2.0 (P3.19): a site's news, global sources fetched once for all clubs. */
  newsSources?: NewsSources;
  /** 1.3.0 (P3.9): paying people from the club's account. */
  payouts?: Payouts;
  /** 1.6.0 (P3.15): places in somebody else's booking system. */
  bookingSystem?: BookingSystem;
}

/** Declares a plugin; the manifest is parsed here, so defaults are filled and mistakes found at start. */
export function definePlugin(plugin: {
  manifest: ManifestInput;
  grantReporting?: GrantReporting;
  backgroundChecks?: BackgroundChecks;
  payments?: Payments;
  newsSources?: NewsSources;
  payouts?: Payouts;
  bookingSystem?: BookingSystem;
}): Plugin {
  return { ...plugin, manifest: ManifestSchema.parse(plugin.manifest) };
}

/** Problems with how a plugin's capabilities match its manifest (empty: fine). */
export function capabilityProblems(plugin: Plugin): string[] {
  const problems: string[] = [];
  const declared = new Set(plugin.manifest.capabilities);
  if (declared.has("grant-reporting") !== Boolean(plugin.grantReporting)) {
    problems.push("grant-reporting is declared but not implemented, or the other way round");
  }
  if (declared.has("background-checks") !== Boolean(plugin.backgroundChecks)) {
    problems.push("background-checks is declared but not implemented, or the other way round");
  }
  if (declared.has("payments") !== Boolean(plugin.payments)) {
    problems.push("payments is declared but not implemented, or the other way round");
  }
  if (declared.has("news-source") !== Boolean(plugin.newsSources)) {
    problems.push("news-source is declared but not implemented, or the other way round");
  }
  if (declared.has("payouts") !== Boolean(plugin.payouts)) {
    problems.push("payouts is declared but not implemented, or the other way round");
  }
  if (plugin.payouts && !plugin.manifest.data.includes("payeeIdentity")) {
    problems.push("payouts need the data field payeeIdentity");
  }
  if (plugin.newsSources) {
    problems.push(...newsSourceProblems(plugin.newsSources.sources, plugin.manifest.network));
  }
  if (declared.has("booking-system") !== Boolean(plugin.bookingSystem)) {
    problems.push("booking-system is declared but not implemented, or the other way round");
  }
  const { integration } = plugin.manifest;
  if (Boolean(integration) !== declared.has("booking-system")) {
    problems.push("an integration needs the integration section, and nothing else has one");
  }
  const { subscribe, unsubscribe } = plugin.bookingSystem ?? {};
  if ((integration?.webhooks ?? false) !== Boolean(subscribe && unsubscribe)) {
    problems.push("webhooks need subscribe() and unsubscribe(), and these need webhooks");
  }
  problems.push(...integrationProblems(plugin.manifest));
  return problems;
}
