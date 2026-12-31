// SPDX-License-Identifier: AGPL-3.0-only
// The chat of a forum's members (P3.42 part C2, ADR 0104, docs/dpia-forum.md
// section 10) as the server renders it: what one is told before one joins,
// the messages with what one can do with each, one's own choices, and the
// moderators' switch. Nothing here says, or lets anybody work out, how many
// or who is in the chat, who has read or who writes (G4).
import type { ForumChatMessage, ForumChatStop, SubjectForum } from "@laganda/shared";
import { foldClass, GoLink, LinkButton, LinkRows, openerClass, TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, secondaryButtonClass } from "./action-form.tsx";
import { authorOf, type Moderates, PostActions } from "./forum.tsx";
import { opsFormats } from "./ops.tsx";
import { PlainText } from "./support.tsx";
import { TapChoice } from "./tap-choice.tsx";

const ForumId = ({ forum }: { forum: SubjectForum }) => (
  <input type="hidden" name="forumId" value={forum.id} />
);

/** Whether the reader is in the forum's chat, and it is on. */
export const readsChat = (forum: SubjectForum): boolean =>
  forum.chat?.on === true && forum.chat.joined;

/** The chat with this message last on the page, and in view. */
export const chatAt = (forumId: string, messageId: string) =>
  `/forums/${forumId}/chat?at=${messageId}#${messageId}`;
