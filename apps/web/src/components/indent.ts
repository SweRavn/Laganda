// SPDX-License-Identifier: AGPL-3.0-only
// How far in a row of a tree stands. Classes, since a style in the page's own
// markup is dropped by production's security policy. Deeper ones stand as the
// last.
const INDENTS = ["", "ps-4", "ps-8", "ps-12", "ps-16", "ps-20", "ps-24"] as const;

export const indentClass = (level: number): string =>
  INDENTS[Math.min(Math.max(level, 0), INDENTS.length - 1)]!;
