// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The rows of a form that can be dragged to another place (P3.23 part B).
// A drop saves at once (ADR 0055): the form is posted with `dragged` and
// `dropped`, the places before and after. The rows' buttons do the same for
// the keyboard, for touch and without JavaScript.

import { Children, type ReactNode, useEffect, useRef } from "react";

export function DragRows({ children }: { children: ReactNode }) {
  const list = useRef<HTMLOListElement>(null);
  const empty = Children.count(children) === 0;
  useEffect(() => {
    let current = true;
    let stop: (() => void) | undefined;
    // Without it the rows are moved with their buttons.
    void import("./drag.ts").then(
      (m) => {
        if (current && list.current) stop = m.draggable(list.current);
      },
      () => undefined,
    );
    return () => {
      current = false;
      stop?.();
    };
  }, [empty]);
  if (empty) return null;
  return (
    <>
      <input type="hidden" name="dragged" />
      <input type="hidden" name="dropped" />
      <ol
        ref={list}
        className="divide-y divide-border overflow-hidden rounded-lg border border-border [&>li]:cursor-grab"
      >
        {children}
      </ol>
    </>
  );
}
