// SPDX-License-Identifier: AGPL-3.0-only
// One's own post, to change it or delete it (P3.42 part B): possible at any
// time, also for whoever is shut out or has got a protected identity.
import { FORUM_CHAT_MESSAGE_MAX, FORUM_TITLE_MAX, type OwnForumPost } from "@laganda/shared";
import { BackLink } from "@laganda/ui/links";
import { notFound } from "next/navigation";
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
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getForum, getMyForumPost } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ postId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("forum.mine.title") };
}

/** A message in a forum's chat (part C2): text only, and in no thread to go back to. */
async function OwnMessage({
  post,
  fromChat,
  error,
}: {
  post: OwnForumPost;
  /** Else one's own page: the forum may not be there any more. */
  fromChat: string | null;
  error: string | string[] | undefined;
}) {
  const t = await getTranslations();
  const back = fromChat ? `/forums/${fromChat}/chat` : "/forum/mine";
  const ids = (
    <>
      <input type="hidden" name="postId" value={post.id} />
      <input type="hidden" name="chat" value="1" />
    </>
  );
  return (
    <div className="max-w-2xl space-y-6" data-testid="forum-own-message">
      <BackLink href={back}>{t(fromChat ? "forums.chat.title" : "forum.mine.title")}</BackLink>
      <PageHeading helpTopic="forums.chat">{t("forums.chat.edit")}</PageHeading>
      {post.forumName ? <p className="break-words text-sm text-muted">{post.forumName}</p> : null}
      <FormError code={error} />
      <ActionForm action="forum-post-update" className="space-y-4" guard>
        {ids}
        {fromChat ? <input type="hidden" name="chatForumId" value={fromChat} /> : null}
        <p className="max-w-prose text-sm">{t("forum.write.careful")}</p>
        <textarea
          name="body"
          required
          rows={4}
          maxLength={FORUM_CHAT_MESSAGE_MAX}
          defaultValue={post.body ?? ""}
          aria-label={t("forums.chat.edit")}
          className={inputClass}
        />
        <button type="submit" className={buttonClass}>
          {t("forum.post.save")}
        </button>
      </ActionForm>
      <ActionForm
        action="forum-post-delete"
        back={back}
        className="space-y-2"
        testId="forum-delete"
      >
        {ids}
        <p className="max-w-prose text-sm">{t("forums.chat.remove.text")}</p>
        <button type="submit" className={secondaryButtonClass}>
          {t("forums.chat.delete")}
        </button>
      </ActionForm>
    </div>
  );
}

export default async function OwnForumPostPage({ params, searchParams }: Props) {
  const [{ postId }, query] = await Promise.all([params, searchParams]);
  const [t, post] = await Promise.all([getTranslations(), getMyForumPost(postId)]);
  if (post.state === "deleted") notFound();
  if (post.kind === "chat") {
    const fromChat = query.from === "chat" ? (post.forumId ?? null) : null;
    return <OwnMessage post={post} fromChat={fromChat} error={query.error} />;
  }
  // Older servers have one forum and do not say which.
  const forumId = post.forumId ?? (await getForum()).id;
  const ids = (
    <>
      <input type="hidden" name="postId" value={post.id} />
      <input type="hidden" name="threadId" value={post.threadId} />
    </>
  );
  return (
    <div className="max-w-2xl space-y-6" data-testid="forum-own-post">
      <BackLink href={`/forum/${post.threadId}`}>
        {post.title ?? t(post.opening ? "forum.noTitle" : "ops.forum.reports.see")}
      </BackLink>
      <PageHeading helpTopic="forum.home">{t("forum.post.edit")}</PageHeading>
      <FormError code={query.error} />
      <ActionForm action="forum-post-update" className="space-y-4" guard>
        {ids}
        {post.opening ? (
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("forum.new.heading")}</span>
            <input
              name="title"
              required
              maxLength={FORUM_TITLE_MAX}
              defaultValue={post.title ?? ""}
              className={inputClass}
            />
          </label>
        ) : null}
        <p className="max-w-prose text-sm">{t("forum.write.careful")}</p>
        <ForumBody
          upload={forumId}
          label={t(post.opening ? "forum.write.body" : "forum.write.answer")}
          text={editableText(post)}
          pictures={post.pictures}
        />
        <button type="submit" className={buttonClass}>
          {t("forum.post.save")}
        </button>
      </ActionForm>
      <ActionForm action="forum-post-delete" className="space-y-2" testId="forum-delete">
        {ids}
        <p className="max-w-prose text-sm">{t("forum.post.deleteText")}</p>
        <button type="submit" className={secondaryButtonClass}>
          {t("forum.post.deleteNow")}
        </button>
      </ActionForm>
    </div>
  );
}
