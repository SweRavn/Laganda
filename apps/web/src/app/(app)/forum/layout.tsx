// SPDX-License-Identifier: AGPL-3.0-only
// The forum (P3.42 part B) is read by whoever is logged in and may read it,
// and never found by a search engine.
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function ForumLayout({ children }: { children: ReactNode }) {
  return children;
}
