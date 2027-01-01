// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// What the frame does on every page and nobody waits for (frame-keys.ts),
// fetched once the page can be used: Escape closes a tooltip, and the browser's
// time zone goes into a cookie, which the help does without (P3.14). Where the
// installation counts use (P3.48), what does so is fetched from there.
//
// A button with `data-map` opens a map (place-map.tsx), whose code is fetched
// then. One listener for the document, so that the button needs no client
// component on the pages that have it.
import { useEffect } from "react";

const toggleMap = (target: Element | null) => {
  const button = target?.closest<HTMLButtonElement>("[data-map]");
  if (button)
    void import("./map/open-map.ts").then(
      (m) => m.toggleMap(button),
      () => (button.textContent = button.dataset.failed!),
    );
};
const onClick = (event: MouseEvent) => toggleMap(event.target as Element);
// Once for each document: React runs effects twice in development, and a
// second look would close the map that the first one opened.
let looked = false;

export function FrameLater({ timeZone }: { timeZone: boolean }) {
  useEffect(() => {
    document.addEventListener("click", onClick);
    // Pressed before the page could listen: it has the focus, without a mark for the keyboard.
    const pressed = document.activeElement;
    if (!looked && pressed?.matches("[data-map]:not(:focus-visible, [aria-expanded=true])"))
      toggleMap(pressed);
    looked = true;
    return () => document.removeEventListener("click", onClick);
  }, []);
  useEffect(() => {
    void import("./frame-keys.ts").then(
      (m) => m.start(timeZone),
      () => undefined,
    );
  }, [timeZone]);
  return null;
}
