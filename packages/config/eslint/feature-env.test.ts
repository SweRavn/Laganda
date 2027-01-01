// SPDX-License-Identifier: AGPL-3.0-only
import { RuleTester } from "eslint";
import { describe, it } from "vitest";

import { noFeatureEnv } from "./feature-env.js";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const ruleTester = new RuleTester({ languageOptions: { ecmaVersion: 2023, sourceType: "module" } });

ruleTester.run("no-feature-env", noFeatureEnv, {
  valid: [
    'if (features.isOn("forum")) show();',
    // Flags for the app, not a function of the installation.
    "parseFeatureFlags(config.FEATURE_FLAGS);",
    // Tests and tools say what an installation starts with.
    'const env = { FEATURE_FORUM: "true" };',
  ],
  invalid: [
    {
      code: "const on = config.FEATURE_FORUM;",
      errors: [{ messageId: "read", data: { name: "FEATURE_FORUM" } }],
    },
    { code: "process.env.FEATURE_FILM === 'true';", errors: [{ messageId: "read" }] },
    { code: 'config["FEATURE_FILM"];', errors: [{ messageId: "read" }] },
    { code: "const { FEATURE_CHAT, LOG_LEVEL } = config;", errors: [{ messageId: "read" }] },
    { code: "config[installationFeatureVariable(f)];", errors: [{ messageId: "variable" }] },
    { code: "config[`FEATURE_${f}`];", errors: [{ messageId: "variable" }] },
  ],
});
