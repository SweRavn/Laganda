// SPDX-License-Identifier: AGPL-3.0-only
// The rows of a form that are added, moved and taken away in the browser
// (P3.38): sessions, exercises, sets, pictures. The fields keep what is typed
// in them, so a row is only its place and what it began with.
import { useCallback, useEffect, useRef, useState } from "react";

import { announce } from "./announce.ts";

export interface Row<T> {
  /** The same as long as the row is there: its number in the fields' names. */
  key: number;
  value: T;
}
export const rowsOf = <T>(values: readonly T[]): Row<T>[] =>
  values.map((value, key) => ({ key, value }));

/** The rows with one a step up (-1) or down (1); the same rows when there is no such step. */
export function moved<T>(rows: readonly Row<T>[], key: number, by: -1 | 1): readonly Row<T>[] {
  const from = rows.findIndex((r) => r.key === key);
  const to = from + by;
  if (from < 0 || to < 0 || to >= rows.length) return rows;
  const next = [...rows];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** Tells the form that something in it was changed, as typing does. */
export const tellForm = (element: Element | null | undefined) =>
  element?.dispatchEvent(new Event("input", { bubbles: true }));

/**
 * `list` goes on the element whose children are the rows. After each change
 * the form is told, and the focus goes to `then`, found in that element.
 */
export function useRows<T, E extends HTMLElement = HTMLElement>(initial: readonly T[]) {
  const [rows, setRows] = useState<readonly Row<T>[]>(() => rowsOf(initial));
  const next = useRef(initial.length);
  const list = useRef<E>(null);
  const after = useRef<(() => void) | null>(null);
  useEffect(() => {
    after.current?.();
    after.current = null;
  }, [rows]);
  const change = (to: (rows: readonly Row<T>[]) => readonly Row<T>[], then?: () => void) => {
    after.current = () => {
      tellForm(list.current);
      then?.();
    };
    setRows(to);
  };
  const rowAt = (place: number) => list.current?.children[place];
  const focusIn = (row: Element | null | undefined, selector: string) =>
    row?.querySelector<HTMLElement>(selector)?.focus();

  return {
    rows,
    list,
    /** Adds a row last and puts the focus in it. */
    add: (value: T, selector?: string): number => {
      const key = next.current++;
      change(
        (now) => [...now, { key, value }],
        () => selector && focusIn(list.current?.lastElementChild, selector),
      );
      return key;
    },
    /** Takes a row away; the focus goes to the next one, or to `otherwise`. */
    remove: (key: number, selector?: string, otherwise?: () => HTMLElement | null | undefined) => {
      const place = rows.findIndex((r) => r.key === key);
      change(
        (now) => now.filter((r) => r.key !== key),
        () => {
          if (!selector) return;
          const row = rowAt(Math.min(place, rows.length - 2));
          if (row) focusIn(row, selector);
          else otherwise?.()?.focus();
        },
      );
    },
    /** Moves a row; its button keeps the focus, or the other one where it cannot go on. */
    move: (key: number, by: -1 | 1, said: (place: number) => string) => {
      const to = rows.findIndex((r) => r.key === key) + by;
      change(
        (now) => moved(now, key, by),
        () => {
          const buttons = [-by, by].map((step) =>
            rowAt(to)?.querySelector<HTMLButtonElement>(`[data-move="${key}.${step}"]`),
          );
          (buttons[1]?.disabled ? buttons[0] : buttons[1])?.focus();
          announce(said(to + 1));
        },
      );
    },
  };
}

/** Which of these rows has a field that was refused (`names` as the form has them). */
export const useWrongRows = (
  names: readonly string[],
  prefix: string,
  open: (key: number) => void,
) => {
  const said = names.join(" ");
  const then = useCallback(open, []);
  useEffect(() => {
    for (const name of said ? said.split(" ") : [])
      if (name.startsWith(prefix)) then(Number(name.slice(prefix.length).split(".")[0]));
  }, [said, prefix, then]);
};
