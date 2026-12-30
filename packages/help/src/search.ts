// SPDX-License-Identifier: AGPL-3.0-only
// Searching the help (P3.14), on the reader's device over the index: no
// query is ever sent anywhere. Every word asked for must be found in the
// page. Swedish and Norwegian write compounds as one word, so the start of
// a word counts for more than its middle, and both count: "avgift" finds
// "medlemsavgift". Where it is found counts most: a page about reminders
// comes before the pages that mention them.

import { solutionPlace } from "./solutions.ts";
import type { HelpIndex, HelpIndexPage } from "./types.ts";

export interface HelpHit {
  /** A page, or a solution (P3.45): its place as `id`, and no summary. */
  page: HelpIndexPage;
  /** The section whose heading matched, when the title did not. */
  section: { id: string; title: string } | null;
}

const WEIGHTS = { title: 12, keywords: 8, sections: 5, summary: 3 } as const;

/** Lower case, without accents except å, ä, ö, æ and ø, which are letters of their own. */
const plain = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^åäöæø]/gu, (c) => c.normalize("NFD").replace(/\p{M}/gu, ""))
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Endings dropped from the asked word, so that "påminnelser" finds "påminnelse" and "faktura" finds "fakturor". */
const ENDINGS = [
  "erna",
  "arna",
  "orna",
  "ene",
  "ane",
  "ar",
  "er",
  "or",
  "en",
  "et",
  "na",
  "a",
  "s",
];

const forms = (word: string): string[] => {
  const ending = ENDINGS.find((e) => word.endsWith(e) && word.length - e.length >= 4);
  return ending ? [word, word.slice(0, -ending.length)] : [word];
};

/** 4: the word itself, 3: starts a word, 1: inside a word (from three letters), 0: not there. */
function match(text: string, asked: string): number {
  let best = 0;
  for (const [i, form] of forms(asked).entries()) {
    for (const word of text.split(" ")) {
      const score =
        word === form
          ? 4
          : word.startsWith(form)
            ? 3
            : form.length >= 3 && word.includes(form)
              ? 1
              : 0;
      best = Math.max(best, i === 0 ? score : score * 0.8);
    }
  }
  return best;
}

/** What is searched in a page, in plain words. */
const fieldsOf = (page: HelpIndexPage) => ({
  title: plain(page.title),
  keywords: plain(page.keywords.join(" ")),
  sections: plain(page.sections.map((s) => s.title).join(" ")),
  summary: plain(page.summary),
});
const FIELDS = Object.keys(WEIGHTS) as (keyof typeof WEIGHTS)[];

/** The pages and solutions that hold every word of the query, the best first. */
export function searchHelp(
  index: Pick<HelpIndex, "pages" | "solutions">,
  query: string,
): HelpHit[] {
  const words = plain(query).split(" ").filter(Boolean).slice(0, 8);
  if (words.length === 0) return [];
  const hits: (HelpHit & { score: number })[] = [];
  const solutions = (index.solutions ?? []).map(({ id, title, keywords, updated }) => ({
    id: solutionPlace(id),
    title,
    summary: "",
    keywords,
    sections: [],
    updated,
  }));
  for (const page of [...index.pages, ...solutions]) {
    const fields = fieldsOf(page);
    let score = 0;
    let all = true;
    for (const word of words) {
      const found = FIELDS.map((field) => match(fields[field], word) * WEIGHTS[field]);
      const best = Math.max(...found);
      if (best === 0) all = false;
      // Mostly where it is found best; the other places only decide between equals.
      score += best + found.reduce((a, b) => a + b, 0) / 100;
    }
    if (!all) continue;
    const inTitle = words.some((w) => match(fields.title, w) > 0);
    const section = inTitle
      ? undefined
      : page.sections.find((s) => words.some((w) => match(plain(s.title), w) > 0));
    hits.push({ page, section: section ?? null, score });
  }
  return byScore(hits).map(({ page, section }) => ({ page, section }));
}

const byScore = <T extends { score: number; page: HelpIndexPage }>(hits: T[]): T[] =>
  hits.sort((a, b) => b.score - a.score || a.page.title.localeCompare(b.page.title));

/**
 * The pages a question in somebody's own words may be answered by, the best
 * first (P3.42): those with some of its words, at least one of them at the
 * start of a word in the title, a section or the keywords. A compound also counts by
 * how it begins: "träningsserie" finds "träning".
 */
export function helpLike(
  index: Pick<HelpIndex, "pages">,
  words: readonly string[],
): HelpIndexPage[] {
  const asked = words.map(plain).filter(Boolean).slice(0, 12);
  const start = (text: string, word: string) =>
    text.split(" ").some((w) => w.length >= 5 && word.length > w.length && word.startsWith(w))
      ? 3
      : 0;
  const found = index.pages.map((page) => {
    const fields = fieldsOf(page);
    return asked.map((word) =>
      Math.max(
        ...FIELDS.map((f) => Math.max(match(fields[f], word), start(fields[f], word)) * WEIGHTS[f]),
      ),
    );
  });
  // A word that many pages have says little about which one it is.
  const rare = asked.map((_, i) =>
    Math.log2(1 + index.pages.length / (1 + found.filter((f) => f[i]! > 0).length)),
  );
  const hits = index.pages.flatMap((page, n) =>
    // The start of a word in a section's heading or better.
    found[n]!.some((best) => best >= 3 * WEIGHTS.sections)
      ? [{ page, score: found[n]!.reduce((sum, best, i) => sum + best * rare[i]!, 0) }]
      : [],
  );
  return byScore(hits).map(({ page }) => page);
}
