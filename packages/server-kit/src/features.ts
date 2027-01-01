// SPDX-License-Identifier: AGPL-3.0-only
// Which of the installation's functions are on now (P3.46, ADR 0107), for the
// API and the worker. The console's choices are kept in memory and asked for
// with a plain, synchronous question: no request and no job reads them from
// the database. They are read again when another process says that they have
// changed, and every FEATURES_READ_SECONDS in case that message is lost.
//
// Ask when it is needed. A copy taken at construction is wrong after the
// first change: give services `() => features.isOn("forum")` (`Switch`).

import {
  type FeatureChoices,
  FEATURES_CHANGED_CHANNEL,
  type FeatureStates,
  hasConditions,
  INSTALLATION_FEATURES,
  type InstallationFeature,
  installationFeatureVariable,
  resolveFeatures,
} from "@laganda/shared";

import { InstallationSettings, type InstallationSettingsOptions } from "./installation-settings.ts";

/** On or off for good (seeds and tests), or a question asked each time. */
export type Switch = boolean | (() => boolean);
export const isSwitchedOn = (value: Switch): boolean =>
  typeof value === "function" ? value() : value;

type FeatureVariables = Record<ReturnType<typeof installationFeatureVariable>, boolean>;

/** What `.env` says: the one place that reads FEATURE_* (lint rule `laganda/no-feature-env`). */
export const featuresFromEnv = (config: FeatureVariables): FeatureStates =>
  Object.fromEntries(
    INSTALLATION_FEATURES.map((f) => [f, config[installationFeatureVariable(f)]]),
  ) as FeatureStates;

export interface InstallationFeaturesOptions extends InstallationSettingsOptions<FeatureChoices> {
  env: FeatureStates;
}

export class InstallationFeatures extends InstallationSettings<
  FeatureChoices,
  InstallationFeaturesOptions
> {
  readonly env: FeatureStates;
  private readonly listeners: ((on: FeatureStates) => void)[] = [];
  private states: FeatureStates;

  constructor(options: InstallationFeaturesOptions) {
    super(FEATURES_CHANGED_CHANNEL, options);
    this.env = options.env;
    // Not known what the console says: what an assessment has conditions for waits.
    this.states = resolveFeatures(
      options.env,
      this.known
        ? {}
        : Object.fromEntries(INSTALLATION_FEATURES.filter(hasConditions).map((f) => [f, "off"])),
    );
  }

  isOn(feature: InstallationFeature): boolean {
    return this.states[feature];
  }

  /** Calls `listener` whenever something is turned on or off in this process. */
  onChange(listener: (on: FeatureStates) => void): void {
    this.listeners.push(listener);
  }

  protected adopt(choices: FeatureChoices): void {
    const before = this.states;
    const after = resolveFeatures(this.env, choices);
    this.states = after;
    const changed = INSTALLATION_FEATURES.filter((f) => before[f] !== after[f]);
    if (changed.length === 0) return;
    this.options.logger?.info(
      { on: changed.filter((f) => after[f]), off: changed.filter((f) => before[f]) },
      "functions turned on or off",
    );
    for (const listener of this.listeners) listener(after);
  }

  protected unread(error: unknown): void {
    this.options.logger?.warn(
      { err: error, known: this.known },
      "could not read which functions are on",
    );
  }
}
