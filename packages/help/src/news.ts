// SPDX-License-Identifier: AGPL-3.0-only
// What is new in the product (P3.49, ADR 0112): short texts beside the help,
// written with the function they tell of and released with it, so a server
// never tells of something it does not have. Node only: the API reads them
// once and chooses for each reader; the web and the app ask the API.
//
// news/<locale>/<id>.md, the same files in every language:
//
//   id: text-editor              the file's name
//   number: 9                    unique, and higher than every older news
//   date: 2027-01-02             the day it came; never before an older news
//   title: Skriv med bilder      at most 70 characters
//   audience: leaders            everyone, leaders, administrators or operators; several
//                                with commas: any one is enough
//   topic: announcements.write   the help topic that tells more (optional)
//   feature: chat                the function of the installation it belongs to (optional):
//                                the news is left out where that function is off
//
// The text is one paragraph of plain words, at most 280 characters, with the
// help's rules for quoted words and `{product}`.

import { type Locale, SUPPORTED_LOCALES } from "@laganda/i18n";
import { isInstallationFeature } from "@laganda/shared";

import {
  differences,
  type HelpSource,
  type HelpSources,
  isUnlisted,
  listOf,
  quotable,
  readHelp,
  textProblems,
} from "./build.ts";
import { HELP_GUIDES } from "./guides.ts";
import { HELP_TOPICS, type HelpTopic } from "./topics.ts";
import type { NewsAudience, NewsBuild, NewsEntry } from "./types.ts";

export const NEWS_DIR = new URL("../news/", import.meta.url);

/** The longest text: a news is read at a glance. */
export const NEWS_TEXT_LENGTH = 280;

/**
 * What makes somebody one of them: any of the permissions, held in a club or
 * a group. The same as whose guide the help shows first. Nothing: everyone.
 */
export const NEWS_AUDIENCES = {
  everyone: [],
  leaders: HELP_GUIDES.leader.permissions,
  administrators: HELP_GUIDES.administrator.permissions,
  operators: HELP_GUIDES.operator.permissions,
} as const satisfies Record<NewsAudience, readonly string[]>;

const isAudience = (value: string): value is NewsAudience => Object.hasOwn(NEWS_AUDIENCES, value);

const SHARED = ["number", "date", "audience", "topic", "feature"] as const;
const REQUIRED = ["id", "number", "date", "title", "audience"] as const;
const FIELDS: readonly string[] = [...REQUIRED, "topic", "feature"];

export const readNews = (directory: URL = NEWS_DIR): HelpSources => readHelp(directory);

const topicOf = (source: HelpSource): { page: string; section: string | null } | null => {
  const topic = source.fields.topic ?? "";
  return Object.hasOwn(HELP_TOPICS, topic) ? HELP_TOPICS[topic as HelpTopic] : null;
};

const textOf = (source: HelpSource): string => source.body.trim();

function problemsOf(source: HelpSource, pages: readonly HelpSource[], messages: Set<string>) {
  const { id, fields, blocks } = source;
  const found: string[] = [];
  for (const name of Object.keys(fields)) {
    if (!FIELDS.includes(name)) found.push(`unknown field: ${name}`);
  }
  for (const name of REQUIRED) if (!fields[name]) found.push(`${name} is missing`);
  if (fields.id !== id) found.push(`id is not the file's name: ${fields.id}`);
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(id)) found.push("not a news ID");
  if (!/^[1-9]\d*$/.test(fields.number ?? ""))
    found.push(`number is not a number: ${fields.number}`);
  const day = new Date(`${fields.date}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== fields.date) {
    found.push(`date is not a day: ${fields.date}`);
  }
  if ((fields.title ?? "").length > 70) found.push("the title is over 70 characters");
  const audience = listOf(fields.audience);
  for (const one of audience) if (!isAudience(one)) found.push(`unknown audience: ${one}`);
  if (audience.length > 1 && audience.includes("everyone")) {
    found.push("everyone is enough by itself");
  }
  if (fields.feature !== undefined && !isInstallationFeature(fields.feature)) {
    found.push(`unknown function: ${fields.feature}`);
  }
  if (fields.topic !== undefined) {
    const target = topicOf(source);
    const page = target && pages.find((s) => s.id === target.page);
    if (!target) found.push(`unknown topic: ${fields.topic}`);
    // Everybody may get a news; nothing found may lead to such a page.
    else if (page && isUnlisted(page)) found.push(`the topic of an unlisted page: ${fields.topic}`);
  }
  const text = textOf(source);
  if (text === "") found.push("no text");
  if (text.length > NEWS_TEXT_LENGTH) {
    found.push(`the text is ${text.length} characters, over ${NEWS_TEXT_LENGTH}`);
  }
  const [only] = blocks;
  const plain =
    blocks.length === 1 &&
    only?.type === "paragraph" &&
    only.children.every((c) => c.type === "text") &&
    !/[*_`[\]#]/.test(text);
  if (text !== "" && !plain) found.push("the text is one paragraph of plain words");
  return [...found, ...textProblems(source, pages, messages)];
}

/** What is wrong with the news, one line each ("news/sv/text-editor.md: …"). */
export function newsProblems(news: HelpSources, sources: HelpSources): string[] {
  const found: string[] = [];
  for (const locale of SUPPORTED_LOCALES) {
    const messages = quotable(locale);
    const numbers = new Map<string, string>();
    for (const source of news[locale]) {
      const name = `${locale}/${source.id}.md`;
      found.push(...problemsOf(source, sources[locale], messages).map((p) => `${name}: ${p}`));
      const number = source.fields.number ?? "";
      const other = numbers.get(number);
      if (other) found.push(`${name}: same number as ${other}`);
      numbers.set(number, source.id);
    }
    // A number only grows: a later news never has an earlier day.
    const inOrder = [...news[locale]].sort(
      (a, b) => Number(a.fields.number) - Number(b.fields.number),
    );
    for (const [i, source] of inOrder.entries()) {
      const before = inOrder[i - 1];
      if (before && (source.fields.date ?? "") < (before.fields.date ?? "")) {
        found.push(
          `${locale}/${source.id}.md: an earlier day than ${before.id}, with a higher number`,
        );
      }
    }
  }
  return [...found, ...differences(news, SHARED)].map((p) => `news/${p}`);
}

/** The news, the newest first. One that is not complete (while it is written) waits. */
export function buildNews(news: HelpSources): NewsBuild {
  const build = (locale: Locale) =>
    news[locale]
      .flatMap((source): NewsEntry[] => {
        const number = Number(source.fields.number);
        const audience = listOf(source.fields.audience).filter(isAudience);
        if (!Number.isInteger(number) || audience.length === 0 || !source.fields.title) return [];
        return [
          {
            id: source.id,
            number,
            date: source.fields.date ?? "",
            title: source.fields.title,
            text: textOf(source).replace(/\s+/g, " "),
            audience,
            feature: source.fields.feature ?? null,
            help: topicOf(source),
          },
        ];
      })
      .sort((a, b) => b.number - a.number);
  return Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l, build(l)])) as unknown as NewsBuild;
}

let loaded: NewsBuild | undefined;

/** Read once, and kept: the files change only with a new version. */
export const news = (): NewsBuild => (loaded ??= buildNews(readNews()));
