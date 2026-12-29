// SPDX-License-Identifier: AGPL-3.0-only
import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";

import { noPageStyles } from "./no-page-styles.js";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

tester.run("no-page-styles", noPageStyles, {
  valid: [
    `const a = <progress value={3} max={10} className="w-full" />;`,
    `"use client";\nconst a = <div style={{ width: "3%" }} />;`,
  ],
  invalid: [
    { code: `const a = <div style={{ width: "3%" }} />;`, errors: [{ messageId: "style" }] },
    {
      code: `import "server-only";\nconst a = <div style={{ width: "3%" }} />;`,
      errors: [{ messageId: "style" }],
    },
  ],
});
