// SPDX-License-Identifier: AGPL-3.0-only
// Problems and solutions where they happen (P3.45, ADR 0106): which of them
// a "?" and an error lead to. Places are written as a help page's ID is, for
// `helpAddress` on the web and `helpHref` in the app.

import type { HelpIndexSolution } from "./types.ts";

/** The list of all of them. */
export const PROBLEMS = "problems";

export const solutionPlace = (id: string): string => `${PROBLEMS}/${id}`;

/** At a "?": few enough to be read at a glance. */
export const SOLUTIONS_SHOWN = 3;

export const solutionsAt = <T extends HelpIndexSolution>(
  solutions: readonly T[],
  topic: string,
): T[] => solutions.filter((s) => s.topics.includes(topic)).slice(0, SOLUTIONS_SHOWN);

export const solutionsFor = <T extends HelpIndexSolution>(
  solutions: readonly T[],
  code: string,
): T[] => solutions.filter((s) => s.errors.includes(code));

/**
 * Where an error leads: to its solution, with several to the list of them,
 * and nowhere (null) when there is none. Of several codes the first that has
 * one counts. Only a code that a solution names is ever part of the place.
 */
export function placeForError(
  solutions: readonly HelpIndexSolution[],
  codes: readonly string[],
): string | null {
  for (const code of codes) {
    const found = solutionsFor(solutions, code);
    if (found.length === 1) return solutionPlace(found[0]!.id);
    if (found.length > 1) return `${PROBLEMS}?error=${code}`;
  }
  return null;
}
