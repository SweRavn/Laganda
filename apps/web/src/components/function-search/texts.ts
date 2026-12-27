// SPDX-License-Identifier: AGPL-3.0-only
// What the field (box.tsx) and its answers (panel.tsx) share.

export interface SearchTexts {
  label: string;
  placeholder: string;
  help: string;
  loading: string;
  failed: string;
  /** The number of matches: none, one, and more with "#". */
  count: readonly [string, string, string];
}

/** Comes with the functions (GET /search/functions), so that no page carries it. */
export interface ListTexts {
  functions: string;
  /** Nothing found, and the two ways on: everything one may do, and the help. */
  none: string;
  all: string;
  openHelp: string;
}

export const LIST_ID = "function-search-list";
