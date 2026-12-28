// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// What the frame does on every page and nobody waits for (frame-keys.ts),
// fetched once the page can be used: Escape closes a tooltip, a button opens a
// map (P3.30), and the browser's time zone goes into a cookie, which the help does without (P3.14).
import { useEffect } from "react";

export function FrameLater({ timeZone }: { timeZone: boolean }) {
  useEffect(() => {
    void import("./frame-keys.ts").then(
      (m) => {
        m.dismissTooltips();
        m.openMaps();
        if (timeZone) m.rememberTimeZone();
      },
      () => undefined,
    );
  }, [timeZone]);
  return null;
}
