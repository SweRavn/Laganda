// SPDX-License-Identifier: AGPL-3.0-only
// What the statistics page (P3.48 part B) says of use: the functions by the
// titles that the help has for them, and which are the most and least opened.
import { HELP_TOPICS, type HelpPage, type HelpTopic } from "@laganda/help";
import { FEW, type UsedFunction } from "@laganda/shared";

/** Rows of "most" and "least"; all of them are a click away. */
export const USED_ROWS = 5;

const targetOf = (topic: string) =>
  Object.hasOwn(HELP_TOPICS, topic) ? HELP_TOPICS[topic as HelpTopic] : null;
const sameTarget = new Map<string, number>();
for (const { page, section } of Object.values(HELP_TOPICS)) {
  const key = `${page}#${section ?? ""}`;
  sameTarget.set(key, (sameTarget.get(key) ?? 0) + 1);
}

/** A section's heading; those of the help are plain text. */
const sectionOf = ({ blocks }: HelpPage, section: string | null): string =>
  blocks
    .flatMap((b) => (b.type === "heading" && b.section === section ? b.children : []))
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("");

/**
 * A function's name: its help page's title, with the section's after it. Two
 * functions explained in the same place have their topic after the name. The
 * page is read by its ID, as one that the help's index leaves out has a name too.
 */
export function functionNames(pageOf: (id: string) => HelpPage | null): (topic: string) => string {
  return (topic) => {
    const target = targetOf(topic);
    const page = target && pageOf(target.page);
    if (!page) return topic;
    const section = target.section && sectionOf(page, target.section);
    const name = section ? `${page.title}: ${section}` : page.title;
    return (sameTarget.get(`${target.page}#${target.section ?? ""}`) ?? 0) > 1
      ? `${name} (${topic})`
      : name;
  };
}

/**
 * The functions come with the most opened first, those without a number last.
 * The least opened are taken from those that have a number; of the others
 * nothing is known but that they are few.
 */
export function mostAndLeast(functions: readonly UsedFunction[]): {
  most: readonly UsedFunction[];
  least: readonly UsedFunction[];
  few: number;
} {
  const numbered = functions.filter((f) => [f.web, f.ios, f.android].some((n) => n !== FEW));
  return {
    most: numbered.slice(0, USED_ROWS),
    least: numbered.slice(USED_ROWS).slice(-USED_ROWS).reverse(),
    few: functions.length - numbered.length,
  };
}
