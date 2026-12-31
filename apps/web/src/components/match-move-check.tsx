// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// What the own team has at a time that is suggested for a match (P3.42 part
// D), below the time as it is written. Fetched when the page can be used, as
// place-check.tsx; until then, and without JavaScript, what the server says.
import { type ComponentType, type ReactNode, useEffect, useState } from "react";

import type { MatchMoveCheckProps } from "./match-move-check-panel.tsx";

export function MatchMoveCheck(props: MatchMoveCheckProps & { children: ReactNode }) {
  const [Panel, setPanel] = useState<ComponentType<MatchMoveCheckProps> | null>(null);
  useEffect(() => {
    // Without it nothing is said here: the request shows it when it is made.
    void import("./match-move-check-panel.tsx").then(
      (m) => setPanel(() => m.MatchMoveCheckPanel),
      () => undefined,
    );
  }, []);
  return Panel ? <Panel {...props} /> : props.children;
}
