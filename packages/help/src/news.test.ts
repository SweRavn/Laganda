// SPDX-License-Identifier: AGPL-3.0-only
// What is new in the product (P3.49, ADR 0112): the news as they are written,
// and the rules on news with mistakes.

import { SUPPORTED_LOCALES } from "@laganda/i18n";
import { describe, expect, it } from "vitest";

import { type HelpSource, type HelpSources, parseHelpFile, readHelp } from "./build.ts";
import { buildNews, news, NEWS_TEXT_LENGTH, newsProblems, readNews } from "./news.ts";

const sources = readHelp();
const written = readNews();
const built = buildNews(written);

describe("the news", () => {
  it("have no mistakes, in any of the three languages", () => {
    expect(newsProblems(written, sources)).toEqual([]);
    for (const locale of SUPPORTED_LOCALES) {
      expect(built[locale].length).toBeGreaterThanOrEqual(10);
      expect(built[locale].map((n) => n.id)).toEqual(built.sv.map((n) => n.id));
      expect(built[locale].map((n) => n.number)).toEqual(built.sv.map((n) => n.number));
    }
  });

  it("have numbers of their own, the newest first, and days that never go back", () => {
    const numbers = built.sv.map((n) => n.number);
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(numbers).toEqual([...numbers].sort((a, b) => b - a));
    const days = built.sv.map((n) => n.date);
    expect(days).toEqual([...days].sort().reverse());
  });

  it("are short, plain and name the product as the help does", () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const entry of built[locale]) {
        expect(entry.text.length).toBeLessThanOrEqual(NEWS_TEXT_LENGTH);
        expect(entry.text).not.toMatch(/\n|Laganda/);
      }
    }
  });

  it("lead to their help page, and say which function they belong to", () => {
    expect(built.sv.find((n) => n.id === "chat-names")).toMatchObject({
      audience: ["everyone"],
      feature: "chat",
      help: { page: "chat", section: null },
    });
    expect(built.en.find((n) => n.id === "text-editor")).toMatchObject({
      audience: ["leaders", "administrators"],
      feature: null,
      help: { page: "write-announcement", section: null },
    });
    expect(built.nb.find((n) => n.id === "problems-and-solutions")!.help).toBeNull();
  });

  it("are read once", () => {
    expect(news()).toBe(news());
    expect(news()).toEqual(built);
  });
});

const FRONT = {
  id: "a-news",
  number: "1",
  date: "2027-01-02",
  title: "News",
  audience: "everyone",
};
const one = (
  locale: "sv" | "en" | "nb",
  body = "Text",
  fields: Record<string, string> = {},
  id = "a-news",
): HelpSource => {
  const front = Object.entries({ ...FRONT, id, ...fields }).map(([k, v]) => `${k}: ${v}`);
  return parseHelpFile(locale, id, `---\n${front.join("\n")}\n---\n\n${body}\n`);
};
const all = (body?: string, fields?: Record<string, string>, id?: string): HelpSources => ({
  sv: [one("sv", body, fields, id)],
  en: [one("en", body, fields, id)],
  nb: [one("nb", body, fields, id)],
});
const both = (first: HelpSources, second: HelpSources): HelpSources => ({
  sv: [...first.sv, ...second.sv],
  en: [...first.en, ...second.en],
  nb: [...first.nb, ...second.nb],
});

describe("the rules for news", () => {
  it("pass a simple one, for several kinds of readers and with a function", () => {
    const fields = { audience: "leaders, administrators", topic: "chat.mine", feature: "chat" };
    expect(newsProblems(all("Nu finns {product} här.", fields), sources)).toEqual([]);
  });

  it.each<[string, string | undefined, Record<string, string>, string]>([
    ["no number", undefined, { number: "" }, "number is missing"],
    ["a number that is none", undefined, { number: "0" }, "number is not a number"],
    ["a day that does not exist", undefined, { date: "2027-02-30" }, "date is not a day"],
    ["nobody to read it", undefined, { audience: "" }, "audience is missing"],
    ["readers we do not know", undefined, { audience: "members" }, "unknown audience: members"],
    ["everyone and more", undefined, { audience: "everyone, leaders" }, "everyone is enough"],
    ["an unknown topic", undefined, { topic: "chat.nowhere" }, "unknown topic: chat.nowhere"],
    ["the topic of an unlisted page", undefined, { topic: "forum.home" }, "an unlisted page"],
    ["an unknown function", undefined, { feature: "teleport" }, "unknown function: teleport"],
    ["a field of a help page", undefined, { guides: "member 1" }, "unknown field: guides"],
    ["a long title", undefined, { title: "x".repeat(71) }, "the title is over 70 characters"],
    ["no text", "", {}, "no text"],
    ["a long text", "x".repeat(281), {}, "the text is 281 characters, over 280"],
    ["two paragraphs", "Ett.\n\nTvå.", {}, "one paragraph of plain words"],
    ["a list", "- Ett\n- Två", {}, "one paragraph of plain words"],
    ["bold", "Det är **nytt**.", {}, "one paragraph of plain words"],
    ["a link", "[Läs](help:chat)", {}, "one paragraph of plain words"],
    // The same rules as a help page's text.
    ["a button the apps do not have", "Välj ”Ta uppropet”", {}, "not a text in the apps"],
    ["the product's name", "I Laganda finns", {}, "the product is written {product}"],
    ["HTML", "Hej <b>du</b>", {}, "HTML is shown as text"],
  ])("find %s", (_name, body, fields, problem) => {
    const found = newsProblems(all(body, fields), sources);
    expect(
      found.filter((p) => p.startsWith("news/sv/a-news.md") && p.includes(problem)),
    ).not.toEqual([]);
  });

  it("find two with the same number, and a number that is higher for an earlier day", () => {
    const same = both(all(), all("Text", {}, "another"));
    expect(newsProblems(same, sources)).toContain("news/sv/another.md: same number as a-news");
    const back = both(all(), all("Text", { number: "2", date: "2027-01-01" }, "another"));
    expect(newsProblems(back, sources)).toContain(
      "news/sv/another.md: an earlier day than a-news, with a higher number",
    );
    const onward = both(all(), all("Text", { number: "2", date: "2027-01-02" }, "another"));
    expect(newsProblems(onward, sources)).toEqual([]);
  });

  it("find a language that lacks one or says something else", () => {
    const three = all();
    expect(newsProblems({ ...three, nb: [] }, sources)).toEqual(["news/nb/a-news.md is missing"]);
    for (const [field, value] of [
      ["number", "2"],
      ["date", "2027-01-03"],
      ["audience", "operators"],
      ["topic", "chat.mine"],
      ["feature", "chat"],
    ] as const) {
      const other = { ...three, en: [one("en", "Text", { [field]: value })] };
      expect(newsProblems(other, sources)).toEqual([`news/en/a-news.md: ${field} differs from sv`]);
    }
  });

  it("leave a news that is not complete out of what is built", () => {
    expect(buildNews(all("Text", { audience: "members" })).sv).toEqual([]);
    expect(buildNews(all("Ett  ord\noch ett till.")).sv[0]!.text).toBe("Ett ord och ett till.");
  });
});
