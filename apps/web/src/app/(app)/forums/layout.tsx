// SPDX-License-Identifier: AGPL-3.0-only
// The forums (P3.42 part C1) are read by whoever is logged in and may read
// them, and never found by a search engine.
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function ForumsLayout({ children }: { children: ReactNode }) {
  return children;
}
