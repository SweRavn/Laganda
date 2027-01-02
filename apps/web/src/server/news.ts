// SPDX-License-Identifier: AGPL-3.0-only
// What is new in the product (P3.49, ADR 0112), ready to show: for the page
// /news and for the menu beside the bell. Showing it is what marks it as
// seen, on the account of whoever is logged in.

import { helpAddress } from "@laganda/help";
import { formatDateTime } from "@laganda/ui";
import { getLocale, getTranslations } from "next-intl/server";

import type { NewsMenu } from "../components/news/texts.ts";
import { getNews, markNewsSeen } from "./data.ts";

export async function shownNews(): Promise<NewsMenu> {
  const [t, locale, news] = await Promise.all([
    getTranslations("whatsNew"),
    getLocale(),
    getNews(),
  ]);
  const unseen = news.items.filter((item) => item.new).map((item) => item.number);
  if (unseen.length > 0) await markNewsSeen(Math.max(...unseen));
  return {
    title: t("title"),
    empty: t("empty"),
    newMark: t("newMark"),
    readMore: t("readMore"),
    items: news.items.map((item) => ({
      number: item.number,
      title: item.title,
      text: item.text,
      date: item.date,
      // A calendar day: the same day wherever the reader is.
      day: formatDateTime(`${item.date}T12:00:00Z`, {
        locale,
        timeZone: "UTC",
        dateStyle: "medium",
      }),
      href: item.help ? helpAddress(locale, item.help.page, item.help.section) : null,
      more: t("readMoreAbout", { title: item.title }),
      new: item.new,
    })),
  };
}
