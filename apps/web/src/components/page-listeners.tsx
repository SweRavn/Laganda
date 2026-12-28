// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The page's two listeners, so that what they serve needs no client component
// of its own on every page that has it (docs/performance.md).
// Escape closes the tooltip that is shown (WCAG 1.4.13), until the pointer or
// the focus has left it (.tooltip in links.css). A button with `data-map`
// opens a map (place-map.tsx), whose code is fetched then.
// They stay as long as the document: the root layout never goes away.

import { useEffect } from "react";

let listening = false;

export function PageListeners() {
  useEffect(() => {
    if (listening) return;
    listening = true;
    addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      for (const tooltip of document.querySelectorAll<HTMLElement>(
        ".tooltip:is(:hover, :focus-within)",
      )) {
        tooltip.dataset.dismissed = "";
        for (const left of ["pointerleave", "focusout"])
          tooltip.addEventListener(left, () => delete tooltip.dataset.dismissed, { once: true });
      }
    });
    addEventListener("click", ({ target }) => {
      const button = (target as Element).closest?.<HTMLButtonElement>("[data-map]");
      if (button)
        import("./map/open-map.ts").then(
          (m) => m.toggleMap(button),
          () => (button.textContent = button.dataset.failed!),
        );
    });
  }, []);
  return null;
}
