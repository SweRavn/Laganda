// SPDX-License-Identifier: AGPL-3.0-only
// The installation's functions (P3.46, ADR 0107): each has a FEATURE_* value
// in `.env`, where it starts, and may have a choice in the operators' console,
// which then counts. What a club or a person uses is still theirs. Asked for
// through InstallationFeatures (@laganda/server-kit/features), never read from
// the configuration (lint rule `laganda/no-feature-env`).
import { ENTITLEMENT_FEATURES } from "../entitlements.ts";
import { z } from "../zod.ts";

export const INSTALLATION_FEATURES = [
  ...ENTITLEMENT_FEATURES,
  // Film for the team's own learning (P4.1, ADR 0090).
  "film",
  // "Min träning" and friends in it (P3.25, ADR 0082): the person's, not the club's.
  "my_training",
  "training_friends",
  // Plans for one person's development (P3.41, ADR 0103).
  "development_plans",
  // The forums between clubs (P3.42, ADR 0104).
  "forum",
  // Which functions are opened, for the operators' statistics (P3.48, ADR 0109).
  "use_statistics",
  // The nightly look for known vulnerabilities in what the server runs (S.8, ADR 0111).
  "vulnerability_watch",
] as const;
export type InstallationFeature = (typeof INSTALLATION_FEATURES)[number];

export const isInstallationFeature = (value: string): value is InstallationFeature =>
  (INSTALLATION_FEATURES as readonly string[]).includes(value);

/**
 * On unless `.env` says no, like the functions of the clubs' plans: it reads a
 * public list and sends nothing, so nothing has to be done before it is used.
 */
export const FEATURES_ON_FROM_START: readonly InstallationFeature[] = ["vulnerability_watch"];

/** The variable in `.env` that a function starts from. */
export const installationFeatureVariable = (feature: InstallationFeature) =>
  `FEATURE_${feature.toUpperCase() as Uppercase<InstallationFeature>}` as const;

/** What a function needs besides other functions: set up on the server, not in the console. */
export const FEATURE_NEEDS = ["film_storage", "calendar_key"] as const;
export type FeatureNeed = (typeof FEATURE_NEEDS)[number];

interface FeatureFacts {
  /** Off whenever one of these is, whatever is chosen for itself. */
  requires?: readonly InstallationFeature[];
  /** Cannot be turned on without them. */
  needs?: readonly FeatureNeed[];
  /**
   * What has to be done before it is used, from its impact assessment
   * (texts: `opsFeatures.conditions.<feature>.<condition>`). Said, not checked.
   */
  conditions?: readonly string[];
}

const FACTS: Partial<Record<InstallationFeature, FeatureFacts>> = {
  member_fees: { requires: ["payments"] },
  calendar_feeds: { needs: ["calendar_key"] },
  // docs/dpia-public-pages.md, section 7.
  public_pages: { conditions: ["lawyer", "norway", "notice"] },
  // docs/dpia-video.md, section 9.
  film: {
    requires: ["streaming"],
    needs: ["film_storage"],
    conditions: ["federations", "lawyer", "young", "notice"],
  },
  // docs/dpia-my-training.md, sections 10 and 12.
  my_training: { conditions: ["notice", "lawyer"] },
  // docs/dpia-my-training.md, section 14.
  training_friends: {
    requires: ["my_training"],
    conditions: ["notice", "lawyer", "reports"],
  },
  // docs/dpia-development-plan.md, section 10.
  development_plans: { conditions: ["lawyer", "notice", "asked"] },
  // docs/dpia-forum.md, section 9.
  forum: { conditions: ["lawyer", "notice", "moderators", "trial"] },
  // docs/adr/0109-statistics-without-following-anybody.md, point 7.
  use_statistics: { conditions: ["notice", "lawyer"] },
};

export const featureRequires = (feature: InstallationFeature): readonly InstallationFeature[] =>
  FACTS[feature]?.requires ?? [];
export const featureNeeds = (feature: InstallationFeature): readonly FeatureNeed[] =>
  FACTS[feature]?.needs ?? [];
