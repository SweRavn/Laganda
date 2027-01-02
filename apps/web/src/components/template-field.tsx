// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The template editor of automations (P3.18): one text per language, the
// trigger's variables inserted from a menu at the cursor, and the text as
// it would read beside it, with example values filled in. A letter's text has
// the text editor (P3.28 part C, ADR 0088), where a variable is one unit and
// there are no pictures. Without JavaScript it is a plain text field per
// language (the variables written by hand). The server translates every label
// (docs/performance.md).
import { openerClass, secondaryButtonClass } from "@laganda/ui/look";
import { useRef, useState } from "react";

import { TextEditor } from "./editor/text-editor.tsx";

export interface TemplateFieldTexts {
  insert: string;
  preview: string;
  languages: Record<string, string>;
  variables: { name: string; label: string; example: string }[];
}

const field = "w-full rounded-md border border-border bg-bg px-3 py-2";

/** Within an `EditorTexts` when it is `multiline` and `formatted`. */
export function TemplateField({
  name,
  values,
  multiline,
  formatted = multiline,
  maxLength,
  texts,
  testId,
  load = "focus",
}: {
  /** Fields are `${name}.sv`, `${name}.en`, `${name}.nb`. */
  name: string;
  values: Record<string, string>;
  multiline: boolean;
  /** Markdown, in the editor; else several lines of plain text. */
  formatted?: boolean;
  maxLength: number;
  texts: TemplateFieldTexts;
  testId?: string;
  load?: "page" | "focus";
}) {
  const locales = Object.keys(texts.languages);
  const [current, setCurrent] = useState<Record<string, string>>(values);
  const [focused, setFocused] = useState(locales[0] ?? "sv");
  /** What writes at the cursor of each language's field. */
  const writers = useRef<Record<string, (text: string) => void>>({});
  const labels = Object.fromEntries(texts.variables.map((v) => [v.name, v.label]));

  const fill = (text: string) =>
    texts.variables.reduce((out, v) => out.replaceAll(`{${v.name}}`, v.example), text);
  const fieldTestId = (l: string) => (testId ? { testId: `${testId}-${l}` } : {});

  return (
    <div className="space-y-2" data-testid={testId}>
      {texts.variables.length > 0 ? (
        <details className="text-sm">
          <summary className={openerClass}>{texts.insert}</summary>
          <ul className="mt-1 flex flex-wrap gap-2">
            {texts.variables.map((v) => (
              <li key={v.name}>
                <button
                  type="button"
                  className={secondaryButtonClass}
                  onClick={() => writers.current[focused]?.(`{${v.name}}`)}
                  data-testid={`insert-${v.name}`}
                >
                  {v.label}
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2">
        <div className="min-w-0 space-y-2">
          {locales.map((l) => (
            <div
              key={l}
              onFocus={() => setFocused(l)}
              // Typed in the editor or in the field: both are heard here.
              onInput={(event) => {
                const { name: changed, value } = event.target as HTMLInputElement;
                if (changed === `${name}.${l}`) setCurrent((c) => ({ ...c, [l]: value }));
              }}
            >
              {formatted ? (
                <TextEditor
                  name={`${name}.${l}`}
                  label={texts.languages[l] ?? l}
                  rows={5}
                  maxLength={maxLength}
                  defaultValue={values[l] ?? ""}
                  variables={labels}
                  typeAt={(type) => {
                    writers.current[l] = type;
                  }}
                  lang={l}
                  load={load}
                  {...fieldTestId(l)}
                  className={field}
                />
              ) : (
                <label className="block space-y-1">
                  <span className="block text-xs text-muted">{texts.languages[l]}</span>
                  <input
                    name={`${name}.${l}`}
                    defaultValue={values[l] ?? ""}
                    maxLength={maxLength}
                    lang={l}
                    className={field}
                    data-testid={testId ? `${testId}-${l}` : undefined}
                    ref={(element) => {
                      writers.current[l] = (text) => {
                        if (!element) return;
                        element.focus();
                        const { selectionStart: from, selectionEnd: to, value } = element;
                        element.setRangeText(text, from ?? value.length, to ?? value.length, "end");
                        element.dispatchEvent(new Event("input", { bubbles: true }));
                      };
                    }}
                  />
                </label>
              )}
            </div>
          ))}
        </div>
        <div
          className="min-w-0 space-y-2 rounded-md bg-surface p-3 text-sm break-words"
          aria-live="polite"
        >
          <p className="text-xs font-medium text-muted">{texts.preview}</p>
          {locales
            .filter((l) => (current[l] ?? "").trim() !== "")
            .map((l) => (
              <div key={l} lang={l}>
                <p className="text-xs text-muted">{texts.languages[l]}</p>
                <p
                  className="whitespace-pre-wrap"
                  data-testid={testId ? `${testId}-preview-${l}` : undefined}
                >
                  {fill(current[l] ?? "")}
                </p>
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
