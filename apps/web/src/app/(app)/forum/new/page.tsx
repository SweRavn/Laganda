// SPDX-License-Identifier: AGPL-3.0-only
// A question or a wish (P3.42 part B), in two steps that need no JavaScript:
// first what it is about, then the help pages and the threads that are like
// it, and only below them the rest of the form.
import { helpAddress, helpLike } from "@laganda/help";
import { FORUM_TITLE_MAX, forumAlikeWords } from "@laganda/shared";
import { BackLink, LinkRows, TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../components/action-form.tsx";
import { FormError } from "../../../../components/form-error.tsx";
import { ForumElsewhere, ForumStopped, ThreadRows } from "../../../../components/forum.tsx";
import { ForumFields } from "../../../../components/forum-form.tsx";
import { one } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { formDraft, getForum, searchForum } from "../../../../server/data.ts";
import { helpIndex } from "../../../../server/help.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const KINDS = ["question", "wish"] as const;

export async function generateMetadata() {
  return { title: (await getTranslations())("forum.new.title") };
}

export default async function NewForumThreadPage({ searchParams }: Props) {
  const query = await searchParams;
  const [t, locale, forum, draft] = await Promise.all([
    getTranslations(),
    getLocale(),
    getForum(),
    formDraft("forum-ask", query),
  ]);
  const kind = KINDS.find((k) => k === one(query.kind)) ?? "question";
  const title = one(query.title).trim().slice(0, FORUM_TITLE_MAX);
  const heading = (
    <>
      <BackLink href="/forum">{t("forum.title")}</BackLink>
      <PageHeading helpTopic="forum.home">
        {t(title ? `forum.new.${kind}` : "forum.new.title")}
      </PageHeading>
    </>
  );
  if (forum.stop) {
    return (
      <div className="max-w-2xl space-y-6">
        {heading}
        <ForumStopped forum={forum} />
      </div>
    );
  }
  if (!title) {
    return (
      <div className="max-w-2xl space-y-6" data-testid="forum-new-heading">
        {heading}
        <ForumElsewhere />
        <form method="get" action="/forum/new" className="space-y-4">
          <fieldset>
            <legend className="text-sm font-medium">{t("forum.new.kind")}</legend>
            <div className="flex flex-wrap gap-x-6">
              {KINDS.map((k) => (
                <label key={k} className="inline-flex min-h-11 items-center gap-2">
                  <input type="radio" name="kind" value={k} defaultChecked={k === kind} required />
                  {t(`forum.new.${k}`)}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("forum.new.heading")}</span>
            <input name="title" required maxLength={FORUM_TITLE_MAX} className={inputClass} />
            <span className="block text-xs text-muted">{t("forum.new.headingHelp")}</span>
          </label>
          <button type="submit" className={buttonClass}>
            {t("forum.new.next")}
          </button>
        </form>
      </div>
    );
  }
  const help = helpLike(helpIndex(locale), forumAlikeWords(title)).slice(0, 4);
  const alike = await searchForum(forum.id, title, true);
  return (
    <div className="max-w-2xl space-y-6" data-testid="forum-new-text">
      {heading}
      <p className="break-words text-lg">
        {title}{" "}
        <TextLink href={`/forum/new?kind=${kind}`} className="text-sm">
          {t("forum.new.change")}
        </TextLink>
      </p>
      <section
        aria-labelledby="alike"
        className="space-y-3 rounded-lg border border-border bg-raised p-4"
        data-testid="forum-alike"
      >
        <h2 id="alike" className="text-lg font-semibold">
          {t("forum.alike.title")}
        </h2>
        {help.length + alike.items.length === 0 ? (
          <p className="text-muted">{t("forum.alike.none")}</p>
        ) : null}
        {help.length > 0 ? (
          <div>
            <h3 className="text-sm font-medium">{t("forum.alike.help")}</h3>
            <LinkRows
              testId="forum-alike-help"
              items={help.map((page) => ({
                key: page.id,
                href: helpAddress(locale, page.id),
                label: page.title,
                hint: page.summary,
              }))}
            />
          </div>
        ) : null}
        {alike.items.length > 0 ? (
          <div>
            <h3 className="text-sm font-medium">{t("forum.alike.threads")}</h3>
            <ThreadRows threads={alike.items} />
          </div>
        ) : null}
      </section>
      <FormError code={query.error} />
      <ActionForm
        action="forum-ask"
        className="space-y-4"
        testId="forum-ask-form"
        draft="forum-ask"
      >
        <input type="hidden" name="forumId" value={forum.id} />
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="title" value={title} />
        <ForumFields forum={forum} label={t("forum.write.body")} draft={draft} />
        <button type="submit" className={buttonClass}>
          {t(kind === "wish" ? "forum.write.sendWish" : "forum.write.sendQuestion")}
        </button>
      </ActionForm>
    </div>
  );
}
