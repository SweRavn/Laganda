// SPDX-License-Identifier: AGPL-3.0-only
// Whoever runs the service writes in the forum (P3.42 part B): news, or with
// ?thread an answer, or with ?post what was written is changed. The name of
// the operator is not shown, only the product's.
import { randomUUID } from "node:crypto";

import { FORUM_TITLE_MAX, isUuid } from "@laganda/shared";
import { BackLink } from "@laganda/ui/links";
import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { editableText } from "../../../../../components/forum.tsx";
import { ForumBody } from "../../../../../components/forum-form.tsx";
import { one, type OpsPageProps } from "../../../../../components/ops.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getForumThread, getOpsForum } from "../../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.forum.title") };
}

export default async function OpsForumWritePage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const threadId = one(query.thread);
  const postId = one(query.post);
  const [t, forum, thread] = await Promise.all([
    getTranslations(),
    getOpsForum(),
    isUuid(threadId) ? getForumThread(threadId, one(query.cursor) || null) : null,
  ]);
  if (!forum) forbidden();
  const post = postId
    ? [thread?.opening, thread?.helpedPost, ...(thread?.posts ?? [])].find((p) => p?.id === postId)
    : null;
  if (postId && !post?.official) notFound();
  const heading = post ? post.id === thread?.id : !thread;
  return (
    <div className="max-w-2xl space-y-6" data-testid="ops-forum-write">
      {thread ? (
        <BackLink href={`/forum/${thread.id}`}>{thread.title ?? t("forum.noTitle")}</BackLink>
      ) : null}
      <PageHeading helpTopic="ops.forum">
        {post ? t("forum.post.edit") : t("ops.forum.write.title")}
      </PageHeading>
      <p className="max-w-prose text-muted">
        {t(thread && !heading ? "ops.forum.write.answerIntro" : "ops.forum.write.intro")}
      </p>
      <FormError code={query.error} />
      <ActionForm
        action={post ? "ops-forum-update" : "ops-forum-write"}
        className="space-y-4"
        testId="ops-forum-write-form"
        guard
      >
        {post ? (
          <input type="hidden" name="postId" value={post.id} />
        ) : (
          <input type="hidden" name="clientId" value={randomUUID()} />
        )}
        {thread ? <input type="hidden" name="threadId" value={thread.id} /> : null}
        {heading ? (
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("ops.forum.write.heading")}</span>
            <input
              name="title"
              required
              maxLength={FORUM_TITLE_MAX}
              defaultValue={post ? (thread?.title ?? "") : ""}
              className={inputClass}
            />
          </label>
        ) : null}
        <ForumBody
          upload="ops"
          label={t("ops.forum.write.body")}
          text={post ? editableText(post) : ""}
          pictures={post?.pictures ?? []}
        />
        <button type="submit" className={buttonClass}>
          {t(post ? "forum.post.save" : "ops.forum.write.send")}
        </button>
      </ActionForm>
      {post ? (
        <ActionForm action="ops-forum-delete" testId="ops-forum-delete">
          <input type="hidden" name="postId" value={post.id} />
          <button type="submit" className={secondaryButtonClass}>
            {t("forum.post.deleteNow")}
          </button>
        </ActionForm>
      ) : null}
    </div>
  );
}
