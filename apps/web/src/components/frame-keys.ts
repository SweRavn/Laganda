// SPDX-License-Identifier: AGPL-3.0-only
// Fetched after the page (frame-later.tsx).

const COOKIE = "ca-tz";

/**
 * The browser's time zone in a cookie, so the server can render times without
 * a flash until the person has chosen a zone.
 */
function rememberTimeZone(): void {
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
function dismissTooltips(): void {
  document.addEventListener("keydown", onKey);
}

/**
 * The statistics of use (ADR 0109): only on a page that says so (app-frame.tsx),
 * never for somebody whose browser asks not to be followed, and when the page
 * has nothing else to do.
 */
function countUseLater(): void {
  const asksNot = (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
  if (asksNot || !document.querySelector("#main[data-use]")) return;
  const load = () =>
    void import("./use-statistics.ts").then(
      (m) => m.countUse(),
      () => undefined,
    );
  // Safari has no idle callback.
  if ("requestIdleCallback" in window) requestIdleCallback(load, { timeout: 5000 });
  else setTimeout(load, 1000);
}

export function start(timeZone: boolean): void {
  dismissTooltips();
  if (timeZone) rememberTimeZone();
  countUseLater();
}
