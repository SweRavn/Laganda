// SPDX-License-Identifier: AGPL-3.0-only
// Showing a text with the people named in it (P3.44), apart from writing one
// (`mentions.ts`), which a page loads first when somebody writes.

/** Somebody named in a text as it is read; `personId` is null for who the reader may not see. */
export interface ShownMention {
  /** This naming's own ID, to keep it when the text is edited. */
  id: string;
  personId: string | null;
  start: number;
  length: number;
}

/** A text in pieces, the names on their own, for whoever shows it. */
export function textParts(
  text: string,
  mentions: readonly ShownMention[] | undefined,
): { text: string; mention?: ShownMention }[] {
  const parts: { text: string; mention?: ShownMention }[] = [];
  let at = 0;
  for (const mention of mentions ?? []) {
    if (mention.start > at) parts.push({ text: text.slice(at, mention.start) });
    at = mention.start + mention.length;
    parts.push({ text: text.slice(mention.start, at), mention });
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}
