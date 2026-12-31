// SPDX-License-Identifier: AGPL-3.0-only
// One's own in the forum (P3.42 part B): what one has written, what a
// moderator has decided about it with the way to object, and whom one has
// hidden. For oneself only: nobody else has such a page (F5).
import { FORUM_OBJECTION_MAX, type ForumDecision } from "@laganda/shared";
import { BackLink, LinkButton, LinkRows, openerClass, TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { authorOf } from "../../../../components/forum.tsx";
import { ForumsNotice } from "../../../../components/forums.tsx";
import { one, opsFormats } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { PlainText } from "../../../../components/support.tsx";
import {
  findForum,
  findForums,
  getMyForumDecisions,
  getMyForumHiddenAuthors,
  getMyForumPosts,
} from "../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const DONE = ["deleted", "objected", "shown"] as const;
/** So much of a message in a chat, which has no heading. */
const START = 80;

export async function generateMetadata() {
  return { title: (await getTranslations())("forum.mine.title") };
}

async function Decision({ decision: d }: { decision: ForumDecision }) {
  const [t, format] = await Promise.all([getTranslations(), opsFormats()]);
  return (
    <li
      className="space-y-2 rounded-lg border border-border p-4"
      data-testid="forum-decision"
      data-kind={d.kind}
    >
      <p className="font-medium">
        {t(
          d.kind === "hidden" && d.chatForumId
            ? "forums.chat.hiddenMine"
            : `forum.decision.${d.kind}`,
        )}
      </p>
      <p className="break-words text-sm text-muted">
        {[
          ...(d.forumName ? [d.forumName] : []),
          format.day(d.at),
          t("forum.decision.why", { ground: t(`forum.grounds.${d.ground}`) }),
          ...(d.ended
            ? [t("forum.decision.ended")]
            : d.kind === "shut_out"
              ? [
                  d.until
                    ? t("forum.decision.until", { date: format.day(d.until) })
                    : t("forum.decision.noEnd"),
                ]
              : []),
        ].join(" · ")}
      </p>
      {d.reason ? <PlainText>{d.reason}</PlainText> : null}
      {d.postId ? (
        <LinkButton href={`/forum/mine/${d.postId}`}>{t("forum.post.edit")}</LinkButton>
      ) : null}
      {d.answer ? (
        <div>
          <p className="text-sm font-medium">{t("forum.decision.answer")}</p>
          <PlainText>{d.answer}</PlainText>
        </div>
      ) : d.objectedAt ? (
        <p className="text-sm">
          {t("forum.decision.objected", { date: format.day(d.objectedAt) })}
        </p>
      ) : d.ended ? null : (
        <details data-testid="forum-object">
          <summary className={openerClass}>{t("forum.decision.object")}</summary>
          <ActionForm action="forum-object" className="mt-2 max-w-prose space-y-3">
            <input type="hidden" name="decisionId" value={d.id} />
            <p className="text-sm">{t("forum.decision.objectText")}</p>
            <label className="block space-y-1">
              <span className="block text-sm font-medium">{t("forum.decision.objectLabel")}</span>
              <textarea
                name="body"
                required
                rows={4}
                maxLength={FORUM_OBJECTION_MAX}
                className={inputClass}
              />
            </label>
            <button type="submit" className={buttonClass}>
              {t("forum.decision.objectSend")}
            </button>
          </ActionForm>
        </details>
      )}
    </li>
  );
}

export default async function MyForumPage({ searchParams }: Props) {
  const query = await searchParams;
  const [t, format, product, forums, posts, decisions, hidden] = await Promise.all([
    getTranslations(),
    opsFormats(),
    findForum(),
    findForums(),
    getMyForumPosts(one(query.cursor) || null),
    getMyForumDecisions(),
    getMyForumHiddenAuthors(one(query.authors) || null),
  ]);
  const startOf = (body: string | null) =>
    body && body.length > START ? `${body.slice(0, START).trimEnd()}…` : (body ?? "");
  const elsewhere = (p: { forumId?: string | undefined }) =>
    product !== null && p.forumId !== undefined && p.forumId !== product.id;
  const done = DONE.find((d) => d === query.done);
  return (
    <div className="max-w-2xl space-y-8" data-testid="forum-mine-page">
      <div className="space-y-2">
        <BackLink href="/forum">{t("forum.title")}</BackLink>
        <PageHeading helpTopic="forum.home">{t("forum.mine.title")}</PageHeading>
        <p className="text-muted">{t("forum.mine.intro")}</p>
        {forums ? (
          <p>
            <TextLink href="/forums">{t("forums.title")}</TextLink>
          </p>
        ) : null}
      </div>
      <FormError code={query.error} />
      {done ? <Notice>{t(`forum.done.${done}`)}</Notice> : <ForumsNotice done={query.done} />}

      {decisions.items.length > 0 ? (
        <section aria-labelledby="decisions" className="space-y-2">
          <h2 id="decisions" className="text-lg font-semibold">
            {t("forum.mine.decisions")}
          </h2>
          <ul className="space-y-3">
            {decisions.items.map((d) => (
              <Decision key={d.id} decision={d} />
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="posts" className="space-y-2">
        <h2 id="posts" className="text-lg font-semibold">
          {t("forum.mine.posts")}
        </h2>
        {posts.items.length === 0 ? <p className="text-muted">{t("forum.mine.noPosts")}</p> : null}
        <LinkRows
          testId="forum-own-posts"
          items={posts.items.map((p) => ({
            key: p.id,
            href: `/forum/mine/${p.id}`,
            label: (
              <span className="break-words">
                {p.kind === "chat" ? startOf(p.body) : (p.title ?? t("forum.noTitle"))}
              </span>
            ),
            hint: [
              ...(p.kind === "chat"
                ? [t("forums.chat.in")]
                : // An older server knows the kind and the heading in the forum about the product only.
                  p.forumName || !elsewhere(p)
                  ? [t(p.opening ? `forum.kinds.${p.kind}` : "forum.mine.answerTo")]
                  : [t(p.opening ? "forums.mine.elsewhere" : "forums.mine.answerElsewhere")]),
              ...(p.forumName ? [p.forumName] : []),
              format.day(p.at),
              ...(p.state === "hidden" ? [t("forum.mine.hidden")] : []),
            ].join(" · "),
          }))}
        />
        {posts.nextCursor ? (
          <LinkButton href={`/forum/mine?cursor=${posts.nextCursor}`}>
            {t("forum.list.more")}
          </LinkButton>
        ) : null}
      </section>

      {hidden.items.length > 0 ? (
        <section aria-labelledby="authors" className="space-y-2">
          <h2 id="authors" className="text-lg font-semibold">
            {t("forum.mine.authors")}
          </h2>
          <ul className="divide-y divide-border" data-testid="forum-hidden-authors">
            {hidden.items.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="break-words">
                  {h.author
                    ? authorOf(t, { author: h.author, official: false, mine: false })
                    : t("forum.mine.authorGone")}
                </span>
                <ActionForm action="forum-show-author">
                  <input type="hidden" name="hiddenAuthorId" value={h.id} />
                  <button type="submit" className={secondaryButtonClass}>
                    {t("forum.mine.showAuthor")}
                  </button>
                </ActionForm>
              </li>
            ))}
          </ul>
          {hidden.nextCursor ? (
            <LinkButton href={`/forum/mine?authors=${hidden.nextCursor}`}>
              {t("forum.list.more")}
            </LinkButton>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
