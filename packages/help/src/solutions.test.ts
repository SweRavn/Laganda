// SPDX-License-Identifier: AGPL-3.0-only
// Problems and solutions (P3.45): the texts as they are, the rules on texts
// with mistakes, what a "?" and an error lead to, and an app and a server of
// different ages.

import { SUPPORTED_LOCALES } from "@laganda/i18n";
import { describe, expect, it } from "vitest";

import {
  buildHelp,
  buildSolutions,
  helpProblems,
  type HelpSource,
  type HelpSources,
  parseHelpFile,
  readHelp,
  readSolutions,
  solutionProblems,
} from "./build.ts";
import { HelpIndexSchema, HelpIndexSolutionsSchema, HelpSolutionsSchema } from "./schemas.ts";
import { searchHelp } from "./search.ts";
import { placeForError, solutionsAt } from "./solutions.ts";
import { HELP_TOPICS } from "./topics.ts";
import type { HelpIndexSolution } from "./types.ts";

const sources = readHelp();
const texts = readSolutions();
const solutions = buildSolutions(texts, sources);
const { index } = buildHelp(sources, { solutions }).sv;

describe("the solutions", () => {
  it("have no mistakes, and there are at least twelve in every language", () => {
    expect(solutionProblems(texts, sources)).toEqual([]);
    for (const locale of SUPPORTED_LOCALES) {
      expect(solutions[locale].length).toBeGreaterThanOrEqual(12);
      expect(solutions[locale].map((s) => s.id)).toEqual(solutions.sv.map((s) => s.id));
    }
  });

  it("are in the index in their order, without their texts", () => {
    expect(index.solutions?.map((s) => s.id)).toEqual(solutions.sv.map((s) => s.id));
    expect(index.solutions?.[0]).not.toHaveProperty("blocks");
  });

  it("belong to the help page of their first topic", () => {
    expect(solutions.nb.find((s) => s.id === "android-password-manager")?.help).toEqual({
      page: "log-in-safely",
      section: "second-factor",
      title: "Beskytt innloggingen din",
    });
  });
});

const FRONT = {
  id: "a-problem",
  title: "Problem",
  topics: "chat.mine",
  place: "1",
  updated: "2026-12-30",
};
const one = (
  locale: "sv" | "en" | "nb",
  body = "Text",
  fields: Record<string, string> = {},
): HelpSource => {
  const front = Object.entries({ ...FRONT, ...fields }).map(([k, v]) => `${k}: ${v}`);
  return parseHelpFile(locale, "a-problem", `---\n${front.join("\n")}\n---\n${body}\n`);
};
const all = (body?: string, fields?: Record<string, string>): HelpSources => ({
  sv: [one("sv", body, fields)],
  en: [one("en", body, fields)],
  nb: [one("nb", body, fields)],
});

describe("the rules for solutions", () => {
  it("pass a simple one, with codes from each kind of error", () => {
    const fields = { errors: "item_changed, emails_invalid, rate-limited" };
    expect(solutionProblems(all("1. [Läs](help:chat)", fields), sources)).toEqual([]);
  });

  it.each<[string, string | undefined, Record<string, string>, string]>([
    ["an unknown topic", undefined, { topics: "chat.mine, chat.nowhere" }, "unknown topic: chat."],
    ["no topic", undefined, { topics: "" }, "topics is missing"],
    ["the topic of an unlisted page", undefined, { topics: "forum.home" }, "an unlisted page"],
    ["an unknown code", undefined, { errors: "made_up" }, "unknown error code: made_up"],
    ["a field of a help page", undefined, { guides: "member 1" }, "unknown field: guides"],
    ["no place", undefined, { place: "first" }, "place is not a number"],
    ["no text", "", {}, "no text"],
    // The same rules as a help page's text.
    ["a link to no page", "[x](help:nowhere)", {}, "link to a page that does not exist"],
    ["a button the apps do not have", "Välj ”Ta uppropet”", {}, "not a text in the apps"],
    ["the product's name", "I Laganda finns", {}, "the product is written {product}"],
    ["HTML", "Hej <b>du</b>", {}, "HTML is shown as text"],
  ])("find %s", (_name, body, fields, problem) => {
    const found = solutionProblems(all(body, fields), sources);
    expect(
      found.filter((p) => p.startsWith("solutions/sv/a-problem.md") && p.includes(problem)),
    ).not.toEqual([]);
  });

  it("find a language that lacks one or says something else", () => {
    const three = all();
    expect(solutionProblems({ ...three, nb: [] }, sources)).toEqual([
      "solutions/nb/a-problem.md is missing",
    ]);
    const other = { ...three, en: [one("en", "Text", { errors: "forbidden" })] };
    expect(solutionProblems(other, sources)).toEqual([
      "solutions/en/a-problem.md: errors differs from sv",
    ]);
  });

  it("keep their address from the help pages", () => {
    const [chat] = sources.sv.filter((s) => s.id === "chat");
    const page = { ...chat!, id: "problems", fields: { ...chat!.fields, id: "problems" } };
    expect(helpProblems({ ...sources, sv: [...sources.sv, page] })).toContain(
      "sv/problems.md: the address belongs to the solutions",
    );
  });
});

