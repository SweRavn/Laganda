// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The chat of a forum's members while it is open (P3.42 part C2, ADR 0104).
// The messages are the server's (forum-chat.tsx), and the page is fetched
// again when something is written, changed or missed. What is here is what
// needs JavaScript: the connection, that one has read, and sending in place.
// Without it the same form is posted (forum-chat-send). Nothing here says or
// asks who else is in the chat.
import type { ForumChatMessage } from "@laganda/shared";
import { buttonClass, quietButtonClass } from "@laganda/ui/look";
import { useRouter } from "next/navigation";
import {
  type FormEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import {
  ApiRefusal,
  isTemporary,
  type OutgoingMessage,
  retryDelayMs,
  SEND_TIMEOUT_MS,
} from "./chat-outbox.ts";
import { useRealtime } from "./realtime.ts";
import { uuidv7 } from "./uuid.ts";

/** One's own on its way; `sentId`: stored, and shown until the page has it. */
type Outgoing = Omit<OutgoingMessage, "mentions" | "replyToId"> & {
  acceptRules: number | null;
  sentId: string | null;
  /** Why it was refused, in words. */
  reason: string | null;
};

export interface ForumChatRoomTexts {
  field: string;
  send: string;
  sending: string;
  failed: string;
  refused: string;
  retry: string;
  offline: string;
  closed: string;
  /** By the API's code. */
  reasons: Record<string, string>;
}

/** What is written in a burst is fetched once. */
const REFRESH_MS = 400;

export function ForumChatRoom({
  forumId,
  csrf,
  live,
  newest,
  unread,
  children,
  onward,
  below,
  write,
  max,
  texts,
}: {
  forumId: string;
  csrf: string;
  /** False while looking at the service as somebody else: the connection is one's own. */
  live: boolean;
  /** The last message on the page. */
  newest: string | null;
  unread: boolean;
  /** The messages. */
  children: ReactNode;
  /** Where one goes when one no longer reads the chat. */
  onward: ReactNode;
  /** What one chooses in the chat, as long as one is in it. */
  below: ReactNode;
  /** What the form needs, or why one does not write here. */
  write:
    | { back: string; clientId: string; body: string; rules: ReactNode; rulesVersion: number }
    | { stopped: ReactNode };
  max: number;
  texts: ForumChatRoomTexts;
}) {
  const router = useRouter();
  const [outgoing, setOutgoing] = useState<Outgoing[]>([]);
  const [closed, setClosed] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const read = useRef(unread ? null : newest);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Something was missed while the page was not looked at. */
  const stale = useRef(false);
  const base = `/api/v1/forums/${forumId}/chat`;

  const call = async (path: string, method = "GET", body?: object): Promise<unknown> => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        accept: "application/json",
        ...(body ? { "content-type": "application/json", "x-csrf-token": csrf } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!response.ok) {
      const problem = (await response.json().catch(() => null)) as { detail?: string } | null;
      throw new ApiRefusal(response.status, problem?.detail);
    }
    return response.json();
  };

  // --- New messages -------------------------------------------------------------------------

  const fetchAgain = () => {
    stale.current = document.visibilityState !== "visible";
    if (stale.current || timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = undefined;
      router.refresh();
    }, REFRESH_MS);
  };
  const first = useRef(true);
  const { offline } = useRealtime({
    csrf,
    on: live && !closed,
    onOpen: (socket) => socket.send(JSON.stringify({ type: "forum_chat.open", forumId })),
    onEvent: (event) => {
      if (!("forumId" in event) || event.forumId !== forumId) return;
      if (event.type === "forum_chat.closed") setClosed(true);
      else if (event.type === "forum_chat.message.updated") fetchAgain();
      else if (event.type === "forum_chat.message.created") {
        if (!newest || event.messageId > newest) fetchAgain();
      } else if (event.type === "forum_chat.opened") {
        // The first time only what came while the page was on its way can be missing.
        if (!first.current) return fetchAgain();
        first.current = false;
        void call(`/messages?limit=1${newest ? `&after=${newest}` : ""}`)
          .then((page) => (page as { items: unknown[] }).items.length > 0 && fetchAgain())
          .catch(() => undefined);
      }
    },
  });
  useEffect(() => () => clearTimeout(timer.current), []);

  // --- Read ---------------------------------------------------------------------------------

  const markRead = useEffectEvent(() => {
    if (document.visibilityState !== "visible") return;
    if (stale.current) fetchAgain();
    if (!live || closed || !newest || read.current === newest) return;
    read.current = newest;
    void call("/read", "PUT", { messageId: newest }).catch(() => (read.current = null));
  });
  useEffect(() => markRead(), [newest]);
  useEffect(() => {
    const look = () => markRead();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, []);

  /** "Mer" of a message: what one can do with it, without losing what is being written. */
  const onMore = (event: MouseEvent<HTMLDivElement>) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>(
      '[data-testid="forum-chat-more"]',
    );
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    router.replace(link.href, { scroll: false });
  };

  // --- Writing ------------------------------------------------------------------------------

  /** Sends it, or sends it again: the same ID, so it is never there twice. */
  const deliver = async (message: Outgoing) => {
    const { id, body, acceptRules } = message;
    const update = (change: Partial<Outgoing>) =>
      setOutgoing((all) => all.map((m) => (m.id === id ? { ...m, ...change } : m)));
    update({ state: "sending", reason: null });
    try {
      const sent = (await call("/messages", "POST", {
        clientId: id,
        body,
        ...(acceptRules ? { acceptRules } : {}),
      })) as ForumChatMessage;
      update({ sentId: sent.id });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      update({
        state: isTemporary(error) ? "waiting" : "refused",
        attempts: message.attempts + 1,
        reason: texts.reasons[code] ?? null,
      });
      if (isTemporary(error)) return;
    }
    // Also when it was refused: the page then says why one does not write here.
    router.refresh();
  };
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = field.current;
    const body = text?.value.trim();
    if (!text || !body || !("rules" in write)) return;
    const accepts = new FormData(event.currentTarget).get("acceptRules") === "1";
    const message: Outgoing = {
      id: uuidv7(),
      body,
      acceptRules: accepts ? write.rulesVersion : null,
      state: "sending",
      attempts: 0,
      sentId: null,
      reason: null,
    };
    text.value = "";
    setOutgoing((all) => [...all, message]);
    // The newest is at the end, where the list begins (flex-col-reverse).
    if (scroller.current) scroller.current.scrollTop = 0;
    void deliver(message);
  };

  const waiting = outgoing.filter((m) => m.state === "waiting");
  const resend = useEffectEvent((id: string) => {
    const message = waiting.find((m) => m.id === id);
    if (message) void deliver(message);
  });
  const waitingKey = waiting.map((m) => `${m.id}:${m.attempts}`).join(" ");
  useEffect(() => {
    if (!waitingKey) return;
    const timers = waitingKey.split(" ").map((entry) => {
      const [id = "", attempts] = entry.split(":");
      return setTimeout(() => resend(id), retryDelayMs(Number(attempts)));
    });
    return () => timers.forEach(clearTimeout);
  }, [waitingKey]);

  if (closed) {
    return (
      <div className="space-y-3" role="status" data-testid="forum-chat-closed">
        <p className="max-w-prose rounded-md bg-raised px-3 py-2">{texts.closed}</p>
        {onward}
      </div>
    );
  }
  const shown = outgoing.filter((m) => !m.sentId || !newest || m.sentId > newest);
  const rules = "rules" in write ? write.rules : null;
  return (
    <>
      {/* As the club's chats: the messages scroll inside, and the field is in view at once. */}
      <div
        className={`flex min-h-64 flex-col gap-3 ${rules ? "" : "max-h-[calc(100dvh-19rem)]"}`}
        data-testid="forum-chat-room"
      >
        {offline ? (
          <p
            role="status"
            className="rounded-md bg-protected-soft px-3 py-1 text-sm"
            data-testid="forum-chat-offline"
          >
            {texts.offline}
          </p>
        ) : null}
        {/* Turned around, it begins at the end, without JavaScript too. */}
        <div
          ref={scroller}
          className={`flex min-h-0 flex-1 flex-col-reverse overflow-y-auto overscroll-contain pr-1 ${rules ? "max-h-96" : ""}`}
          onClick={onMore}
          data-testid="forum-chat-scroll"
        >
          <div className="space-y-2">
            {children}
            {shown.length > 0 ? (
              <ul className="flex flex-col gap-2">
                {shown.map((m) => (
                  <li
                    key={m.id}
                    className="max-w-[85%] self-end rounded-lg bg-accent-soft px-3 py-2"
                    data-testid="forum-chat-outgoing"
                    data-state={m.sentId ? "sent" : m.state}
                  >
                    <p className="whitespace-pre-wrap break-words">{m.body}</p>
                    {m.sentId ? null : (
                      <p className="text-xs text-muted" role="status">
                        {m.state === "sending"
                          ? texts.sending
                          : m.state === "waiting"
                            ? texts.failed
                            : (m.reason ?? texts.refused)}{" "}
                        {m.state === "sending" ? null : (
                          <button
                            type="button"
                            className={quietButtonClass}
                            onClick={() => void deliver(m)}
                            data-testid="forum-chat-retry"
                          >
                            {texts.retry}
                          </button>
                        )}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
        {"stopped" in write ? (
          write.stopped
        ) : (
          <form
            method="post"
            action="/actions/forum-chat-send"
            onSubmit={onSubmit}
            className="space-y-3"
            data-testid="forum-chat-form"
          >
            <input type="hidden" name="csrf" value={csrf} />
            <input type="hidden" name="back" value={write.back} />
            <input type="hidden" name="forumId" value={forumId} />
            <input type="hidden" name="clientId" value={write.clientId} />
            {rules}
            <div className="flex gap-2">
              <textarea
                ref={field}
                name="body"
                required
                rows={1}
                maxLength={max}
                defaultValue={write.body}
                aria-label={texts.field}
                placeholder={texts.field}
                className="min-h-[2.5rem] flex-1 resize-y rounded-md border border-border px-3 py-2"
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }}
                data-testid="forum-chat-input"
              />
              <button type="submit" className={buttonClass} data-testid="forum-chat-send">
                {texts.send}
              </button>
            </div>
          </form>
        )}
      </div>
      {below}
    </>
  );
}
