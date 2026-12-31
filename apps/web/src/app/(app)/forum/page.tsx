// SPDX-License-Identifier: AGPL-3.0-only
// The forum (P3.42 part B): the threads with the latest answer first, the
// wishes also by their votes, and a search that finds threads, never people.
import { FORUM_THREAD_KINDS, FORUM_TITLE_MAX, type ForumThreadKind } from "@laganda/shared";
import { Choices, LinkButton, LinkRows, Tabs } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { inputClass, secondaryButtonClass } from "../../../components/action-form.tsx";
import { FormError, Notice } from "../../../components/form-error.tsx";
import { ForumStopped, ThreadRows } from "../../../components/forum.tsx";
import { one } from "../../../components/ops.tsx";
import { PageHeading } from "../../../components/page-heading.tsx";
import { findForums, getForum, getForumThreads, searchForum } from "../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await getTranslations())("forum.title") };
}

const TABS = [null, ...FORUM_THREAD_KINDS] as const;
const address = (query: Record<string, string>) => {
  const search = new URLSearchParams(query).toString();
  return `/forum${search ? `?${search}` : ""}`;
};

export default async function ForumPage({ searchParams }: Props) {
  const query = await searchParams;
  const kind: ForumThreadKind | null =
    FORUM_THREAD_KINDS.find((k) => k === one(query.kind)) ?? null;
  const asked = one(query.q).trim().slice(0, FORUM_TITLE_MAX);
  const votes = kind === "wish" && one(query.sort) === "votes";
  const [t, forum, forums] = await Promise.all([getTranslations(), getForum(), findForums()]);
  const threads = await (asked
    ? searchForum(forum.id, asked, false)
    : getForumThreads(forum.id, kind ?? "", votes ? "votes" : "latest", one(query.cursor) || null));
  return (
    <div className="max-w-2xl space-y-6" data-testid="forum">
      <div className="space-y-2">
        <PageHeading helpTopic="forum.home">{t("forum.title")}</PageHeading>
        <p className="max-w-prose text-muted">{t("forum.intro")}</p>
      </div>
      <FormError code={query.error} />
      {query.done === "deleted" ? <Notice>{t("forum.done.deleted")}</Notice> : null}
      <ForumStopped forum={forum} />
      <div className="flex flex-wrap gap-2">
        {forum.stop ? null : (
          <LinkButton href="/forum/new" look="primary" data-testid="forum-new">
            {t("forum.new.title")}
          </LinkButton>
        )}
        <LinkButton href="/forum/mine" data-testid="forum-mine">
          {t("forum.mine.title")}
        </LinkButton>
      </div>
      <form method="get" action="/forum" role="search" className="flex gap-2">
        <input
          type="search"
          name="q"
          required
          defaultValue={asked}
          maxLength={FORUM_TITLE_MAX}
          autoComplete="off"
          aria-label={t("forum.search.label")}
          placeholder={t("forum.search.label")}
          className={inputClass}
          data-testid="forum-query"
        />
        <button type="submit" className={secondaryButtonClass}>
          {t("forum.search.submit")}
        </button>
      </form>
      <Tabs
        label={t("forum.title")}
        items={TABS.map((tab) => ({
          key: tab ?? "all",
          href: address(tab ? { kind: tab } : {}),
          label: t(`forum.list.${tab ?? "all"}`),
          current: !asked && tab === kind,
          testId: `forum-tab-${tab ?? "all"}`,
        }))}
      />
      {kind === "wish" && !asked ? (
        <div className="space-y-2">
          <Choices aria-label={t("forum.list.wish")}>
            <a
              href={address({ kind })}
              {...(votes ? {} : { "aria-current": "page" as const })}
              data-testid="forum-sort-latest"
            >
              {t("forum.list.latest")}
            </a>
            <a
              href={address({ kind, sort: "votes" })}
              {...(votes ? { "aria-current": "page" as const } : {})}
              data-testid="forum-sort-votes"
            >
              {t("forum.list.votes")}
            </a>
          </Choices>
          <p className="max-w-prose text-sm text-muted">{t("forum.vote.help")}</p>
        </div>
      ) : null}
      {asked ? (
        <p role="status" className="text-muted" data-testid="forum-found">
          {threads.items.length > 0
            ? t("forum.search.found", { count: threads.items.length, words: asked })
            : t("forum.search.none")}
        </p>
      ) : threads.items.length === 0 ? (
        <p className="text-muted">{t("forum.list.empty")}</p>
      ) : null}
      <ThreadRows threads={threads.items} />
      {threads.nextCursor && !asked ? (
        <LinkButton
          href={address({
            ...(kind ? { kind } : {}),
            ...(votes ? { sort: "votes" } : {}),
            cursor: threads.nextCursor,
          })}
          data-testid="forum-more"
        >
          {t("forum.list.more")}
        </LinkButton>
      ) : null}
      <LinkRows
        items={[
          ...(forums
            ? [
                {
                  key: "forums",
                  href: "/forums",
                  label: t("forums.title"),
                  hint: t("forums.hint"),
                  testId: "forum-others",
                },
              ]
            : []),
          { key: "support", href: "/support", label: t("forum.supportLink") },
        ]}
      />
    </div>
  );
}
