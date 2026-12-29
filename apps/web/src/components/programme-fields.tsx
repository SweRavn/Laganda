// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Writing a training programme (P3.38): its sessions, their exercises and the
// sets of each, added, moved and taken away in place. The fields are ordinary
// ones (`s.<n>.ex.<m>.name`), read in the order they stand. Without JavaScript
// there is an empty session and an empty exercise in each to fill in, saved
// one at a time; nothing can be moved, and no picture or film added.
import {
  EXERCISE_NAME_MAX,
  EXERCISE_SETS_MAX,
  exerciseNameKey,
  hasExercises,
  TRAINING_FORM_KEYS,
  WORKOUT_EXERCISES_MAX,
} from "@laganda/shared/training-forms";
import { buttonClass, openerClass, quietButtonClass, secondaryButtonClass } from "@laganda/ui/look";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

import { TextEditor } from "./editor/text-editor.tsx";
import {
  MediaFields,
  type MediaSettings,
  MediaSettingsProvider,
  type MediaValue,
} from "./programme-media-fields.tsx";
import { useRows, useWrongRows } from "./programme-rows.ts";
import { uuidv7 } from "./uuid.ts";

// As inputClass in action-form.tsx (a server module, not importable here).
const inputClass = "w-full rounded-md border border-border bg-bg px-3 py-2";

const SET_FIELDS = ["count", "reps", "weight", "seconds", "distance"] as const;
type SetField = (typeof SET_FIELDS)[number];
export type SetRowValues = Record<SetField, string>;
const NO_SETS: SetRowValues = { count: "", reps: "", weight: "", seconds: "", distance: "" };

interface LinkValues {
  url: string;
  caption: string;
}
export interface ExerciseValues {
  id: string;
  name: string;
  /** `<club>:<item>` in a training library. */
  library: string;
  text: string;
  sets: readonly SetRowValues[];
  media: readonly MediaValue[];
  links: readonly LinkValues[];
}
export interface SessionValues {
  id: string;
  title: string;
  form: string;
  week: number | null;
  weekday: number | null;
  text: string;
  exercises: readonly ExerciseValues[];
}
export interface ExerciseName {
  name: string;
  library?: string;
}

export interface ProgrammeTexts {
  title: string;
  text: string;
  sessions: string;
  sessionTitle: string;
  sessionText: string;
  form: string;
  /** By key. */
  forms: Record<string, string>;
  week: string;
  anyWeek: string;
  /** With `{week}`. */
  weekNumber: string;
  weekday: string;
  anyDay: string;
  /** Monday first. */
  weekdays: readonly string[];
  exercises: string;
  exercise: string;
  how: string;
  exerciseText: string;
  setsHint: string;
  sets: Record<SetField, string>;
  addSets: string;
  /** With `{row}`. */
  removeSets: string;
  links: string;
  linkHint: string;
  linkUrl: string;
  linkCaption: string;
  addSession: string;
  removeSession: string;
  newSession: string;
  addExercise: string;
  removeExercise: string;
  newExercise: string;
  /** With `{name}`. */
  up: string;
  down: string;
  show: string;
  /** With `{name}` and `{place}`. */
  movedTo: string;
  /** Without JavaScript: takes it away when the form is saved. */
  removeAtSave: string;
  save: string;
  /** While something is being sent. */
  wait: string;
}
export interface ProgrammeLimits {
  title: number;
  text: number;
  sessions: number;
  sessionTitle: number;
  sessionText: number;
  exerciseText: number;
  weeks: number;
  links: number;
}

interface Shared {
  texts: ProgrammeTexts;
  limits: ProgrammeLimits;
  /** The fields that were refused. */
  wrong: readonly string[];
  names: readonly ExerciseName[];
}
const Programme = createContext<Shared | null>(null);
const useProgramme = () => useContext(Programme)!;

