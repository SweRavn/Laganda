// SPDX-License-Identifier: AGPL-3.0-only
// The forums on any subject (P3.42 part C1): one's own first, those one's
// clubs are invited to, those for one's activities, and the others.
import { FORUM_NAME_MAX, FORUM_PLACES } from "@laganda/shared";
import { LinkButton, LinkRows } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { inputClass, secondaryButtonClass } from "../../../components/action-form.tsx";
import { FormError } from "../../../components/form-error.tsx";
import { ForumRows, ForumsNotice } from "../../../components/forums.tsx";
import { one } from "../../../components/ops.tsx";
import { PageHeading } from "../../../components/page-heading.tsx";
import { findForum, getForums } from "../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await getTranslations())("forums.title") };
}

export default async function ForumsPage({ searchParams }: Props) {
  const query = await searchParams;
  const typed = one(query.q).trim().slice(0, FORUM_NAME_MAX);
  const asked = typed.length >= 2 ? typed : "";
  const cursor = one(query.cursor) || null;
  const [t, forums, product] = await Promise.all([
    getTranslations(),
    getForums(asked, cursor),
    findForum(),
  ]);
  return (
    <div className="max-w-2xl space-y-6" data-testid="forums">
      <div className="space-y-2">
        <PageHeading helpTopic="forums.home">{t("forums.title")}</PageHeading>
        <p className="max-w-prose text-muted">{t("forums.intro")}</p>
      </div>
      <FormError code={query.error} />
      <ForumsNotice done={query.done} />
      <div className="flex flex-wrap gap-2">
        {forums.startFrom.length > 0 ? (
          <LinkButton href="/forums/new" look="primary" data-testid="forums-start">
            {t("forums.start.title")}
          </LinkButton>
        ) : null}
        <LinkButton href="/forum/mine" data-testid="forum-mine">
          {t("forum.mine.title")}
        </LinkButton>
      </div>
      <form method="get" action="/forums" role="search" className="flex gap-2">
        <input
          type="search"
          name="q"
          required
          minLength={2}
          defaultValue={typed}
          maxLength={FORUM_NAME_MAX}
          autoComplete="off"
          aria-label={t("forums.search.label")}
          placeholder={t("forums.search.label")}
          className={inputClass}
          data-testid="forums-query"
        />
        <button type="submit" className={secondaryButtonClass}>
          {t("forum.search.submit")}
        </button>
      </form>
      {forums.items.length === 0 ? (
        <p role="status" className="text-muted" data-testid="forums-none">
          {t(asked ? "forums.search.none" : "forums.list.empty")}
        </p>
      ) : null}
      {FORUM_PLACES.map((place) => {
        const here = forums.items.filter((f) => f.place === place);
        return here.length > 0 ? (
          <section key={place} aria-labelledby={place} className="space-y-1">
            <h2 id={place} className="text-lg font-semibold">
              {t(`forums.places.${place}`)}
            </h2>
            <ForumRows forums={here} testId={`forums-${place}`} />
          </section>
        ) : null;
      })}
      {forums.nextCursor ? (
        <LinkButton
          href={`/forums?${new URLSearchParams({
            ...(asked ? { q: asked } : {}),
            cursor: forums.nextCursor,
          })}`}
          data-testid="forums-more"
        >
          {t("forum.list.more")}
        </LinkButton>
      ) : null}
      <LinkRows
        items={[
          ...(product
            ? [
                {
                  key: "forum",
                  href: "/forum",
                  label: t("forums.product"),
                  hint: t("forum.hint"),
                },
              ]
            : []),
          { key: "support", href: "/support", label: t("forum.supportLink") },
        ]}
      />
    </div>
  );
}
