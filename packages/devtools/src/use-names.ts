// SPDX-License-Identifier: AGPL-3.0-only
// The closed lists behind the statistics of use (P3.48 part B, ADR 0109):
// which help topics a page of the web or a screen of the app is about, and the
// names of the controls, which are the test ids written out in our own source.
// Only the API has them (apps/api/src/modules/statistics/use-names.ts): what
// somebody sends that is not in them is not stored. A test id put together from
// data (`row-${id}`) is not a name and is left out. A unit test compares the
// file with the source: run `pnpm statistics:names` after changing a test id.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { STATISTICS_CONTROL, STATISTICS_CONTROL_MAX } from "@laganda/shared";
import ts from "typescript";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
export const USE_NAMES_PATH = join(ROOT, "apps/api/src/modules/statistics/use-names.ts");

/** Where pages, screens and their parts are written. */
const SOURCES = ["apps/web/src", "apps/mobile/src", "packages/ui/src", "packages/editor/src"];
const CONTROL_NAMES = new Set(["data-testid", "testID", "testId", "tabBarButtonTestID"]);
const TOPIC_NAMES = new Set(["helpTopic"]);
/** A file without any of them need not be parsed. */
const ANY_NAME = new RegExp([...CONTROL_NAMES, ...TOPIC_NAMES].join("|"));

/** The texts an expression can be, when each is written out: "a", x ? "a" : "b", x ?? "a". */
function literals(node: ts.Expression | undefined): string[] {
  if (!node) return [];
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isParenthesizedExpression(node)) return literals(node.expression);
  if (ts.isConditionalExpression(node))
    return [...literals(node.whenTrue), ...literals(node.whenFalse)];
  if (ts.isBinaryExpression(node)) {
    const operator = node.operatorToken.kind;
    if (operator === ts.SyntaxKind.AmpersandAmpersandToken) return literals(node.right);
    if (operator === ts.SyntaxKind.QuestionQuestionToken || operator === ts.SyntaxKind.BarBarToken)
      return [...literals(node.left), ...literals(node.right)];
  }
  return [];
}

/** The control names and help topics written out in one file. */
export function namesIn(source: string): { controls: string[]; topics: string[] } {
  const controls: string[] = [];
  const topics: string[] = [];
  if (!ANY_NAME.test(source)) return { controls, topics };
  const add = (name: string, value: ts.Expression | undefined) => {
    if (CONTROL_NAMES.has(name)) controls.push(...literals(value));
    if (TOPIC_NAMES.has(name)) topics.push(...literals(value));
  };
  const visit = (node: ts.Node): void => {
    if (ts.isJsxAttribute(node)) {
      const value = node.initializer;
      add(
        node.name.getText(),
        value && ts.isJsxExpression(value)
          ? value.expression
          : value && ts.isStringLiteral(value)
            ? value
            : undefined,
      );
    } else if (
      ts.isPropertyAssignment(node) &&
      (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))
    ) {
      add(node.name.text, node.initializer);
    } else if (ts.isBindingElement(node) && ts.isIdentifier(node.name)) {
      // A part's own name unless it is given another: `{ testId = "sponsor-form" }`.
      add(node.name.text, node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("a.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
  return { controls, topics };
}

/** The values of HELP_OF_SCREEN, which has the app's topics in a table of its own. */
function screenTopics(): string[] {
  const text = readFileSync(join(ROOT, "apps/mobile/src/help-screens.ts"), "utf8");
  const table = /HELP_OF_SCREEN[^{]*\{([\s\S]*?)\n\};/.exec(text)?.[1] ?? "";
  return [...table.matchAll(/:\s*"([^"]+)"/g)].map((m) => m[1]!);
}

export function useNames(): { topics: string[]; controls: string[] } {
  const topics = new Set(screenTopics());
  const controls = new Set<string>();
  for (const directory of SOURCES) {
    for (const file of readdirSync(join(ROOT, directory), { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(file) || /\.(test|d)\.tsx?$/.test(file)) continue;
      const found = namesIn(readFileSync(join(ROOT, directory, file), "utf8"));
      for (const topic of found.topics) topics.add(topic);
      for (const control of found.controls) controls.add(control);
    }
  }
  return {
    // The operators' own pages are never counted, nor one's own figures over time
    // (docs/dpia-my-training.md, R38).
    topics: [...topics]
      .filter((topic) => !topic.startsWith("ops.") && topic !== "my-training.development")
      .sort(),
    // "other" is what the API says of a control that is not here.
    controls: [...controls]
      .filter(
        (name) =>
          name !== "other" &&
          !name.startsWith("training-development") &&
          name.length <= STATISTICS_CONTROL_MAX &&
          STATISTICS_CONTROL.test(name),
      )
      .sort(),
  };
}

export function useNamesFile({ topics, controls } = useNames()): string {
  const list = (names: readonly string[]) => names.map((name) => `  "${name}",\n`).join("");
  return `// SPDX-License-Identifier: AGPL-3.0-only
// Generated by \`pnpm statistics:names\` from the web's and the app's source
// (packages/devtools/src/use-names.ts); do not edit by hand, a unit test
// compares it. One name per line in alphabetical order: after a merge, run it again.

/** The help topics that a page or a screen is about, but for the operators' own. */
export const USE_TOPICS: readonly string[] = [
${list(topics)}];

/** The controls that have a name in the source. */
export const USE_CONTROLS: readonly string[] = [
${list(controls)}];
`;
}

if (import.meta.main) {
  const names = useNames();
  writeFileSync(USE_NAMES_PATH, useNamesFile(names));
  console.log(`${names.topics.length} topics and ${names.controls.length} controls`);
}
