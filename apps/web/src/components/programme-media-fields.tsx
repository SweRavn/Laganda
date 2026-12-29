// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The pictures and films of an exercise while a programme is written (P3.38):
// first who is in it, then the file, which is sent at once and shown here as
// it is made ready. It is the programme's when the form is saved.
import type { TrainingMedia, TrainingMediaKind, TrainingMediaShows } from "@laganda/shared";
import { quietButtonClass, secondaryButtonClass } from "@laganda/ui/look";
import { createContext, useContext, useEffect, useRef, useState } from "react";

import { type MediaTexts, MediaView, useTrainingMedia } from "./programme-media.tsx";
import { tellForm, useRows } from "./programme-rows.ts";
import { uuidv7 } from "./uuid.ts";

// As inputClass in action-form.tsx (a server module, not importable here).
const inputClass = "w-full rounded-md border border-border bg-bg px-3 py-2";

export interface MediaFieldTexts extends MediaTexts {
  add: Record<TrainingMediaKind, string>;
  /** "bild {number}" and "film {number}", for buttons and descriptions. */
  named: Record<TrainingMediaKind, string>;
  /** With `{name}`. */
  remove: string;
  who: string;
  shows: Record<TrainingMediaShows, string>;
  rule: string;
  keepSound: string;
  /** What a file may be, of each kind. */
  limit: Record<TrainingMediaKind, string>;
  choose: Record<TrainingMediaKind, string>;
  whoFirst: string;
  cancel: string;
  /** With `{percent}`. */
  sending: string;
  again: string;
  alt: string;
  guardianAdds: string;
  wrongType: Record<TrainingMediaKind, string>;
  tooLarge: Record<TrainingMediaKind, string>;
  /** By the API's code; "failed" for all others. */
  errors: Record<string, string>;
}
export interface MediaSettings {
  csrf: string;
  personId: string;
  canAdd: boolean;
  types: Record<TrainingMediaKind, readonly string[]>;
  bytes: Record<TrainingMediaKind, number>;
  perExercise: Record<TrainingMediaKind, number>;
  texts: MediaFieldTexts;
  /** One more or one less is being sent: the form waits with saving. */
  onSending: (change: 1 | -1) => void;
}
const Settings = createContext<MediaSettings | null>(null);
export const MediaSettingsProvider = Settings.Provider;

const KINDS = ["picture", "film"] as const;

export interface MediaValue {
  mediaId: string;
  alt: string;
  /** Null: the programme points at it, and it is gone. */
  media: TrainingMedia | null;
  /** Chosen here just now. */
  sent?: { file: File; kind: TrainingMediaKind; shows: TrainingMediaShows; keepSound: boolean };
}

