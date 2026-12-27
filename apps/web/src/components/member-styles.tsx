// SPDX-License-Identifier: AGPL-3.0-only
// The style sheet of every page but the clubs' public ones, which have a
// smaller one (app/c/public.css). A layout for the pages that have no frame of
// their own; the others import the sheet themselves.
import "../app/globals.css";

import type { ReactNode } from "react";

export function MemberStyles({ children }: { children: ReactNode }) {
  return children;
}