/** The ID just above: the messages before it are those up to and with `id`. */
export function followingId(id: string): string {
  const next = (BigInt(`0x${id.replaceAll("-", "")}`) + 1n).toString(16).padStart(32, "0");
  return next.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

/** That something is a message in the chat, for those who look after the forum. */
export async function InChat({ href }: { href: string | null }) {
  const t = await getTranslations("forums.chat");
  return href ? (
    <GoLink href={href}>{t("in")}</GoLink>
  ) : (
    <p className="text-sm text-muted" data-testid="forum-in-chat">
      {t("in")}
    </p>
  );
}

/** The way to the chat from the forum's page; nothing while there is none for the reader. */
export async function ForumChatRow({ forum }: { forum: SubjectForum }) {
  const { chat } = forum;
  if (!chat?.on || chat.stop === "protected") return null;
  const t = await getTranslations("forums.chat");
  return (
    <LinkRows
      testId="forum-chat-row"
      items={[
        {
          key: "chat",
          href: `/forums/${forum.id}/chat`,
          label: t("title"),
          hint: !chat.joined ? (
            t("row.outside")
          ) : chat.unread ? (
            <strong>{t("row.unread")}</strong>
          ) : (
            t("row.joined")
          ),
        },
      ]}
    />
  );
}

/** Who reads, and what others see of oneself: said before one joins, and there to read after. */
export async function ForumChatFacts() {
  const t = await getTranslations("forums.chat.before");
  return (
    <ul className="max-w-prose list-disc space-y-1 pl-6 text-sm" data-testid="forum-chat-facts">
      {(["readers", "shown", "quiet", "kept", "moderators"] as const).map((fact) => (
        <li key={fact}>{t(fact)}</li>
      ))}
    </ul>
  );
}

export async function JoinForumChat({ forum }: { forum: SubjectForum }) {
  const t = await getTranslations("forums.chat");
  return (
    <section
      aria-label={t("join")}
      className="space-y-3 rounded-lg border border-border p-4"
      data-testid="forum-chat-join"
    >
      <p>{t("intro")}</p>
      <ForumChatFacts />
      <ActionForm action="forums-chat-join">
        <ForumId forum={forum} />
        <button type="submit" className={buttonClass}>
          {t("join")}
        </button>
      </ActionForm>
    </section>
  );
}

/** What stops the reader from writing, or from being in the chat at all. */
export async function ForumChatStopped({
  forum,
  stop,
}: {
  forum: SubjectForum;
  stop: ForumChatStop;
}) {
  const t = await getTranslations();
  return (
    <p className="max-w-prose rounded-md bg-raised px-3 py-2" data-testid="forum-chat-stopped">
      {/* Why it is closed the forum's own state says best. */}
      {stop === "closed" && forum.state !== "open"
        ? t(`forums.states.${forum.state}`)
        : t(`forums.chat.stops.${stop}`)}{" "}
      {stop === "shut_out" ? (
        <TextLink href="/forum/mine">{t("forum.stops.why")}</TextLink>
      ) : stop === "not_member" ? (
        <TextLink href={`/forums/${forum.id}`}>{forum.name}</TextLink>
      ) : null}
    </p>
  );
}

/**
 * What one can do with a message is half a dozen forms, too much to send with
 * each of them: it is fetched for the one that was chosen.
 */
interface More {
  /** The chosen message. */
  id: string | null;
  /** The page they are on, to which the choice is added. */
  page: string;
}

async function Message({
  message: m,
  forumId,
  moderates,
  more,
}: {
  message: ForumChatMessage;
  forumId: string;
  moderates: Moderates;
  more: More;
}) {
  const [t, format] = await Promise.all([getTranslations(), opsFormats()]);
  const named = m.state === "shown" || m.body !== null;
  return (
    <li
      id={m.id}
      className={`max-w-[85%] rounded-lg px-3 py-2 ${m.mine ? "self-end bg-accent-soft" : "self-start border border-border"}`}
      data-testid="forum-chat-message"
      data-state={m.state}
    >
      {m.state === "deleted" ? null : (
        <p className="break-words text-xs text-muted">
          {named ? (
            <span className="font-semibold text-fg">{authorOf(t, { ...m, official: false })}</span>
          ) : null}
          {named ? " · " : null}
          <time dateTime={m.at}>{format.time(m.at)}</time>
          {m.editedAt ? ` · ${t("forum.edited")}` : null}
        </p>
      )}
      {m.state === "shown" ? null : (
        <p className="text-sm text-muted">
          {m.state === "muted"
            ? t("forum.state.muted")
            : m.state === "hidden" && !m.mine && m.hiddenGround
              ? t("forums.chat.states.hidden", { ground: t(`forum.grounds.${m.hiddenGround}`) })
              : t(`forums.chat.states.${m.state === "deleted" ? "deleted" : "hiddenMine"}`)}
        </p>
      )}
      {m.body === null ? null : <PlainText>{m.body}</PlainText>}
      {m.state === "shown" || (m.state === "hidden" && m.mine) ? (
        more.id === m.id ? (
          <PostActions post={m} threadId={forumId} moderates={moderates} chat />
        ) : (
          <TextLink
            href={`${more.page}more=${m.id}#${m.id}`}
            className="text-sm"
            data-testid="forum-chat-more"
          >
            {t("forum.post.actions")}
          </TextLink>
        )
      ) : null}
    </li>
  );
}

/** In the order they were written, the newest last. */
export async function ForumChatMessages({
  messages,
  forum,
  more,
}: {
  messages: readonly ForumChatMessage[];
  forum: SubjectForum;
  more: More;
}) {
  const t = await getTranslations();
  if (messages.length === 0) return <p className="text-muted">{t("chat.noMessages")}</p>;
  return (
    <ol
      className="flex flex-col gap-2"
      aria-live="polite"
      aria-label={t("forums.chat.title")}
      data-testid="forum-chat-messages"
    >
      {messages.map((m) => (
        <Message
          key={m.id}
          message={m}
          more={more}
          forumId={forum.id}
          moderates={forum.moderates ? { forumId: forum.id } : null}
        />
      ))}
    </ol>
  );
}

/** Below the messages: notices, who sees what, and the way out. */
export async function ForumChatChoices({ forum }: { forum: SubjectForum }) {
  const t = await getTranslations("forums.chat");
  const notices = forum.chat?.notices === true;
  return (
    <div className="space-y-4">
      <section aria-labelledby="notices" className="space-y-2">
        <h2 id="notices" className="font-semibold">
          {t("notices.label")}
        </h2>
        <ActionForm
          action="forums-chat-notices"
          className="flex flex-wrap gap-2"
          testId="forum-chat-notices"
        >
          <ForumId forum={forum} />
          <TapChoice name="on" value="1" chosen={notices} testId="forum-chat-notices-on">
            {t("notices.on")}
          </TapChoice>
          <TapChoice name="on" value="0" chosen={!notices} testId="forum-chat-notices-off">
            {t("notices.off")}
          </TapChoice>
        </ActionForm>
        <p className="max-w-prose text-sm text-muted">{t("notices.hint")}</p>
      </section>
      <details>
        <summary className={foldClass}>{t("about")}</summary>
        <div className="mt-2">
          <ForumChatFacts />
        </div>
      </details>
      <details data-testid="forum-chat-leave">
        <summary className={openerClass}>{t("leave.open")}</summary>
        <ActionForm action="forums-chat-leave" className="mt-2 max-w-prose space-y-3">
          <ForumId forum={forum} />
          <p className="text-sm">{t("leave.text")}</p>
          <button type="submit" className={secondaryButtonClass}>
            {t("leave.open")}
          </button>
        </ActionForm>
      </details>
    </div>
  );
}

/** For whoever moderates, among the settings; an open forum has no chat (G1). */
export async function ForumChatSwitch({ forum }: { forum: SubjectForum }) {
  if (forum.entry === "open" || !forum.chat) return null;
  const t = await getTranslations("forums.chat.turn");
  const { on } = forum.chat;
  // A closed forum: nobody could write in it. It can still be turned off.
  if (!on && forum.state === "closed") return null;
  return (
    <section aria-labelledby="chat" className="space-y-3" data-testid="forums-chat-settings">
      <h2 id="chat" className="text-lg font-semibold">
        {t("title")}
      </h2>
      <p className="max-w-prose text-sm">{t(on ? "isOn" : "isOff")}</p>
      <ActionForm action="forums-chat-turn">
        <ForumId forum={forum} />
        <button type="submit" name="on" value={on ? "0" : "1"} className={secondaryButtonClass}>
          {t(on ? "off" : "on")}
        </button>
      </ActionForm>
      {on ? <LinkButton href={`/forums/${forum.id}/chat`}>{t("open")}</LinkButton> : null}
    </section>
  );
}
