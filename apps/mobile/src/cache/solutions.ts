// SPDX-License-Identifier: AGPL-3.0-only
// Which problems have a solution (P3.45), read from the help's index as it is
// kept on the phone: an error and a "?" know it at once, with no request of
// their own, and it is always what this server has, whether that is older or
// newer than the app. Until the index has been kept there are none, and
// everything looks as it did before.

import type { HelpIndexSolution } from "@laganda/help";
import { HelpIndexSolutionsSchema } from "@laganda/help/schemas";
import type { Locale } from "@laganda/i18n";

import { keptVersion, readKeptHelp } from "./help.ts";

let last: { locale: Locale; version: number; solutions: HelpIndexSolution[] } | undefined;

export function keptSolutions(locale: Locale): HelpIndexSolution[] {
  const version = keptVersion();
  if (last?.locale !== locale || last.version !== version) {
    const parsed = HelpIndexSolutionsSchema.safeParse(readKeptHelp(`${locale}/index`)?.content);
    last = { locale, version, solutions: (parsed.success && parsed.data.solutions) || [] };
  }
  return last.solutions;
}
