// SPDX-License-Identifier: AGPL-3.0-only
// "Nytt i Laganda" (P3.49, ADR 0112): what has come to the product, the
// newest first, for this reader. The icon beside the bell leads here without
// JavaScript; with it the same list opens as a menu. Reading it marks it as
// seen, so nothing here is a form.

import { TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { PageHeading } from "../../../components/page-heading.tsx";
import { shownNews } from "../../../server/news.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("whatsNew.title") };
}

export default async function NewsPage() {
  const [t, news] = await Promise.all([getTranslations("whatsNew"), shownNews()]);
  return (
    <div className="max-w-2xl space-y-4">
      <PageHeading helpTopic="news.new">{news.title}</PageHeading>
      <p className="text-muted">{t("intro")}</p>
      {news.items.length === 0 ? (
        <p className="text-muted" data-testid="news-empty">
          {news.empty}
        </p>
      ) : (
        <ul
          data-testid="news"
          className="divide-y divide-border rounded-lg border border-border bg-raised"
        >
          {news.items.map((item) => (
            <li key={item.number} className="space-y-1 px-4 py-3" data-new={item.new || undefined}>
              <h2 className="font-semibold">
                {item.new ? (
                  <span className="mr-2 rounded-full bg-accent px-2 text-xs font-semibold text-accent-fg">
                    {news.newMark}
                  </span>
                ) : null}
                {item.title}
              </h2>
              <p>{item.text}</p>
              <p className="flex flex-wrap justify-between gap-x-4 text-sm text-muted">
                <time dateTime={item.date}>{item.day}</time>
                {item.href ? (
                  <TextLink href={item.href} aria-label={item.more}>
                    {news.readMore}
                  </TextLink>
                ) : null}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
