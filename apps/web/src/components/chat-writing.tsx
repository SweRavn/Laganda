// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// What a chat needs first when somebody writes, edits or reports: naming
// people with "@" (P3.44), with suggestions from the people the page already
// has, and what opens in a message. Loaded when the field to write in
// gets the focus or a button is pressed, so none of it is in the page's
// initial JavaScript (ADR 0027).
import type { ChatMessage } from "@laganda/shared";
import {
  type MentionLabel,
  mentionLabels,
  suggestNames,
  toDraft,
  toSend,
} from "@laganda/shared/mentions";
import { quietButtonClass } from "@laganda/ui/look";
import { type RefObject, useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { isNotInChat } from "./chat-outbox.ts";
import { EmojiPicker, type EmojiTexts } from "./emoji-picker.tsx";

export { toSend };

export interface WritingTexts {
  edit: string;
  save: string;
  cancel: string;
  someone: string;
  versions: string;
  /** The emoji panel (P2.7b). */
  emoji: EmojiTexts;
  /** The button that adds another reaction. */
  addReaction: string;
  reportTitle: string;
  reportReasons: Record<string, string>;
  reportSend: string;
  /** Naming people with "@" (P3.44): the suggestions, and one's own name. */
  names: { suggest: string; you: string };
}

/**
 * The suggestions for what stands after "@" in the field: arrow keys, Enter or
 * Tab, Escape; the focus stays in the field. The field is React's, so what it
 * is told here is only about the list.
 */
export function NameSuggestions({
  field,
  people,
  label,
  onText,
  inline = false,
}: {
  field: RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
  people: MentionLabel[];
  /** What the list is called for screen readers. */
  label: string;
  onText: (text: string) => void;
  /** Below the field, where a list over it would be cut off. */
  inline?: boolean;
}) {
  const listId = useId();
  const [found, setFound] = useState<ReturnType<typeof suggestNames>>(null);
  const [at, setAt] = useState(0);
  /** Where a name was chosen or the list closed: not suggested for again. */
  const [closed, setClosed] = useState<number | null>(null);
  const shown = found && found.from !== closed ? found : null;

  const look = () => {
    const el = field.current;
    if (!el || document.activeElement !== el) return;
    const next = suggestNames(el.value, el.selectionStart ?? 0, mentionLabels(people));
    if (next?.people.map((p) => p.id).join() !== found?.people.map((p) => p.id).join()) setAt(0);
    setFound(next);
    if (next?.from !== closed) setClosed(null);
  };
  const choose = (person: MentionLabel | undefined) => {
    const el = field.current;
    if (!el || !shown || !person) return;
    const cursor = shown.from + person.label.length + 1;
    onText(`${el.value.slice(0, shown.from)}${person.label} ${el.value.slice(shown.to)}`);
    setClosed(shown.from);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(cursor, cursor);
    });
  };
  const onEvent = useEffectEvent((event: Event) => {
    const key = event instanceof KeyboardEvent && event.type === "keydown" ? event.key : null;
    if (key === null) return look();
    if (!shown || (event as KeyboardEvent).isComposing) return;
    const count = shown.people.length;
    if (key === "ArrowDown") setAt((at + 1) % count);
    else if (key === "ArrowUp") setAt((at + count - 1) % count);
    else if (key === "Enter" || key === "Tab") choose(shown.people[at]);
    else if (key === "Escape") setClosed(shown.from);
    else return;
    // Enter chooses here; it does not send.
    event.preventDefault();
    event.stopPropagation();
  });
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const events = ["input", "click", "keyup", "keydown"];
    const listen = (event: Event) => onEvent(event);
    for (const e of events) el.addEventListener(e, listen);
    // What was written before this was loaded is suggested for too.
    const frame = requestAnimationFrame(() => onEvent(new Event("load")));
    return () => {
      cancelAnimationFrame(frame);
      for (const e of events) el.removeEventListener(e, listen);
    };
  }, [field]);
  const active = shown ? `${listId}-${at}` : null;
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.setAttribute("aria-autocomplete", "list");
    if (active) {
      document.getElementById(active)?.scrollIntoView({ block: "nearest" });
      el.setAttribute("aria-controls", listId);
      el.setAttribute("aria-activedescendant", active);
    }
    return () => {
      for (const name of ["aria-autocomplete", "aria-controls", "aria-activedescendant"]) {
        el.removeAttribute(name);
      }
    };
  }, [field, active, listId]);

  return (
    <>
      <span role="status" className="sr-only">
        {shown ? `${label}: ${shown.people.length}` : ""}
      </span>
      {shown ? (
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          className={`${inline ? "mt-1" : "absolute bottom-full left-0 z-10 mb-1 max-w-full"} max-h-72 overflow-y-auto rounded-md border border-border bg-bg py-1`}
          data-testid="name-suggestions"
        >
          {shown.people.map((p, i) => (
            <li
              key={p.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === at}
              className="cursor-pointer px-3 py-2 aria-selected:bg-accent-soft aria-selected:font-semibold"
              // The field keeps the focus.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(p)}
              data-testid="name-suggestion"
            >
              {p.label}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/** The text of one's own message, to change. */
export function EditMessage({
  message,
  people,
  texts,
  save,
  onClose,
}: {
  message: ChatMessage;
  people: MentionLabel[];
  texts: WritingTexts;
  save: (body: object) => Promise<void>;
  onClose: () => void;
}) {
  const input = useRef<HTMLInputElement | null>(null);
  const { body, mentions } = message;
  const [text, setText] = useState(() => toDraft(body, mentions ?? [], people, texts.someone).text);
  const submit = async () => {
    onClose();
    if (!text.trim()) return;
    const what = toSend(text, people, { body, mentions, someone: texts.someone });
    await save(what)
      .catch((error: unknown) => {
        if (isNotInChat(error)) return save({ body: what.body });
        throw error;
      })
      .catch(() => undefined);
  };
  return (
    <form
      className="mt-1 flex flex-wrap gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <input
        ref={input}
        aria-label={texts.edit}
        className="min-w-0 flex-1 rounded-md border border-border px-2 py-1"
        value={text}
        maxLength={4000}
        onChange={(e) => setText(e.target.value)}
        data-testid="chat-edit-input"
      />
      <button type="submit" className={quietButtonClass}>
        {texts.save}
      </button>
      <button type="button" className={quietButtonClass} onClick={onClose}>
        {texts.cancel}
      </button>
      <NameSuggestions
        inline
        field={input}
        people={people}
        label={texts.names.suggest}
        onText={setText}
      />
    </form>
  );
}

/** Why somebody's message is reported (P2.1 part B). */
export function ReportMessage({
  texts,
  onSend,
}: {
  texts: WritingTexts;
  onSend: (reason: string) => void;
}) {
  const [reason, setReason] = useState("bullying");
  return (
    <span className="flex w-full flex-wrap items-center gap-2 text-sm">
      <label className="flex items-center gap-1">
        <span className="sr-only">{texts.reportTitle}</span>
        <select
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="rounded border border-border bg-bg px-1 py-0.5"
          data-testid="chat-report-reason"
        >
          {Object.entries(texts.reportReasons).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className={quietButtonClass}
        onClick={() => onSend(reason)}
        data-testid="chat-report-send"
      >
        {texts.reportSend}
      </button>
    </span>
  );
}

/** The texts a message had before it was edited, oldest first. */
export function EarlierTexts({
  texts,
  items,
  time,
}: {
  texts: WritingTexts;
  items: { body: string; writtenAt: string }[];
  time: (iso: string) => string;
}) {
  return (
    <details open className="mt-1 text-xs text-muted">
      <summary>{texts.versions}</summary>
      <ul>
        {items.map((v) => (
          <li key={v.writtenAt}>
            <time dateTime={v.writtenAt}>{time(v.writtenAt)}</time>: {v.body}
          </li>
        ))}
      </ul>
    </details>
  );
}

const REACTIONS = ["👍", "❤️", "😂", "🎉", "😮"];

export function Reactions({
  texts,
  locale,
  onPick,
}: {
  texts: WritingTexts;
  locale: string;
  onPick: (emoji: string) => void;
}) {
  return (
    <div className="absolute z-10 flex items-center gap-1 rounded-md border border-border bg-bg p-1">
      {REACTIONS.map((emoji) => (
        <button key={emoji} type="button" onClick={() => onPick(emoji)}>
          {emoji}
        </button>
      ))}
      {/* Any other emoji: the same panel as the message field (P2.7b). */}
      <EmojiPicker
        texts={{ ...texts.emoji, open: texts.addReaction }}
        locale={locale}
        align="start"
        trigger="…"
        testId="reaction-more"
        onPick={onPick}
      />
    </div>
  );
}
