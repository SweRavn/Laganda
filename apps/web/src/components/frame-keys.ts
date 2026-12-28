// SPDX-License-Identifier: AGPL-3.0-only
// Fetched after the page (frame-later.tsx).

const COOKIE = "ca-tz";

/**
 * The browser's time zone in a cookie, so the server can render times without
 * a flash until the person has chosen a zone.
 */
export function rememberTimeZone(): void {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const current = document.cookie
    .split("; ")
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  if (zone && decodeURIComponent(current ?? "") !== zone) {
    document.cookie = `${COOKIE}=${encodeURIComponent(zone)}; path=/; max-age=31536000; samesite=lax; secure`;
  }
}

const onKey = (event: KeyboardEvent) => {
  if (event.key !== "Escape") return;
  for (const tooltip of document.querySelectorAll<HTMLElement>(
    ".tooltip:is(:hover, :focus-within)",
  )) {
    tooltip.dataset.dismissed = "";
    const back = () => delete tooltip.dataset.dismissed;
    tooltip.addEventListener("pointerleave", back, { once: true });
    tooltip.addEventListener("focusout", back, { once: true });
  }
};

/**
 * Escape closes the tooltip that is shown (WCAG 1.4.13), until the pointer or
 * the focus has left it. One listener for the document, added once, so that a
 * tooltip on every row of a list needs no code of its own (.tooltip in links.css).
 */
export function dismissTooltips(): void {
  document.addEventListener("keydown", onKey);
}

/**
 * A button with `data-map` opens a map (place-map.tsx), whose code is fetched
 * then. One listener for the document, so that the button needs no client
 * component on the pages that have it.
 */
export function openMaps(): void {
  document.addEventListener("click", onMapButton);
}

const onMapButton = ({ target }: MouseEvent) => {
  const button = (target as Element).closest?.<HTMLButtonElement>("[data-map]");
  if (button)
    import("./map/open-map.ts").then(
      (m) => m.toggleMap(button),
      () => (button.textContent = button.dataset.failed!),
    );
};