/** Those that whoever turns them on has to have read something first. */
export type FeatureWithConditions =
  | "public_pages"
  | "film"
  | "my_training"
  | "training_friends"
  | "development_plans"
  | "forum"
  | "use_statistics";
export const hasConditions = (feature: InstallationFeature): feature is FeatureWithConditions =>
  featureConditions(feature).length > 0;
export const featureConditions = (feature: InstallationFeature): readonly string[] =>
  FACTS[feature]?.conditions ?? [];

/** The functions as the console's page groups them. */
export const FEATURE_GROUPS = {
  clubs: [
    "chat",
    "documents",
    "calendar_feeds",
    "public_pages",
    "sponsors",
    "facility_booking",
    "automations",
  ],
  money: ["finance", "accounting", "payments", "member_fees"],
  training: ["my_training", "training_friends", "development_plans", "streaming", "film"],
  between: ["forum"],
  operations: ["use_statistics", "vulnerability_watch"],
} as const satisfies Record<string, readonly InstallationFeature[]>;

/** `env`: as in `.env`, also where nobody has chosen anything. */
export const FEATURE_CHOICES = ["env", "on", "off"] as const;
export type FeatureChoice = (typeof FEATURE_CHOICES)[number];

export type FeatureStates = Record<InstallationFeature, boolean>;
export type FeatureChoices = Partial<Record<InstallationFeature, FeatureChoice>>;

/** What is on: the console's choice before `.env`, and nothing without what it requires. */
export function resolveFeatures(env: FeatureStates, choices: FeatureChoices): FeatureStates {
  const chosen = (feature: InstallationFeature): boolean => {
    const choice = choices[feature] ?? "env";
    return choice === "env" ? env[feature] : choice === "on";
  };
  const isOn = (feature: InstallationFeature): boolean =>
    chosen(feature) && featureRequires(feature).every(isOn);
  return Object.fromEntries(INSTALLATION_FEATURES.map((f) => [f, isOn(f)])) as FeatureStates;
}

/** What one choice changes: the function itself, and those that need it. */
export function featureChange(
  env: FeatureStates,
  choices: FeatureChoices,
  feature: InstallationFeature,
  choice: FeatureChoice,
): { on: InstallationFeature[]; off: InstallationFeature[] } {
  const before = resolveFeatures(env, choices);
  const after = resolveFeatures(env, { ...choices, [feature]: choice });
  return {
    on: INSTALLATION_FEATURES.filter((f) => after[f] && !before[f]),
    off: INSTALLATION_FEATURES.filter((f) => before[f] && !after[f]),
  };
}

/** Valkey pub/sub channel: the choices have changed, read them again. Names the process that says so, nothing more. */
export const FEATURES_CHANGED_CHANNEL = "installation-features:changed";
/** How often every process reads them anyway, in case the message is lost. */
export const FEATURES_READ_SECONDS = 20;

export const OpsFeatureParamsSchema = z.object({ feature: z.enum(INSTALLATION_FEATURES) });

export const SetOpsFeatureSchema = z
  .object({
    choice: z.enum(FEATURE_CHOICES),
    /** Whoever turns on a function with conditions has read them. */
    confirmed: z.boolean().default(false),
  })
  .strict()
  .openapi("SetOpsFeature");
export type SetOpsFeatureInput = z.infer<typeof SetOpsFeatureSchema>;

export const OpsFeatureSchema = z
  .object({
    feature: z.string().openapi({ example: "forum" }),
    /** Whether it works now, with what it requires and needs. */
    on: z.boolean(),
    choice: z.enum(FEATURE_CHOICES),
    /** What `.env` says. */
    env: z.boolean(),
    /** What has to be there first: other functions, and what is set up on the server. */
    missing: z.array(z.string()),
    /** The last choice in the console; null where nobody has made one. */
    changedAt: z.iso.datetime().nullable(),
    /** An operator's name in the console; null without one. */
    changedBy: z.string().nullable(),
  })
  .openapi("OpsFeature");
export type OpsFeature = z.infer<typeof OpsFeatureSchema>;

export const OpsFeatureListSchema = z
  .object({ items: z.array(OpsFeatureSchema) })
  .openapi("OpsFeatureList");
export type OpsFeatureList = z.infer<typeof OpsFeatureListSchema>;
