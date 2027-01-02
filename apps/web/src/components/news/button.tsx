// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The icon beside the bell (P3.49, ADR 0112): what is new in the product. On
// every page, and the pages' JavaScript is at its limit (docs/performance.md),
// so this is only the icon: the menu (menu.tsx) is fetched at the first press
// and gets the list, its texts and its dates from POST /news/menu. Without
// JavaScript, without popovers and for a press that opens a new tab, it is a
// link to /news. The first paint's style sheet is full too, so the look is
// classes that the sheet already has.

import { type MouseEvent, useRef, useState } from "react";

import type { NewsMenuPanel, Press } from "./menu.tsx";

export function NewsButton({
  count,
  labels,
  csrf,
  current,
}: {
  /** How many the reader has not seen. */
  count: number;
  /** What the icon is called: with nothing new, and with `count` new. */
  labels: readonly [string, string];
  csrf: string;
  /** The page is /news itself. */
  current: boolean;
}) {
  const [unseen, setUnseen] = useState(count);
  const [Panel, setPanel] = useState<typeof NewsMenuPanel | null>(null);
  /** Whether the menu is open, once there is one. */
  const [open, setOpen] = useState<boolean>();
  const link = useRef<HTMLAnchorElement>(null);
  /** What a press does once the menu is there. */
  const press = useRef<Press>(null);

  const click = (event: MouseEvent) => {
    if (
      current ||
      !("popover" in HTMLElement.prototype) ||
      event.button ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey
    )
      return;
    event.preventDefault();
    if (Panel) return press.current?.();
    void import("./menu.tsx").then(
      (menu) => setPanel(() => menu.NewsMenuPanel),
      // The page says why, or asks for a new login.
      () => location.assign("/news"),
    );
  };

  return (
    <>
      <a
        ref={link}
        href="/news"
        aria-label={labels[unseen ? 1 : 0]}
        aria-current={current ? "page" : undefined}
        aria-expanded={open}
        data-testid="news-button"
        className={`relative inline-flex min-h-11 min-w-11 items-center justify-center rounded-md hover:bg-accent-soft sm:min-h-9 sm:min-w-9${current ? " bg-accent-soft" : ""}`}
        onClick={click}
      >
        <svg
          aria-hidden="true"
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinejoin="round"
        >
          <path d="M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z" />
        </svg>
        {unseen ? (
          <span
            aria-hidden="true"
            data-testid="news-badge"
            className="absolute top-0 right-0 rounded-full bg-accent px-1 text-center text-xs text-accent-fg"
          >
            {unseen}
          </span>
        ) : null}
      </a>
      {Panel ? (
        <Panel csrf={csrf} link={link} press={press} onSeen={() => setUnseen(0)} onOpen={setOpen} />
      ) : null}
    </>
  );
}
