// SPDX-License-Identifier: AGPL-3.0-only
// One question, wish or piece of news with its answers (P3.42 part B). The
// answer that helped comes first. A wish's votes are a number: nobody sees
// whose they are.
import { BackLink, LinkButton } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { ForumStopped, PostView } from "../../../../components/forum.tsx";
import { ForumFields } from "../../../../components/forum-form.tsx";
import { one } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { formDraft, getForum, getForumThread, getMe } from "../../../../server/data.ts";

type Props = {
  params: Promise<{ threadId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};
const DONE = ["asked", "answered", "changed", "reported", "hidden"] as const;

export async function generateMetadata() {
  return { title: (await getTranslations())("forum.title") };
}

export default async function ForumThreadPage({ params, searchParams }: Props) {
  const [{ threadId }, query] = await Promise.all([params, searchParams]);
  const cursor = one(query.cursor);
  const [t, forum, thread, me, draft] = await Promise.all([
    getTranslations(),
    getForum(),
    getForumThread(threadId, cursor || null),
    getMe(),
    formDraft("forum-answer", query),
  ]);
  const moderates = me.operatorCapabilities?.includes("forum") === true;
  const done = DONE.find((d) => d === query.done);
  const answers = thread.posts.filter((p) => p.id !== thread.helpedPost?.id);
  const marks = thread.kind === "question" && thread.mine;
  const deleted = thread.opening.state === "deleted";
  const own = { threadId: thread.id, page: cursor, moderates };
  return (
    <div className="max-w-2xl space-y-6" data-testid="forum-thread-page">
      <BackLink href="/forum">{t("forum.title")}</BackLink>
      <div className="space-y-1">
        <PageHeading helpTopic="forum.home" className="break-words text-2xl font-semibold">
          {thread.title ?? t("forum.noTitle")}
        </PageHeading>
        <p className="text-sm text-muted">{t(`forum.kinds.${thread.kind}`)}</p>
      </div>
      <FormError code={query.error} />
      {done ? <Notice>{t(`forum.done.${done}`)}</Notice> : null}
      <PostView post={thread.opening} {...own} />

      {thread.kind === "wish" ? (
        <section className="space-y-2" aria-label={t("forum.vote.give")}>
          <p className="font-medium" data-testid="forum-votes">
            {t("forum.votes", { count: thread.votes })}
          </p>
          {forum.stop || deleted ? null : (
            <ActionForm action={thread.voted ? "forum-vote-back" : "forum-vote"}>
              <input type="hidden" name="threadId" value={thread.id} />
              <button
                type="submit"
                className={thread.voted ? secondaryButtonClass : buttonClass}
                data-testid="forum-vote"
              >
                {t(thread.voted ? "forum.vote.take" : "forum.vote.give")}
              </button>
            </ActionForm>
          )}
          <p className="max-w-prose text-sm text-muted">{t("forum.vote.help")}</p>
        </section>
      ) : null}

      {thread.helpedPost ? (
        <section
          aria-labelledby="helped"
          className="space-y-2 rounded-lg border border-border bg-raised p-4"
          data-testid="forum-helped-answer"
        >
          <h2 id="helped" className="text-lg font-semibold">
            {t("forum.helped.title")}
          </h2>
          <PostView post={thread.helpedPost} {...own} mayMark={marks} helped />
        </section>
      ) : null}

      <section aria-labelledby="answers" className="space-y-4">
        <h2 id="answers" className="text-lg font-semibold">
          {t("forum.answers", { count: thread.replies })}
        </h2>
        {answers.length > 0 ? (
          <ol className="divide-y divide-border" data-testid="forum-answers">
            {answers.map((post) => (
              <li key={post.id} className="py-4">
                <PostView post={post} {...own} mayMark={marks && !post.mine} />
              </li>
            ))}
          </ol>
        ) : null}
        {thread.nextCursor ? (
          <LinkButton href={`/forum/${thread.id}?cursor=${thread.nextCursor}`}>
            {t("forum.moreAnswers")}
          </LinkButton>
        ) : null}
      </section>

      <ForumStopped forum={forum} />
      {forum.stop ? null : (
        <ActionForm
          action="forum-answer"
          className="space-y-4"
          testId="forum-answer-form"
          draft={`forum-answer.${thread.id}`}
        >
          <input type="hidden" name="threadId" value={thread.id} />
          <ForumFields
            forum={forum}
            label={t("forum.write.answer")}
            draft={draft?.get("threadId")?.[0] === thread.id ? draft : null}
            load="focus"
          />
          <button type="submit" className={buttonClass}>
            {t("forum.write.sendAnswer")}
          </button>
        </ActionForm>
      )}
      {moderates ? (
        <LinkButton href={`/ops/forum/write?thread=${thread.id}`} data-testid="forum-official">
          {t("ops.forum.write.title")}
        </LinkButton>
      ) : null}
    </div>
  );
}
