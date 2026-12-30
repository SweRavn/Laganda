// SPDX-License-Identifier: AGPL-3.0-only
// The solutions to problems (P3.45, ADR 0106) as built from packages/help,
// with the name this installation gives the product. Apart from help.ts,
// because every page with a "?" or a form reads this and none of them the
// help pages' texts. On the server only: the browser gets the few titles that
// a page shows. The same for everyone.

import {
  type HelpSolution,
  type HelpSolutionsBuild,
  type HelpTopic,
  placeForError,
  solutionsAt,
  solutionsFor,
} from "@laganda/help";
import built from "@laganda/help/built-solutions" with { type: "json" };
import type { Locale } from "@laganda/i18n";

import { webProductName } from "./config.ts";
import { named } from "./product-texts.ts";

let cached: { from: HelpSolutionsBuild; solutions: HelpSolutionsBuild } | undefined;

/** What is most common first. */
export function solutions(locale: Locale): readonly HelpSolution[] {
  // `next dev` loads a changed build as a new object.
  if (cached?.from !== built) cached = { from: built, solutions: named(built, webProductName()) };
  return cached.solutions[locale];
}

export const solution = (locale: Locale, id: string): HelpSolution | null =>
  solutions(locale).find((s) => s.id === id) ?? null;

/** What the "?" of a topic shows: at most three. */
export const solutionsAtTopic = (locale: Locale, topic: HelpTopic): HelpSolution[] =>
  solutionsAt(solutions(locale), topic);

/** Those that belong to a help page. */
export const solutionsOfPage = (locale: Locale, page: string): HelpSolution[] =>
  solutions(locale).filter((s) => s.help.page === page);

/** Those of the code in an address; null: none, or no code of ours, which is never repeated. */
export function solutionsOfError(
  locale: Locale,
  code: string | string[] | undefined,
): HelpSolution[] | null {
  const found = typeof code === "string" ? solutionsFor(solutions(locale), code) : [];
  return found.length > 0 ? found : null;
}

/** Where the solution of an error is (`helpAddress`); null: there is none. */
export const errorPlace = (locale: Locale, codes: readonly string[]): string | null =>
  placeForError(solutions(locale), codes);
