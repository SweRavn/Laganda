// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Whether the chosen place is free, below it in the form (P3.15 part C). The
// check itself is fetched when the page can be used, so that it is not part
// of what every such page loads first (docs/performance.md).
import { type ComponentType, useEffect, useState } from "react";

import type { PlaceCheckProps } from "./place-check-panel.tsx";

export function PlaceCheck(props: PlaceCheckProps) {
  const [Panel, setPanel] = useState<ComponentType<PlaceCheckProps> | null>(null);
  useEffect(() => {
    // Without it nothing is said: saving tells what became of the place.
    void import("./place-check-panel.tsx").then(
      (m) => setPanel(() => m.PlaceCheckPanel),
      () => undefined,
    );
  }, []);
  return Panel ? <Panel {...props} /> : null;
}
