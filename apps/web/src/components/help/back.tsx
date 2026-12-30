// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Back from a solution to the page one came from (P3.45). Which page that was
// stays in this tab of the browser: it is in no address and is sent nowhere.
// Straight from there the browser goes back, so that what was typed in a form
// is still there. Without JavaScript the browser's own button does the same.
import { BackLink } from "@laganda/ui/links";
import { useEffect, useState } from "react";

const KEPT = "help.back";

/** The page before the help, without what an earlier error put in its address; null: none of ours. */
export function pageBefore(referrer: string, origin: string): string | null {
  if (!URL.canParse(referrer)) return null;
  const before = new URL(referrer);
  if (before.origin !== origin || /^\/help(\/|$)/.test(before.pathname)) return null;
  for (const name of ["error", "invalid", "fields"]) before.searchParams.delete(name);
  return `${before.pathname}${before.search}`;
}

export function BackToWhereOneWas({ text }: { text: string }) {
  const [back, setBack] = useState<{ href: string; direct: boolean } | null>(null);
  useEffect(() => {
    const before = pageBefore(document.referrer, location.origin);
    let kept: string | null = before;
    try {
      if (before) sessionStorage.setItem(KEPT, before);
      else kept = sessionStorage.getItem(KEPT);
    } catch {
      // Storage is turned off: only the page just before is known.
    }
    if (kept) setBack({ href: kept, direct: before !== null });
  }, []);
  if (!back) return null;
  return (
    <BackLink
      href={back.href}
      onClick={(event) => {
        // Not when opened in a new tab: there is nothing to go back to.
        if (!back.direct || history.length < 2 || event.metaKey || event.ctrlKey) return;
        event.preventDefault();
        history.back();
      }}
      data-testid="problems-back"
    >
      {text}
    </BackLink>
  );
}
