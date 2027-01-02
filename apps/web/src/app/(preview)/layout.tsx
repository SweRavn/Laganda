// SPDX-License-Identifier: AGPL-3.0-only
// The club's public page as it will be, alone in a frame inside its settings
// (ADR 0077): no menu and no footer around it (the root layout knows the
// address), and the member pages' style sheet, as before it had a page of its own.
import "../globals.css";

import type { ReactNode } from "react";

export default function PreviewLayout({ children }: { children: ReactNode }) {
  return children;
}
