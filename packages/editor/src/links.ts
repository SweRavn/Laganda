// SPDX-License-Identifier: AGPL-3.0-only
// What somebody types as the address of a link, in the web's dialog and in
// the app's panel (P3.28, ADR 0088).
import { safeHref } from "@laganda/shared/markdown";

/** What was typed as an address a text can have: "example.org" and "a@example.org" too. */
export function linkAddress(typed: string): string | null {
  const text = typed.trim();
  if (/^[^\s@:/]+@[^\s@:/]+\.[^\s@:/]+$/.test(text)) return safeHref(`mailto:${text}`);
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^:/]+\.[^:/]+:\d+(\/|$)/.test(text))
    return safeHref(text.replace(/^http:\/\//i, "https://"));
  return /^[^\s/]+\.[^\s/]+/.test(text) ? safeHref(`https://${text}`) : null;
}
