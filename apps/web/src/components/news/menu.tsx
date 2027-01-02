// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The menu under the icon beside the bell (P3.49, ADR 0112): fetched at the
// first press (button.tsx). It asks POST /news/menu for the news, ready to
// show, which also marks them as seen, and opens below the icon. Where that
// is, is worked out here: the style sheet has no room for it.

import { TextLink } from "@laganda/ui/links";
import { type CSSProperties, type RefObject, useEffect, useRef, useState } from "react";

import type { NewsMenu } from "./texts.ts";

/** What a press on the icon does. */
export type Press = (() => void) | null;

export function NewsMenuPanel({
  csrf,
  link,
  press,
  onSeen,
  onOpen,
}: {
  csrf: string;
  link: RefObject<HTMLAnchorElement | null>;
  press: RefObject<Press>;
  onSeen: () => void;
  onOpen: (open: boolean) => void;
}) {
  const [news, setNews] = useState<NewsMenu | null>(null);
  const [place, setPlace] = useState<CSSProperties>();
  const menu = useRef<HTMLDivElement>(null);
  /** The press began with the menu open: the browser closes it, and the press must not open it again. */
  const closing = useRef(false);

  /** Below the icon, its right edge at the icon's; on a phone as wide as the screen allows, and inside it. */
  const show = () => {
    const at = link.current?.getBoundingClientRect();
    if (!at) return;
    const width = Math.min(384, innerWidth - 16);
    setPlace({
      inset: `${at.bottom + 4}px ${Math.max(8, Math.min(innerWidth - at.right, innerWidth - width - 8))}px auto auto`,
      width,
      maxHeight: `calc(100dvh - ${at.bottom + 12}px)`,
      margin: 0,
    });
  };

  useEffect(() => {
    const icon = link.current;
    const began = () => {
      closing.current = menu.current?.matches(":popover-open") ?? false;
    };
    icon?.addEventListener("pointerdown", began);
    press.current = () => {
      const closes = closing.current;
      closing.current = false;
      if (!closes) show();
    };
    const stop = new AbortController();
    fetch("/news/menu", {
      method: "POST",
      headers: { "x-csrf-token": csrf },
      credentials: "same-origin",
      signal: stop.signal,
    })
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        return res.json() as Promise<NewsMenu>;
      })
      .then(
        (got) => {
          setNews(got);
          onSeen();
          show();
        },
        // The page says why, or asks for a new login.
        () => stop.signal.aborted || location.assign("/news"),
      );
    return () => {
      stop.abort();
      icon?.removeEventListener("pointerdown", began);
      press.current = null;
    };
    // Once: the icon and what it was given do not change while the page is there.
  }, []);

  // Once the answer is there, and at every press after that.
  useEffect(() => {
    if (news && place) menu.current?.showPopover();
  }, [news, place]);

  if (!news) return null;
  return (
    <div
      ref={menu}
      popover="auto"
      role="dialog"
      aria-label={news.title}
      data-testid="news-menu"
      style={place}
      className="fixed overflow-y-auto overscroll-contain rounded-lg border border-border bg-raised px-4 py-3 text-sm text-fg shadow-lg"
      onToggle={(event) => onOpen(event.newState === "open")}
    >
      <h2 className="pb-2 text-base font-bold">{news.title}</h2>
      {news.items.length ? (
        <ul className="divide-y divide-border">
          {news.items.map((item) => (
            <li key={item.number} className="space-y-1 py-2">
              <h3 className="font-semibold">
                {item.new ? (
                  <span className="mr-2 rounded-full bg-accent px-2 text-xs text-accent-fg">
                    {news.newMark}
                  </span>
                ) : null}
                {item.title}
              </h3>
              <p>{item.text}</p>
              <p className="flex flex-wrap justify-between gap-x-4 text-muted">
                <time dateTime={item.date}>{item.day}</time>
                {item.href ? (
                  <TextLink href={item.href} aria-label={item.more}>
                    {news.readMore}
                  </TextLink>
                ) : null}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p>{news.empty}</p>
      )}
    </div>
  );
}
