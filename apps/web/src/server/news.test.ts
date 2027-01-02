// SPDX-License-Identifier: AGPL-3.0-only
// What is new in the product on the web (P3.49, ADR 0112): showing the news is
// what marks them as seen; the menu gets them ready to show; and the icon on
// every page stays small.

import { readFileSync } from "node:fs";

import { catalogues } from "@laganda/i18n";
import type { NewsList } from "@laganda/shared";
import { createTranslator } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

let locale: "sv" | "en" = "sv";
vi.mock("next-intl/server", () => ({
  getLocale: () => Promise.resolve(locale),
  getTranslations: (namespace: string) =>
    Promise.resolve(
      createTranslator({
        locale,
        messages: catalogues[locale],
        namespace: namespace as "whatsNew",
      }),
    ),
}));
const getNews = vi.fn<() => Promise<NewsList>>();
const markNewsSeen = vi.fn<(upTo: number) => Promise<void>>();
vi.mock("./data.ts", () => ({ getNews, markNewsSeen }));

const { shownNews } = await import("./news.ts");

const item = (number: number, isNew: boolean, help: NewsList["items"][number]["help"] = null) => ({
  number,
  date: `2027-01-0${number}`,
  title: `Rubrik ${number}`,
  text: `Text ${number}`,
  help,
  new: isNew,
});

beforeEach(() => {
  locale = "sv";
  getNews.mockReset();
  markNewsSeen.mockReset().mockResolvedValue();
});

describe("shownNews", () => {
  it("marks what is new as seen, up to the newest of them", async () => {
    getNews.mockResolvedValue({
      locale: "sv",
      items: [item(5, false), item(4, true), item(2, true), item(1, false)],
    });
    const shown = await shownNews();
    expect(markNewsSeen.mock.calls).toEqual([[4]]);
    // Still marked in what is shown now.
    expect(shown.items.map((i) => i.new)).toEqual([false, true, true, false]);
  });

  it("writes nothing when nothing is new: opening twice changes nothing", async () => {
    getNews.mockResolvedValue({ locale: "sv", items: [item(2, false), item(1, false)] });
    await shownNews();
    getNews.mockResolvedValue({ locale: "sv", items: [] });
    expect((await shownNews()).items).toEqual([]);
    expect(markNewsSeen).not.toHaveBeenCalled();
  });

  it("gives each news its day and its help page, in the page's language", async () => {
    getNews.mockResolvedValue({
      locale: "sv",
      items: [
        item(3, true, { page: "write-announcement", section: "picture" }),
        item(2, false, { page: "chat", section: null }),
        item(1, false),
      ],
    });
    const shown = await shownNews();
    expect(shown).toMatchObject({
      title: "Nytt i Laganda",
      newMark: "Ny",
      readMore: "Läs mer i hjälpen",
      empty: "Inget nytt än.",
    });
    expect(shown.items[0]).toEqual({
      number: 3,
      title: "Rubrik 3",
      text: "Text 3",
      date: "2027-01-03",
      day: "3 jan. 2027",
      href: "/help/sv/write-announcement#picture",
      more: "Läs mer i hjälpen: Rubrik 3",
      new: true,
    });
    expect(shown.items.map((i) => i.href)).toEqual([
      "/help/sv/write-announcement#picture",
      "/help/sv/chat",
      null,
    ]);
    locale = "en";
    const english = await shownNews();
    expect(english.items[0]).toMatchObject({
      day: "Jan 3, 2027",
      href: "/help/en/write-announcement#picture",
    });
    expect(english.title).toBe("New in Laganda");
  });
});

describe("the icon beside the bell", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const button = read("../components/news/button.tsx");

  it("brings only the icon to every page: the menu, texts, dates and addresses come when it is pressed", () => {
    const imports = [...button.matchAll(/^import (type )?.* from "([^"]+)";$/gm)].map((m) =>
      m[1] ? "type" : m[2],
    );
    expect(imports).toEqual(["react", "type"]);
    expect(button).toContain('import("./menu.tsx")');
    expect(read("../components/news/menu.tsx")).toContain('fetch("/news/menu"');
  });

  it("is a link to the page, for a browser without scripts", () => {
    expect(button).toContain('href="/news"');
    expect(read("../components/app-frame.tsx")).toContain("<NewsButton");
  });

  it("adds nothing to the style sheet that the first paint waits for, which is full", () => {
    expect(read("../../../../packages/ui/src/frame.css")).not.toMatch(/news/i);
  });
});
