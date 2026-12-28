// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The search in the top bar: a field on every page, so this file stays
// small. What answers (panel.tsx, with the matching and the lists) is
// fetched when the field is first used, and its keys (keys.ts) after the page.
// Without JavaScript the form leads to /search. On a phone the field is a
// button in the top bar until it has the focus (frame.css, .findbox).

import { type ComponentType, useEffect, useRef, useState } from "react";

import type { PanelHandle, PanelProps } from "./panel.tsx";
import { LIST_ID, type SearchTexts } from "./texts.ts";

export function FunctionSearch({
  clubId,
  locale,
  texts,
}: {
  clubId: string | null;
  locale: string;
  texts: SearchTexts;
}) {
  const input = useRef<HTMLInputElement>(null);
  const handle = useRef<PanelHandle | null>(null);
  const [Panel, setPanel] = useState<ComponentType<PanelProps> | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<string | null>(null);

  const load = () => {
    if (!Panel)
      void import("./panel.tsx").then(
        (m) => setPanel(() => m.SearchPanel),
        // The form still leads to the results' own page.
        () => undefined,
      );
  };
  const show = () => {
    load();
    setQuery(input.current?.value ?? "");
    setOpen(true);
  };

  // What the keys need to know when one is pressed.
  const now = useRef({ open, query, show });
  useEffect(() => {
    now.current = { open, query, show };
  });
  useEffect(() => {
    const field = input.current!;
    // Written before this code had started.
    if (document.activeElement === field) show();
    const stop = new AbortController();
    void import("./keys.ts").then(
      (m) => {
        if (stop.signal.aborted) return;
        m.searchKeys(field, stop.signal, () => ({
          ...now.current,
          handle: handle.current,
          close: () => setOpen(false),
        }));
      },
      () => undefined,
    );
    return () => stop.abort();
    // Once, on hydration.
  }, []);

  const expanded = open && query.trim() !== "";
  return (
    <form
      action="/search"
      role="search"
      aria-label={texts.label}
      className="findbox relative min-w-40 flex-1"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          setOpen(false);
      }}
    >
      {clubId ? <input type="hidden" name="club" value={clubId} /> : null}
      <input
        ref={input}
        type="search"
        name="q"
        maxLength={100}
        autoComplete="off"
        enterKeyHint="go"
        role="combobox"
        aria-label={texts.label}
        aria-autocomplete="list"
        aria-expanded={expanded && Panel !== null}
        aria-controls={LIST_ID}
        aria-activedescendant={(expanded && active) || undefined}
        aria-keyshortcuts="/ Control+K Meta+K"
        placeholder={texts.placeholder}
        data-testid="function-search"
        className="block w-full rounded-md border border-border bg-bg px-3 py-1.5 text-base sm:text-sm"
        onFocus={show}
        onInput={show}
      />
      {Panel && expanded ? (
        <Panel
          query={query}
          clubId={clubId}
          locale={locale}
          texts={texts}
          handle={handle}
          onActive={setActive}
        />
      ) : null}
    </form>
  );
}
