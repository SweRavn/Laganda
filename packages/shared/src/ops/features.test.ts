// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { ENTITLEMENT_REQUIRES } from "../entitlements.ts";
import {
  FEATURE_GROUPS,
  featureChange,
  featureRequires,
  type FeatureStates,
  hasConditions,
  INSTALLATION_FEATURES,
  resolveFeatures,
} from "./features.ts";

const env = (on: boolean, but: Partial<FeatureStates> = {}) => ({
  ...(Object.fromEntries(INSTALLATION_FEATURES.map((f) => [f, on])) as FeatureStates),
  ...but,
});

describe("the installation's functions", () => {
  it("are as in .env until the console says otherwise", () => {
    expect(resolveFeatures(env(true, { chat: false }), {})).toEqual(env(true, { chat: false }));
    const chosen = resolveFeatures(env(false, { chat: true, forum: true }), {
      chat: "off",
      documents: "on",
      forum: "env",
    });
    expect(chosen).toEqual(env(false, { documents: true, forum: true }));
  });

  it("are off without what they require, and come back with it", () => {
    const states = resolveFeatures(env(true), { my_training: "off", payments: "off" });
    expect(states).toMatchObject({
      my_training: false,
      training_friends: false,
      member_fees: false,
      film: true,
    });
    expect(featureChange(env(true), {}, "my_training", "off")).toEqual({
      on: [],
      off: ["my_training", "training_friends"],
    });
    expect(featureChange(env(true), { my_training: "off" }, "my_training", "env")).toEqual({
      on: ["my_training", "training_friends"],
      off: [],
    });
    expect(featureChange(env(true), {}, "chat", "on")).toEqual({ on: [], off: [] });
  });

  it("have conditions where their impact assessments say so", () => {
    expect(INSTALLATION_FEATURES.filter(hasConditions)).toEqual([
      "public_pages",
      "film",
      "my_training",
      "training_friends",
      "development_plans",
      "forum",
      "use_statistics",
    ]);
  });

  it("are each in one group, and require what the entitlements do", () => {
    expect(Object.values(FEATURE_GROUPS).flat().sort()).toEqual([...INSTALLATION_FEATURES].sort());
    for (const [feature, needs] of Object.entries(ENTITLEMENT_REQUIRES)) {
      expect(featureRequires(feature as keyof FeatureStates)).toEqual(needs);
    }
  });
});