/** What was written or chosen in a field before this code had started. */
function useTyped<E extends HTMLInputElement | HTMLSelectElement>(then?: (value: string) => void) {
  const field = useRef<E>(null);
  useEffect(() => {
    if (field.current) then?.(field.current.value);
  }, []);
  return field;
}

const newExercise = (id: string): ExerciseValues => ({
  id,
  name: "",
  library: "",
  text: "",
  sets: [NO_SETS],
  media: [],
  links: [],
});
const newSession = (id: string, exerciseId: string): SessionValues => ({
  id,
  title: "",
  form: "gym",
  week: null,
  weekday: null,
  text: "",
  exercises: [newExercise(exerciseId)],
});

export interface ProgrammeConflict {
  /** The one there is now: saving over it says which. */
  revision: number;
  text: string;
  /** What was saved on the other device, in another tab. */
  href: string;
  open: string;
  replace: string;
}
export interface ProgrammeValues {
  title: string;
  text: string;
  sessions: readonly SessionValues[];
}

export function ProgrammeFields({
  initial,
  names,
  wrong,
  limits,
  media,
  texts,
  clientId,
  revision,
  conflict,
}: {
  initial: ProgrammeValues;
  names: readonly ExerciseName[];
  wrong: readonly string[];
  limits: ProgrammeLimits;
  media: Omit<MediaSettings, "onSending">;
  texts: ProgrammeTexts;
  /** A new one's. */
  clientId?: string;
  /** The one that is changed. */
  revision?: number;
  /** It was changed on another device meanwhile. */
  conflict?: ProgrammeConflict | null;
}) {
  // As it was when it was opened, also when the page is fetched again after an
  // error: what is not touched is not exchanged for what somebody else wrote.
  const [first] = useState(initial);
  const [identity] = useState({ clientId, revision });
  const sessions = useRows<SessionValues, HTMLOListElement>(first.sessions);
  const [sending, setSending] = useState(0);
  const onSending = useCallback((change: 1 | -1) => setSending((n) => n + change), []);
  const add = useRef<HTMLButtonElement>(null);
  /** A long programme starts with its sessions closed. */
  const [closed, setClosed] = useState<ReadonlySet<number>>(
    () => new Set(sessions.rows.length > 2 ? sessions.rows.map((r) => r.key) : []),
  );
  useWrongRows(wrong, "s.", (key) =>
    setClosed((now) => new Set([...now].filter((other) => other !== key))),
  );
  useEffect(() => {
    if (wrong.length === 0) return;
    // A field in what was closed could not be given the focus until now.
    const timer = setTimeout(() => {
      const form = sessions.list.current?.closest("form");
      if (!form?.contains(document.activeElement) || document.activeElement === document.body)
        form?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
    }, 150);
    return () => clearTimeout(timer);
  }, [wrong.join(" ")]);
  return (
    <Programme value={{ texts, limits, wrong, names }}>
      <MediaSettingsProvider value={{ ...media, onSending }}>
        <datalist id="programme-exercises">
          {names.map((n) => (
            <option key={exerciseNameKey(n.name)} value={n.name} />
          ))}
        </datalist>
        {identity.clientId ? (
          <input type="hidden" name="clientId" value={identity.clientId} />
        ) : null}
        {identity.revision ? (
          <input type="hidden" name="revision" value={identity.revision} />
        ) : null}
        <label className="block space-y-1">
          <span className="block text-sm font-medium">{texts.title}</span>
          <input
            name="title"
            required
            maxLength={limits.title}
            defaultValue={first.title}
            className={inputClass}
            data-testid="programme-title"
          />
        </label>
        <TextEditor
          name="text"
          label={texts.text}
          rows={2}
          maxLength={limits.text}
          defaultValue={first.text}
          load="focus"
          className={inputClass}
        />
        <section className="space-y-3" aria-labelledby="programme-sessions">
          <h2 id="programme-sessions" className="text-xl font-semibold">
            {texts.sessions}
          </h2>
          <ol ref={sessions.list} className="space-y-4">
            {sessions.rows.map(({ key, value }, i) => (
              <SessionFields
                key={key}
                at={`s.${key}`}
                value={value}
                open={!closed.has(key)}
                onOpen={(open) =>
                  setClosed((now) => {
                    const next = new Set(now);
                    if (open) next.delete(key);
                    else next.add(key);
                    return next;
                  })
                }
                place={{ key, first: i === 0, last: i === sessions.rows.length - 1 }}
                onMove={(by, name) =>
                  sessions.move(key, by, (place) =>
                    texts.movedTo.replace("{name}", name).replace("{place}", String(place)),
                  )
                }
                onRemove={() =>
                  sessions.remove(key, "[data-testid='session-toggle']", () => add.current)
                }
              />
            ))}
          </ol>
          {first.sessions.every((s) => s.title) ? (
            <noscript>
              <SessionPlain at="s.new" value={newSession("", "")} />
            </noscript>
          ) : null}
          {sessions.rows.length < limits.sessions ? (
            <button
              ref={add}
              type="button"
              className={`${secondaryButtonClass} needs-script`}
              onClick={() =>
                sessions.add(newSession(uuidv7(), uuidv7()), "[data-testid='session-title']")
              }
              data-testid="session-add"
            >
              {texts.addSession}
            </button>
          ) : null}
        </section>
        {conflict ? (
          <div
            role="alert"
            className="space-y-3 rounded-md bg-protected-soft p-3"
            data-testid="programme-conflict"
          >
            <p>{conflict.text}</p>
            <div className="flex flex-wrap gap-2">
              <a
                href={conflict.href}
                target="_blank"
                rel="noopener"
                className={secondaryButtonClass}
              >
                {conflict.open}
              </a>
              <button
                type="submit"
                name="replace"
                value={conflict.revision}
                className={buttonClass}
                disabled={sending > 0}
                data-testid="programme-replace"
              >
                {conflict.replace}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="submit"
            className={buttonClass}
            disabled={sending > 0}
            data-testid="programme-save"
          >
            {texts.save}
          </button>
        )}
        <p role="status" className="text-sm text-muted empty:hidden">
          {sending > 0 ? texts.wait : null}
        </p>
      </MediaSettingsProvider>
    </Programme>
  );
}

