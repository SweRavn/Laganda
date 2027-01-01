// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Follows work on the server itself (P3.26 parts E and E2): a new version, its
// services' updates, a restart. Unlike RefreshWhile it asks whether the server
// answers before it asks for the page, because the server is away for a while
// in the middle of this, the web too, and a page that cannot be fetched would
// be replaced by the browser's error. While nothing answers it says so, and
// goes on asking. Without JavaScript the page has a link that reads it again.
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const EVERY_MS = 3_000;
const PATIENCE_MS = 8_000;
/** The same question as the page asks, through the web's own door to the API. */
const STATE = "/api/v1/ops/server-maintenance";

export function FollowServer({ away }: { away: string }) {
  const router = useRouter();
  const [silent, setSilent] = useState(false);
  useEffect(() => {
    let over = false;
    let asking = false;
    const ask = async () => {
      if (asking || document.visibilityState !== "visible") return;
      asking = true;
      try {
        const answer = await fetch(STATE, {
          cache: "no-store",
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(PATIENCE_MS),
        });
        if (over) return;
        // A gateway in front answers 502 while the web or the API is away.
        const there = answer.status < 500;
        setSilent(!there);
        // Also when the login is gone: the page then asks for it.
        if (there) router.refresh();
      } catch {
        if (!over) setSilent(true);
      } finally {
        asking = false;
      }
    };
    const timer = setInterval(() => void ask(), EVERY_MS);
    return () => {
      over = true;
      clearInterval(timer);
    };
  }, [router]);
  return (
    <p aria-live="polite" className={silent ? "font-medium" : "sr-only"} data-testid="server-away">
      {silent ? away : ""}
    </p>
  );
}
