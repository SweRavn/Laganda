// SPDX-License-Identifier: AGPL-3.0-only
// The chat for a forum's members (P3.42 part C2, ADR 0104): the latest
// messages, the newest last, or older ones by page. Whoever has not joined is
// told who reads what, and joins with one press. Everything works without
// JavaScript; with it, new messages show at once.
import { randomUUID } from "node:crypto";

import { FORUM_CHAT_MESSAGE_MAX, FORUM_RULES_VERSION, isUuid } from "@laganda/shared";
import { BackLink, LinkButton } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { ActionForm, secondaryButtonClass } from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { AcceptForumRules } from "../../../../../components/forum.tsx";
import {
  followingId,
  ForumChatChoices,
  ForumChatMessages,
  ForumChatStopped,
  JoinForumChat,
  readsChat,
} from "../../../../../components/forum-chat.tsx";
import { ForumChatRoom } from "../../../../../components/forum-chat-room.tsx";
import { ForumsNotice } from "../../../../../components/forums.tsx";
import { one } from "../../../../../components/ops.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import {
  formDraft,
  getForumChatMessages,
  getSubjectForum,
  requireSession,
} from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ forumId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};
/** What is said of a message as of a post (forum-actions.ts). */
const DONE = ["reported", "hidden"] as const;

export async function generateMetadata() {
  return { title: (await getTranslations())("forums.chat.title") };
}

export default async function ForumChatPage({ params, searchParams }: Props) {
  const [{ forumId }, query] = await Promise.all([params, searchParams]);
  const [t, forum, session] = await Promise.all([
    getTranslations(),
    getSubjectForum(forumId),
    requireSession(),
  ]);
  const reads = readsChat(forum);
  const at = one(query.at);
  const cursor = one(query.cursor);
  const before = isUuid(at) ? followingId(at) : isUuid(cursor) ? cursor : null;
  const [page, draft] = await Promise.all([
    reads ? getForumChatMessages(forum.id, before) : null,
    formDraft("forum-chat-send", query),
  ]);
  const here = `/forums/${forum.id}/chat`;
  const stop = forum.chat ? forum.chat.stop : "not_member";
  const done = DONE.find((d) => d === query.done);
  const own = draft?.get("forumId")?.[0] === forum.id ? draft : null;
  const typed = (name: string) => own?.get(name)?.[0];
  const newest = page?.items.at(-1)?.id ?? null;

  const messages = page ? (
    <>
      {page.nextCursor ? (
        <p>
          <LinkButton href={`${here}?cursor=${page.nextCursor}`} data-testid="forum-chat-older">
            {t("chat.loadOlder")}
          </LinkButton>
        </p>
      ) : null}
      <ForumChatMessages
        messages={page.items}
        forum={forum}
        more={{
          id: one(query.more) ?? null,
          page: before ? `${here}?cursor=${before}&` : `${here}?`,
        }}
      />
    </>
  ) : null;
  return (
    <div className="max-w-2xl space-y-4" data-testid="forum-chat-page">
      <BackLink href={`/forums/${forum.id}`}>{forum.name}</BackLink>
      <PageHeading helpTopic="forums.chat">{t("forums.chat.title")}</PageHeading>
      <FormError code={query.error} />
      {done ? <Notice>{t(`forum.done.${done}`)}</Notice> : <ForumsNotice done={query.done} />}
      {!page ? (
        stop === "not_in_chat" ? (
          <JoinForumChat forum={forum} />
        ) : (
          <ForumChatStopped forum={forum} stop={stop ?? "chat_off"} />
        )
      ) : before ? (
        <>
          <div className="space-y-2">{messages}</div>
          <LinkButton href={here} data-testid="forum-chat-latest">
            {t("forums.chat.latest")}
          </LinkButton>
        </>
      ) : (
        <ForumChatRoom
          forumId={forum.id}
          csrf={session.record.csrf}
          live={!session.record.viewingAs}
          newest={newest}
          unread={forum.chat?.unread === true}
          onward={<LinkButton href="/forums">{t("forums.title")}</LinkButton>}
          below={
            <>
              {stop ? null : (
                <p className="max-w-prose text-sm text-muted">{t("forum.write.careful")}</p>
              )}
              {/* With JavaScript what is on the screen is read; without it, one says so. */}
              {forum.chat?.unread && newest ? (
                <noscript>
                  <ActionForm action="forums-chat-read">
                    <input type="hidden" name="forumId" value={forum.id} />
                    <input type="hidden" name="messageId" value={newest} />
                    <button type="submit" className={secondaryButtonClass}>
                      {t("forums.chat.markRead")}
                    </button>
                  </ActionForm>
                </noscript>
              ) : null}
              <ForumChatChoices forum={forum} />
            </>
          }
          max={FORUM_CHAT_MESSAGE_MAX}
          write={
            stop
              ? { stopped: <ForumChatStopped forum={forum} stop={stop} /> }
              : {
                  back: here,
                  clientId: typed("clientId") ?? randomUUID(),
                  body: typed("body") ?? "",
                  rules: forum.rulesAccepted ? null : (
                    <AcceptForumRules forum={forum} accepted={typed("acceptRules") === "1"} />
                  ),
                  rulesVersion: FORUM_RULES_VERSION,
                }
          }
          texts={{
            field: t("chat.placeholder"),
            send: t("chat.send"),
            sending: t("chat.sending"),
            failed: t("chat.failed"),
            refused: t("chat.refused"),
            retry: t("chat.retry"),
            offline: t("chat.offline"),
            closed: t("forums.chat.closed"),
            reasons: {
              forum_daily_limit: t("joinErrors.forum_daily_limit"),
              forum_rules_required: t("joinErrors.forum_rules_required"),
            },
          }}
        >
          {messages}
        </ForumChatRoom>
      )}
    </div>
  );
}
