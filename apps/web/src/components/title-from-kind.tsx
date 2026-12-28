// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The title follows the kind (P2.7e): "Match", "Träning", or what "Other"
// is called, until the person writes a title of their own. Without
// JavaScript the form starts with the default kind's name and the action
// uses the kind's name when the title is left empty.
import { useEffect, useRef } from "react";

export function TitleFromKind({ titles }: { titles: Record<string, string> }) {
  const marker = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    const form = marker.current?.closest("form");
    if (!form) return;
    let current = true;
    let stop: (() => void) | undefined;
    void import("./title-follows.ts").then(
      (m) => {
        if (current) stop = m.titleFollows(form, titles);
      },
      // The action uses the kind's name when the title is left empty.
      () => undefined,
    );
    return () => {
      current = false;
      stop?.();
    };
  }, [titles]);
  return <span ref={marker} hidden />;
}