interface Place {
  key: number;
  first: boolean;
  last: boolean;
}
/** Up, down and away, in the same place for every row; the keyboard does it as well. */
function RowButtons({
  place,
  name,
  remove,
  onMove,
  onRemove,
  testId,
}: {
  place: Place;
  name: string;
  /** What the button that takes it away says. */
  remove: string;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  testId: string;
}) {
  const { texts } = useProgramme();
  const step = (by: -1 | 1, off: boolean) => (
    <button
      type="button"
      className={secondaryButtonClass}
      disabled={off}
      aria-label={(by < 0 ? texts.up : texts.down).replace("{name}", name)}
      onClick={() => onMove(by)}
      data-move={`${place.key}.${by}`}
      data-testid={`${testId}-${by < 0 ? "up" : "down"}`}
    >
      <span aria-hidden="true">{by < 0 ? "↑" : "↓"}</span>
    </button>
  );
  return (
    <span className="needs-script ml-auto flex gap-1">
      {place.first && place.last ? null : (
        <>
          {step(-1, place.first)}
          {step(1, place.last)}
        </>
      )}
      <button
        type="button"
        className={secondaryButtonClass}
        aria-label={`${remove}: ${name}`}
        onClick={onRemove}
        data-testid={`${testId}-remove`}
      >
        <span aria-hidden="true">×</span>
      </button>
    </span>
  );
}

/**
 * Without JavaScript: takes it away when the form is saved. Hidden by a style
 * and no `noscript`, which may not be inside another.
 */
