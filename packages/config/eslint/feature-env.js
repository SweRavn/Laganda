// SPDX-License-Identifier: AGPL-3.0-only

const VARIABLE = /^FEATURE_(?!FLAGS$)[A-Z_]+$/;

/**
 * Nobody but the one place that knows both `.env` and the operators' choices
 * asks the configuration whether a function is on (P3.46, ADR 0107): what
 * `.env` says is only where it starts.
 *
 * @type {import("eslint").Rule.RuleModule}
 */
export const noFeatureEnv = {
  meta: {
    type: "problem",
    docs: { description: "Ask InstallationFeatures, not FEATURE_* (P3.46)" },
    schema: [],
    messages: {
      read: "Reads {{name}} from the configuration: the operators' console may say otherwise. Ask InstallationFeatures.isOn(...), each time it is needed (ADR 0107).",
      variable:
        "Only packages/server-kit/src/features.ts turns a function into its variable; ask InstallationFeatures.isOn(...) (ADR 0107).",
    },
  },
  create(context) {
    const nameOf = (key, computed) => {
      if (!key) return null;
      if (!computed && key.type === "Identifier") return key.name;
      return key.type === "Literal" && typeof key.value === "string" ? key.value : null;
    };
    const check = (node, name) => {
      if (name && VARIABLE.test(name)) {
        context.report({ node, messageId: "read", data: { name } });
      }
    };
    return {
      MemberExpression(node) {
        check(node, nameOf(node.property, node.computed));
      },
      // const { FEATURE_FORUM } = config; and as a parameter
      "ObjectPattern > Property"(node) {
        check(node, nameOf(node.key, node.computed));
      },
      TemplateElement(node) {
        if (node.value.raw.endsWith("FEATURE_")) context.report({ node, messageId: "variable" });
      },
      "CallExpression[callee.name='installationFeatureVariable']"(node) {
        context.report({ node, messageId: "variable" });
      },
    };
  },
};
