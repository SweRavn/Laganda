// SPDX-License-Identifier: AGPL-3.0-only
// What a toolbar can do with the text. By itself, so that the app can have the
// list without the editor, which is only in its page.
export const TOOLS = [
  "heading",
  "subheading",
  "strong",
  "em",
  "bullets",
  "numbers",
  "undo",
  "redo",
] as const;
export type Tool = (typeof TOOLS)[number];
