// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The splits and intervals of a workout (P3.38 part D): a row for each, with how
// far, how long or both. Without JavaScript there are empty rows to fill in
// after every save, and what is emptied is gone.

import { quietButtonClass, secondaryButtonClass } from "@laganda/ui/look";
import { useEffect, useRef, useState } from "react";

// As inputClass in action-form.tsx (a server module, not importable here).
const inputClass = "w-full rounded-md border border-border bg-bg px-3 py-2";

const FIELDS = ["distanceM", "minutes", "seconds"] as const;
export type SplitValues = Record<(typeof FIELDS)[number], string> & { rest: boolean };

export interface SplitTexts {
  /** With `{row}`, as `remove`. */
  row: string;
  remove: string;
  fields: Record<(typeof FIELDS)[number], string>;
  rest: string;
  add: string;
}

export function SplitFields({
  initial,
  max,
  texts,
}: {
  initial: readonly SplitValues[];
  max: number;
  texts: SplitTexts;
}) {
  const [scripted, setScripted] = useState(false);
  const [rows, setRows] = useState(() => initial.map((value, key) => ({ key, value })));
  const list = useRef<HTMLOListElement>(null);
  const added = useRef<number | null>(null);
  useEffect(() => setScripted(true), []);
  useEffect(() => {
    if (added.current === null) return;
    list.current
      ?.querySelector<HTMLInputElement>(`[name="split.${added.current}.minutes"]`)
      ?.focus();
    added.current = null;
  }, [rows]);
  /** One more, as far as the last one that was not a rest: intervals are alike. */
  const add = () => {
    const input = (key: number, field: string) =>
      list.current?.querySelector<HTMLInputElement>(`[name="split.${key}.${field}"]`);
    const before = rows.findLast(
      ({ key }) => !input(key, "rest")?.checked && input(key, "distanceM")?.value,
    );
    const key = Math.max(-1, ...rows.map((r) => r.key)) + 1;
    added.current = key;
    setRows([
      ...rows,
      {
        key,
        value: {
          distanceM: before ? (input(before.key, "distanceM")?.value ?? "") : "",
          minutes: "",
          seconds: "",
          rest: false,
        },
      },
    ]);
  };
  return (
    <div className="space-y-3">
      <ol ref={list} className="space-y-3">
        {rows.map(({ key, value }, i) => (
          <li key={key} data-testid="split">
            <fieldset className="min-w-0">
              <legend className="text-sm font-medium">
                {texts.row.replace("{row}", String(i + 1))}
              </legend>
              <div className="grid grid-cols-3 gap-2">
                {FIELDS.map((field) => (
                  <label key={field} className="min-w-0 space-y-1">
                    <input
                      name={`split.${key}.${field}`}
                      inputMode="numeric"
                      maxLength={7}
                      defaultValue={value[field]}
                      className={inputClass}
                      data-testid={`split-${field}`}
                    />
                    <span className="block text-sm text-muted">{texts.fields[field]}</span>
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    name={`split.${key}.rest`}
                    defaultChecked={value.rest}
                    data-testid="split-rest"
                  />
                  {texts.rest}
                </label>
                {scripted ? (
                  <button
                    type="button"
                    className={quietButtonClass}
                    onClick={() => setRows(rows.filter((r) => r.key !== key))}
                    data-testid="split-remove"
                  >
                    {texts.remove.replace("{row}", String(i + 1))}
                  </button>
                ) : null}
              </div>
            </fieldset>
          </li>
        ))}
      </ol>
      {scripted && rows.length < max ? (
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={add}
          data-testid="split-add"
        >
          {texts.add}
        </button>
      ) : null}
    </div>
  );
}
