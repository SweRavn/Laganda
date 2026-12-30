// SPDX-License-Identifier: AGPL-3.0-only
// What search engines read about a help page (P3.14): its address and the
// same page in the other languages.
import { helpAddress, helpHome } from "@laganda/help";
import { type Locale, SUPPORTED_LOCALES } from "@laganda/i18n";
import type { Metadata } from "next";

import { webConfig } from "../../server/config.ts";

export function helpMetadata(
  locale: Locale,
  page: string | null,
  title: string,
  description: string,
  /** Not for search engines. */
  unlisted = false,
): Metadata {
  const address = (l: Locale) =>
    new URL(page ? helpAddress(l, page) : helpHome(l), webConfig().PUBLIC_WEB_URL).toString();
  return {
    title,
    description,
    ...(unlisted ? { robots: { index: false } } : {}),
    alternates: {
      canonical: address(locale),
      languages: Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l, address(l)])),
    },
  };
}
