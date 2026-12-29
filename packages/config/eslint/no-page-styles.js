// SPDX-License-Identifier: AGPL-3.0-only

/**
 * A `style` attribute that the server writes into the page is refused by the
 * browser: the content security policy lets in style sheets, not styles in
 * the markup (apps/web/src/server/security-headers.ts). In development they
 * are let in, so nobody sees it before production. Only code that runs in the
 * browser may set one, for something that is drawn there.
 *
 * @type {import("eslint").Rule.RuleModule}
 */
export const noPageStyles = {
  meta: {
    type: "problem",
    docs: { description: "Forbid style attributes in what the server renders" },
    schema: [],
    messages: {
      style:
        "Production's security policy drops this style: use a class, <progress>, or an attribute of an SVG.",
    },
  },
  create(context) {
    const inBrowser = context.sourceCode.ast.body.some(
      (statement) => statement.directive === "use client",
    );
    if (inBrowser) return {};
    return {
      'JSXAttribute[name.name="style"]'(node) {
        context.report({ node, messageId: "style" });
      },
    };
  },
};