function RemoveAtSave({ at }: { at: string }) {
  const { texts } = useProgramme();
  return (
    <label className="without-script flex min-h-11 items-center gap-2 text-sm">
      <input type="checkbox" name={`${at}.remove`} value="1" />
      {texts.removeAtSave}
    </label>
  );
}

function SessionFields({
  at,
  value,
  open,
  onOpen,
  place,
  onMove,
  onRemove,
}: {
  /** Its name in the form. */
  at: string;
  value: SessionValues;
  open: boolean;
  onOpen: (open: boolean) => void;
  place: Place;
  onMove: (by: -1 | 1, name: string) => void;
  onRemove: () => void;
}) {
  const { texts } = useProgramme();
  const [title, setTitle] = useState(value.title);
  const [scripted, setScripted] = useState(false);
  useEffect(() => setScripted(true), []);
  const name = title.trim() || texts.newSession;
  return (
    <li
      className="min-w-0 space-y-3 rounded-lg border border-border bg-raised p-3 sm:p-4"
      data-testid="session"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 break-words text-lg font-semibold">{name}</h3>
        <button
          type="button"
          className={`${quietButtonClass} needs-script`}
          aria-expanded={open}
          aria-label={`${texts.show}: ${name}`}
          onClick={() => onOpen(!open)}
          data-testid="session-toggle"
        >
          {texts.show}
          <span aria-hidden="true">{open ? "▴" : "▾"}</span>
        </button>
        <RowButtons
          place={place}
          name={name}
          remove={texts.removeSession}
          onMove={(by) => onMove(by, name)}
          onRemove={onRemove}
          testId="session"
        />
      </div>
      {/* Closed only where a script can open it again (globals.css). */}
      <div className={open ? "" : "closed-by-script"} hidden={scripted && !open}>
        <SessionPlain at={at} value={value} onTitle={setTitle} />
      </div>
      <RemoveAtSave at={at} />
    </li>
  );
}

/** The fields of a session; without `onTitle` as they are without JavaScript. */
function SessionPlain({
  at,
  value,
  onTitle,
}: {
  at: string;
  value: SessionValues;
  onTitle?: (title: string) => void;
}) {
  const { texts, limits, wrong } = useProgramme();
  const [form, setForm] = useState(value.form);
  const shown = useTyped<HTMLInputElement>(onTitle);
  const exercises = useRows<ExerciseValues, HTMLOListElement>(value.exercises);
  const add = useRef<HTMLButtonElement>(null);
  return (
    <div className="space-y-4">
      <input type="hidden" name={`${at}.id`} value={value.id} />
      <label className="block space-y-1">
        <span className="block text-sm font-medium">{texts.sessionTitle}</span>
        <input
          name={`${at}.title`}
          maxLength={limits.sessionTitle}
          ref={shown}
          defaultValue={value.title}
          onChange={(event) => onTitle?.(event.target.value)}
          className={inputClass}
          data-testid="session-title"
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <Choice
          label={texts.form}
          name={`${at}.form`}
          initial={value.form}
          onChange={setForm}
          options={TRAINING_FORM_KEYS.map((key) => [key, texts.forms[key] ?? key])}
          testId="session-form"
        />
        <Choice
          label={texts.week}
          name={`${at}.week`}
          initial={value.week}
          options={[
            ["", texts.anyWeek],
            ...Array.from({ length: limits.weeks }, (_, i): [string, string] => [
              String(i + 1),
              texts.weekNumber.replace("{week}", String(i + 1)),
            ]),
          ]}
          testId="session-week"
        />
        <Choice
          label={texts.weekday}
          name={`${at}.weekday`}
          initial={value.weekday}
          options={[
            ["", texts.anyDay],
            ...texts.weekdays.map((day, i): [string, string] => [String(i + 1), day]),
          ]}
          testId="session-weekday"
        />
      </div>
      <TextEditor
        name={`${at}.text`}
        label={texts.sessionText}
        rows={2}
        maxLength={limits.sessionText}
        defaultValue={value.text}
        load="focus"
        className={inputClass}
      />
      <section hidden={!hasExercises(form)} className="space-y-3" aria-label={texts.exercises}>
        <h4 className="font-semibold">{texts.exercises}</h4>
        <p className="text-sm text-muted">{texts.setsHint}</p>
        <ol ref={exercises.list} className="space-y-3">
          {exercises.rows.map(({ key, value: exercise }, i) => (
            <Exercise
              key={key}
              at={`${at}.ex.${key}`}
              value={exercise}
              opens={wrong.some((n) => n.startsWith(`${at}.ex.${key}.link.`))}
              place={{ key, first: i === 0, last: i === exercises.rows.length - 1 }}
              onMove={(by, name) =>
                exercises.move(key, by, (to) =>
                  texts.movedTo.replace("{name}", name).replace("{place}", String(to)),
                )
              }
              onRemove={() =>
                exercises.remove(key, "[data-testid='exercise-name']", () => add.current)
              }
            />
          ))}
        </ol>
        {value.exercises.every((e) => e.name) ? (
          <noscript>
            <ol>
              <Exercise at={`${at}.ex.new`} value={newExercise("")} />
            </ol>
          </noscript>
        ) : null}
        {exercises.rows.length < WORKOUT_EXERCISES_MAX ? (
          <button
            ref={add}
            type="button"
            className={`${secondaryButtonClass} needs-script`}
            onClick={() => exercises.add(newExercise(uuidv7()), "[data-testid='exercise-name']")}
            data-testid="exercise-add"
          >
            {texts.addExercise}
          </button>
        ) : null}
      </section>
    </div>
  );
}