export function MediaFields({
  prefix,
  initial,
}: {
  /** The exercise's name in the form. */
  prefix: string;
  initial: readonly MediaValue[];
}) {
  const settings = useContext(Settings)!;
  const { texts } = settings;
  const media = useRows<MediaValue, HTMLUListElement>(initial);
  const [asking, setAsking] = useState<TrainingMediaKind | null>(null);
  const buttons = useRef<HTMLDivElement>(null);
  const kindOf = (value: MediaValue): TrainingMediaKind =>
    (value.sent?.kind ?? value.media?.kind) === "film" ? "film" : "picture";
  const count = (kind: TrainingMediaKind) =>
    media.rows.filter(({ value }) => kindOf(value) === kind).length;
  return (
    <div className="space-y-3">
      <ul ref={media.list} className="space-y-3 empty:hidden">
        {media.rows.map(({ key, value }, i) => {
          const kind = kindOf(value);
          const number = media.rows.slice(0, i + 1).filter((r) => kindOf(r.value) === kind).length;
          return (
            <MediaRow
              key={key}
              prefix={prefix}
              value={value}
              name={texts.named[kind].replace("{number}", String(number))}
              onRemove={() =>
                media.remove(key, "button", () => buttons.current?.querySelector("button"))
              }
            />
          );
        })}
      </ul>
      {!settings.canAdd ? (
        <p className="text-sm text-muted" data-testid="programme-guardian-adds">
          {texts.guardianAdds}
        </p>
      ) : asking ? (
        <AddMedia
          kind={asking}
          onCancel={() => setAsking(null)}
          onFile={(sent) => {
            setAsking(null);
            media.add({ mediaId: uuidv7(), alt: "", media: null, sent }, "input");
          }}
        />
      ) : (
        <div ref={buttons} className="needs-script flex flex-wrap gap-2">
          {KINDS.filter((kind) => count(kind) < settings.perExercise[kind]).map((kind) => (
            <button
              key={kind}
              type="button"
              className={secondaryButtonClass}
              onClick={() => setAsking(kind)}
              data-testid={`programme-add-${kind}`}
            >
              {texts.add[kind]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Who is in it, and then the file. Nothing here is a field of the programme's. */
function AddMedia({
  kind,
  onFile,
  onCancel,
}: {
  kind: TrainingMediaKind;
  onFile: (sent: NonNullable<MediaValue["sent"]>) => void;
  onCancel: () => void;
}) {
  const { texts, types, bytes } = useContext(Settings)!;
  const [shows, setShows] = useState<TrainingMediaShows | null>(null);
  const [keepSound, setKeepSound] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  const box = useRef<HTMLFieldSetElement>(null);
  const [group] = useState(() => `who-${uuidv7()}`);
  useEffect(() => box.current?.querySelector("input")?.focus(), []);
  const choose = (file: File | undefined) => {
    if (!file || !shows) return;
    if (!types[kind].includes(file.type)) return setWrong(texts.wrongType[kind]);
    if (file.size > bytes[kind]) return setWrong(texts.tooLarge[kind]);
    onFile({ file, kind, shows, keepSound });
  };
  return (
    <fieldset
      ref={box}
      className="min-w-0 space-y-3 rounded-md border border-border bg-surface p-3"
      data-testid="programme-who"
      // What is answered here is not a change in the form.
      onInput={(event) => event.stopPropagation()}
      onChange={(event) => event.stopPropagation()}
    >
      <legend className="sr-only">{texts.add[kind]}</legend>
      <div role="radiogroup" aria-label={texts.who} className="space-y-1">
        <p className="font-medium">{texts.who}</p>
        {(Object.keys(texts.shows) as TrainingMediaShows[]).map((value) => (
          <label key={value} className="flex min-h-11 items-center gap-2 sm:min-h-8">
            <input
              type="radio"
              name={group}
              checked={shows === value}
              onChange={() => setShows(value)}
              data-testid={`programme-who-${value}`}
            />
            {texts.shows[value]}
          </label>
        ))}
      </div>
      <p className="text-sm" data-testid="programme-who-rule">
        {texts.rule}
      </p>
      {kind === "film" ? (
        <label className="flex min-h-11 items-center gap-2 sm:min-h-8">
          <input
            type="checkbox"
            checked={keepSound}
            onChange={(event) => setKeepSound(event.target.checked)}
          />
          {texts.keepSound}
        </label>
      ) : null}
      <label className="block space-y-1 text-sm">
        <span className="block font-medium">{texts.choose[kind]}</span>
        <span className="block text-muted">{shows ? texts.limit[kind] : texts.whoFirst}</span>
        <input
          type="file"
          accept={types[kind].join(",")}
          disabled={!shows}
          onChange={(event) => choose(event.target.files?.[0])}
          className="block max-w-full"
          data-testid="programme-file"
        />
      </label>
      {wrong ? (
        <p role="alert" className="text-sm text-protected">
          {wrong}
        </p>
      ) : null}
      <button type="button" className={quietButtonClass} onClick={onCancel}>
        {texts.cancel}
      </button>
    </fieldset>
  );
}

function MediaRow({
  prefix,
  value,
  name,
  onRemove,
}: {
  prefix: string;
  value: MediaValue;
  name: string;
  onRemove: () => void;
}) {
  const { texts } = useContext(Settings)!;
  const [sent, setSent] = useState<TrainingMedia | null>(null);
  const waits = Boolean(value.sent) && !sent;
  const label = name.charAt(0).toUpperCase() + name.slice(1);
  return (
    <li className="space-y-2" data-testid="programme-media">
      {waits ? (
        <Sending value={value} name={label} onSent={setSent} />
      ) : (
        <Sent
          key={value.mediaId}
          prefix={prefix}
          value={value}
          first={sent ?? value.media}
          name={label}
        />
      )}
      <Described prefix={prefix} value={value} />
      <button
        type="button"
        className={`${quietButtonClass} needs-script`}
        onClick={onRemove}
        data-testid="programme-media-remove"
      >
        {texts.remove.replace("{name}", name)}
      </button>
    </li>
  );
}

/** What it shows: can be written while it is sent. */
function Described({ prefix, value }: { prefix: string; value: MediaValue }) {
  const { texts } = useContext(Settings)!;
  return (
    <label className="block space-y-1 text-sm">
      <span className="block">{texts.alt}</span>
      <input
        name={`${prefix}.alt.${value.mediaId}`}
        maxLength={200}
        defaultValue={value.alt}
        className={inputClass}
        data-testid="programme-media-alt"
      />
    </label>
  );
}

function Sending({
  value,
  name,
  onSent,
}: {
  value: MediaValue;
  name: string;
  onSent: (media: TrainingMedia) => void;
}) {
  const { texts, csrf, personId, onSending } = useContext(Settings)!;
  const [percent, setPercent] = useState(0);
  const [wrong, setWrong] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  const { sent, mediaId } = value;
  useEffect(() => {
    if (!sent) return;
    const { file, ...what } = sent;
    const stop = new AbortController();
    let going = true;
    setWrong(null);
    setPercent(0);
    onSending(1);
    const done = () => {
      if (going) onSending(-1);
      going = false;
    };
    void import("./programme-upload.ts")
      .then((m) =>
        m.sendMedia(file, { id: mediaId, personId, ...what }, csrf, setPercent, stop.signal),
      )
      .then(
        (media) => {
          if (!going) return;
          done();
          onSent(media);
        },
        (error: { code?: string }) => {
          if (!going) return;
          done();
          setWrong(texts.errors[error.code ?? ""] ?? texts.errors.failed ?? "");
        },
      );
    return () => {
      done();
      stop.abort();
    };
    // Sent once, and again only with the button.
  }, [turn]);
  if (wrong)
    return (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-protected" data-testid="programme-media-failed">
          {`${name}: ${wrong}`}
        </p>
        <button type="button" className={secondaryButtonClass} onClick={() => setTurn(turn + 1)}>
          {texts.again}
        </button>
      </div>
    );
  return (
    <div className="space-y-1 text-sm" data-testid="programme-media-sending">
      <p aria-hidden="true">{`${name}: ${texts.sending.replace("{percent}", String(percent))}`}</p>
      <div
        className="h-2 w-full overflow-hidden rounded bg-border"
        role="progressbar"
        aria-label={name}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <div className="h-full bg-accent" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

/** It is with the server: shown as it becomes ready, and part of the programme unless it was refused. */
function Sent({
  prefix,
  value,
  first,
  name,
}: {
  prefix: string;
  value: MediaValue;
  first: TrainingMedia | null;
  name: string;
}) {
  const { texts } = useContext(Settings)!;
  const { media, fresh, askedAt } = useTrainingMedia(first);
  const field = useRef<HTMLDivElement>(null);
  const kept = media !== null && media.state !== "refused";
  useEffect(() => {
    // One just sent is a change in the form.
    if (value.sent) tellForm(field.current);
  }, [kept]);
  return (
    <div ref={field}>
      {kept ? <input type="hidden" name={`${prefix}.media`} value={value.mediaId} /> : null}
      <MediaView media={media} label={value.alt || name} {...{ fresh, askedAt, texts }} small />
    </div>
  );
}
