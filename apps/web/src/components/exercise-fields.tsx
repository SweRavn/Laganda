// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The exercises of a workout at the gym (P3.25 part C): the name, written or
// chosen from one's own and the club's training library, what one did last
// time under it, and the sets. Without JavaScript there is an empty exercise
// with empty sets to fill in after every save, and what is emptied is gone.

import { EXERCISE_NAME_MAX, exerciseNameKey } from "@laganda/shared/training-forms";
import { quietButtonClass, secondaryButtonClass } from "@laganda/ui/look";
import { useEffect, useRef, useState } from "react";

// As inputClass in action-form.tsx (a server module, not importable here).
const inputClass = "w-full rounded-md border border-border bg-bg px-3 py-2";

const SET_FIELDS = ["reps", "weight", "seconds"] as const;
type SetValues = Record<(typeof SET_FIELDS)[number], string>;
const NOTHING: SetValues = { reps: "", weight: "", seconds: "" };

export interface ExerciseValues {
  name: string;
  sets: SetValues[];
  /** What the training programme says, in words (P3.38). */
  planned?: string;
}
/** What one may choose: `last` in words, `library` as `<club>:<item>`. */
export interface ExerciseChoice {
  name: string;
  last?: string;
  library?: string;
}

interface Row<T> {
  key: number;
  value: T;
}
const rowsOf = <T,>(values: readonly T[]): Row<T>[] => values.map((value, key) => ({ key, value }));
const nextKey = (rows: readonly Row<unknown>[]) => Math.max(-1, ...rows.map((r) => r.key)) + 1;

export interface ExerciseTexts {
  name: string;
  /** With `{set}`. */
  set: string;
  fields: SetValues;
  add: string;
  addSet: string;
  remove: string;
  removeSet: string;
}

export function ExerciseFields({
  initial,
  choices,
  max,
  maxSets,
  texts,
}: {
  initial: readonly ExerciseValues[];
  choices: readonly ExerciseChoice[];
  max: number;
  maxSets: number;
  texts: ExerciseTexts;
}) {
  const [scripted, setScripted] = useState(false);
  const [rows, setRows] = useState(() => rowsOf(initial));
  const list = useRef<HTMLDivElement>(null);
  const added = useRef<number | null>(null);
  useEffect(() => setScripted(true), []);
  useEffect(() => {
    if (added.current === null) return;
    list.current?.querySelector<HTMLInputElement>(`[name="ex.${added.current}.name"]`)?.focus();
    added.current = null;
  }, [rows]);
  return (
    <div ref={list} className="space-y-4">
      <datalist id="exercise-names">
        {choices.map((c) => (
          <option key={exerciseNameKey(c.name)} value={c.name} />
        ))}
      </datalist>
      {rows.map(({ key, value }) => (
        <Exercise
          key={key}
          prefix={`ex.${key}`}
          value={value}
          {...{ choices, maxSets, texts, scripted }}
          onRemove={() => setRows(rows.filter((r) => r.key !== key))}
        />
      ))}
      {scripted && rows.length < max ? (
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={() => {
            const key = nextKey(rows);
            added.current = key;
            setRows([...rows, { key, value: { name: "", sets: [NOTHING] } }]);
          }}
          data-testid="exercise-add"
        >
          {texts.add}
        </button>
      ) : null}
    </div>
  );
}

function Exercise({
  prefix,
  value,
  choices,
  maxSets,
  texts,
  scripted,
  onRemove,
}: {
  prefix: string;
  value: ExerciseValues;
  choices: readonly ExerciseChoice[];
  maxSets: number;
  texts: ExerciseTexts;
  scripted: boolean;
  onRemove: () => void;
}) {
  const [name, setName] = useState(value.name);
  const [sets, setSets] = useState(() => rowsOf(value.sets));
  const box = useRef<HTMLFieldSetElement>(null);
  const added = useRef<number | null>(null);
  useEffect(() => {
    if (added.current === null) return;
    box.current
      ?.querySelector<HTMLInputElement>(`[name="${prefix}.set.${added.current}.reps"]`)
      ?.focus();
    added.current = null;
  }, [sets, prefix]);
  const key = exerciseNameKey(name);
  const chosen = choices.find((c) => exerciseNameKey(c.name) === key);
  /** One more set, as the one before it: that is what most of them are. */
  const addSet = () => {
    const before = sets.at(-1);
    const next = nextKey(sets);
    const typed = (field: string) =>
      box.current?.querySelector<HTMLInputElement>(
        `[name="${prefix}.set.${before?.key ?? -1}.${field}"]`,
      )?.value ?? "";
    added.current = next;
    setSets([
      ...sets,
      {
        key: next,
        value: { reps: typed("reps"), weight: typed("weight"), seconds: typed("seconds") },
      },
    ]);
  };
  return (
    <fieldset
      ref={box}
      className="min-w-0 space-y-3 rounded-lg border border-border p-3"
      data-testid="exercise"
    >
      <legend className="sr-only">{name || texts.name}</legend>
      <label className="block space-y-1">
        <span className="block text-sm font-medium">{texts.name}</span>
        <input
          name={`${prefix}.name`}
          list="exercise-names"
          autoComplete="off"
          maxLength={EXERCISE_NAME_MAX}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={inputClass}
          data-testid="exercise-name"
        />
      </label>
      <input type="hidden" name={`${prefix}.library`} value={chosen?.library ?? ""} />
      {value.planned ? (
        <p className="text-sm" data-testid="exercise-planned">
          {value.planned}
        </p>
      ) : null}
      {chosen?.last ? (
        <p className="text-sm text-muted" data-testid="exercise-last">
          {chosen.last}
        </p>
      ) : null}
      <ol className="space-y-3">
        {sets.map((set, i) => (
          <li key={set.key} data-testid="exercise-set">
            <fieldset className="min-w-0">
              <legend className="text-sm font-medium">
                {texts.set.replace("{set}", String(i + 1))}
              </legend>
              <div className="grid grid-cols-3 gap-2">
                {SET_FIELDS.map((field) => (
                  <label key={field} className="min-w-0 space-y-1">
                    <input
                      name={`${prefix}.set.${set.key}.${field}`}
                      inputMode={field === "weight" ? "decimal" : "numeric"}
                      maxLength={8}
                      defaultValue={set.value[field]}
                      className={inputClass}
                      data-testid={`set-${field}`}
                    />
                    <span className="block text-sm text-muted">{texts.fields[field]}</span>
                  </label>
                ))}
              </div>
              {scripted ? (
                <button
                  type="button"
                  className={quietButtonClass}
                  onClick={() => setSets(sets.filter((s) => s.key !== set.key))}
                  data-testid="set-remove"
                >
                  {texts.removeSet.replace("{set}", String(i + 1))}
                </button>
              ) : null}
            </fieldset>
          </li>
        ))}
      </ol>
      {scripted ? (
        <div className="flex flex-wrap gap-2">
          {sets.length < maxSets ? (
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={addSet}
              data-testid="set-add"
            >
              {texts.addSet}
            </button>
          ) : null}
          <button
            type="button"
            className={quietButtonClass}
            onClick={onRemove}
            data-testid="exercise-remove"
          >
            {texts.remove}
          </button>
        </div>
      ) : null}
    </fieldset>
  );
}