function Choice({
  label,
  name,
  initial,
  onChange,
  options,
  testId,
}: {
  label: string;
  name: string;
  initial?: string | number | null;
  onChange?: (value: string) => void;
  options: readonly (readonly [string, string])[];
  testId: string;
}) {
  const shown = useTyped<HTMLSelectElement>(onChange);
  return (
    <label className="block space-y-1">
      <span className="block text-sm font-medium">{label}</span>
      <select
        name={name}
        ref={shown}
        defaultValue={String(initial ?? "")}
        onChange={(event) => onChange?.(event.target.value)}
        className={inputClass}
        data-testid={testId}
      >
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

function Exercise({
  at,
  value,
  opens = false,
  place,
  onMove,
  onRemove,
}: {
  at: string;
  value: ExerciseValues;
  /** Something in its closed part was refused. */
  opens?: boolean;
  place?: Place;
  onMove?: (by: -1 | 1, name: string) => void;
  onRemove?: () => void;
}) {
  const { texts, limits, names } = useProgramme();
  const [name, setName] = useState(value.name);
  const typed = useTyped<HTMLInputElement>(setName);
  const sets = useRows<SetRowValues, HTMLOListElement>(
    value.sets.length > 0 ? value.sets : [NO_SETS],
  );
  const links = useRows<LinkValues, HTMLUListElement>(
    value.links.length < limits.links ? [...value.links, { url: "", caption: "" }] : value.links,
  );
  const how = useRef<HTMLDetailsElement>(null);
  const addSets = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (opens && how.current) how.current.open = true;
  }, [opens]);
  const shown = name.trim() || texts.newExercise;
  // From a training library as long as it is called what it is called there.
  const library =
    exerciseNameKey(name) === exerciseNameKey(value.name) && value.library
      ? value.library
      : names.find((n) => exerciseNameKey(n.name) === exerciseNameKey(name))?.library;
  return (
    <li className="min-w-0 rounded-md border border-border bg-bg p-3" data-testid="exercise">
      <fieldset className="min-w-0 space-y-3">
        <legend className="sr-only">{shown}</legend>
        <input type="hidden" name={`${at}.id`} value={value.id} />
        <input type="hidden" name={`${at}.library`} value={library ?? ""} />
        <div className="flex flex-wrap items-end gap-2">
          <label className="block min-w-48 flex-1 space-y-1">
            <span className="block text-sm font-medium">{texts.exercise}</span>
            <input
              name={`${at}.name`}
              list="programme-exercises"
              autoComplete="off"
              maxLength={EXERCISE_NAME_MAX}
              ref={typed}
              defaultValue={value.name}
              onChange={(event) => setName(event.target.value)}
              className={inputClass}
              data-testid="exercise-name"
            />
          </label>
          {place && onMove && onRemove ? (
            <RowButtons
              place={place}
              name={shown}
              remove={texts.removeExercise}
              onMove={(by) => onMove(by, shown)}
              onRemove={onRemove}
              testId="exercise"
            />
          ) : null}
        </div>
        <ol ref={sets.list} className="space-y-3">
          {sets.rows.map(({ key, value: row }, i) => (
            <li key={key} data-testid="planned-sets">
              <div className="grid grid-cols-3 items-end gap-2 sm:grid-cols-5">
                {SET_FIELDS.map((field) => (
                  <label key={field} className="min-w-0 space-y-1">
                    <span className="block text-sm">{texts.sets[field]}</span>
                    <input
                      name={`${at}.g.${key}.${field}`}
                      inputMode={field === "weight" ? "decimal" : "numeric"}
                      maxLength={8}
                      defaultValue={row[field]}
                      className={inputClass}
                      data-testid={`planned-${field}`}
                    />
                  </label>
                ))}
              </div>
              {sets.rows.length > 1 ? (
                <button
                  type="button"
                  className={`${quietButtonClass} needs-script`}
                  onClick={() => sets.remove(key, "input", () => addSets.current)}
                  data-testid="planned-remove"
                >
                  {texts.removeSets.replace("{row}", String(i + 1))}
                </button>
              ) : null}
            </li>
          ))}
        </ol>
        {sets.rows.length < EXERCISE_SETS_MAX ? (
          <button
            ref={addSets}
            type="button"
            className={`${quietButtonClass} needs-script`}
            onClick={() => sets.add(NO_SETS, "input")}
            data-testid="planned-add"
          >
            {texts.addSets}
          </button>
        ) : null}
        <details
          ref={how}
          open={Boolean(value.text) || value.media.length > 0 || value.links.length > 0}
          data-stays-open=""
        >
          <summary className={openerClass} data-testid="exercise-how">
            {texts.how}
          </summary>
          <div className="mt-3 space-y-4">
            <TextEditor
              name={`${at}.text`}
              label={texts.exerciseText}
              rows={4}
              maxLength={limits.exerciseText}
              defaultValue={value.text}
              load="focus"
              className={inputClass}
            />
            <MediaFields prefix={at} initial={value.media} />
            <fieldset className="min-w-0 space-y-2 text-sm">
              <legend className="font-medium">{texts.links}</legend>
              <p className="text-muted">{texts.linkHint}</p>
              <ul ref={links.list} className="space-y-3">
                {links.rows.map(({ key, value: link }, i) => (
                  <li key={key} className="grid gap-2 sm:grid-cols-2">
                    <label className="block space-y-1">
                      <span className="block">{texts.linkUrl}</span>
                      <input
                        name={`${at}.link.${key}.url`}
                        inputMode="url"
                        maxLength={500}
                        defaultValue={link.url}
                        className={inputClass}
                        data-testid="exercise-link"
                        // Something in the last one: a row for the next.
                        onChange={(event) => {
                          if (
                            event.target.value.trim() &&
                            i === links.rows.length - 1 &&
                            links.rows.length < limits.links
                          )
                            links.add({ url: "", caption: "" });
                        }}
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="block">{texts.linkCaption}</span>
                      <input
                        name={`${at}.link.${key}.caption`}
                        maxLength={200}
                        defaultValue={link.caption}
                        className={inputClass}
                      />
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          </div>
        </details>
        <RemoveAtSave at={at} />
      </fieldset>
    </li>
  );
}