const entry = (id: string, topics: string[], errors: string[] = []): HelpIndexSolution => ({
  id,
  title: id,
  topics,
  errors,
  keywords: [],
  updated: "2026-12-30",
});

describe("what leads to a solution", () => {
  const some = [
    entry("a", ["x"], ["one", "two"]),
    entry("b", ["x"], ["two"]),
    entry("c", ["x"]),
    entry("d", ["x", "y"]),
  ];

  it("a '?': at most three, the first in the list", () => {
    expect(solutionsAt(some, "x").map((s) => s.id)).toEqual(["a", "b", "c"]);
    expect(solutionsAt(some, "z")).toEqual([]);
    for (const topic of Object.keys(HELP_TOPICS)) {
      expect(solutionsAt(solutions.sv, topic).length).toBeLessThanOrEqual(3);
    }
  });

  it("an error: its solution, the list of several, or nothing", () => {
    expect(placeForError(some, ["one"])).toBe("problems/a");
    expect(placeForError(some, ["two"])).toBe("problems?error=two");
    expect(placeForError(some, ["<b>", "one"])).toBe("problems/a");
    expect(placeForError(some, ["other", ""])).toBeNull();
    expect(placeForError([], ["one"])).toBeNull();
  });

  it("the search, in every language", () => {
    const first = (locale: "sv" | "en" | "nb", query: string) =>
      searchHelp(buildHelp(sources, { solutions })[locale].index, query)
        .slice(0, 3)
        .map((h) => h.page.id);
    expect(first("sv", "lösenordshanterare")).toContain("problems/android-password-manager");
    expect(first("en", "password manager")).toContain("problems/android-password-manager");
    expect(first("nb", "HEIC")).toEqual(["problems/picture-not-accepted"]);
  });
});

describe("an app and a server of different ages", () => {
  it("read this one's unchanged", () => {
    expect(HelpIndexSchema.parse(index)).toEqual(index);
    const file = { locale: "sv", solutions: solutions.sv };
    expect(HelpSolutionsSchema.parse(file)).toEqual(file);
  });

  it("an older server has none", () => {
    const { solutions: _, ...older } = index;
    expect(HelpIndexSchema.parse(older)).toEqual(older);
    expect(HelpIndexSolutionsSchema.parse(older)).toEqual({});
  });

  it("a newer server has more than the app knows", () => {
    const newer = [
      { ...entry("a", ["a.new-topic"]), helped: 5 },
      { id: "../b", title: "An address that is none" },
      "something else",
    ];
    expect(HelpIndexSchema.parse({ ...index, solutions: newer }).solutions).toEqual([
      entry("a", ["a.new-topic"]),
    ]);
    const [full] = solutions.sv;
    const parsed = HelpSolutionsSchema.parse({
      locale: "sv",
      solutions: [{ ...full, blocks: [{ type: "film" }, ...full!.blocks] }],
    });
    expect(parsed.solutions).toEqual([full]);
  });
});
