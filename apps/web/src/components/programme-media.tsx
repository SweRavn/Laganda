// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// A picture or a film in a training programme (P3.38): shown from the storage
// by addresses that work for a few minutes, so a new one is asked for when it
// has run out. While it is being made ready it is asked about until it is. A
// film loads nothing before somebody plays it; its still is what is seen.
import type { TrainingMedia } from "@laganda/shared";
import { useCallback, useEffect, useRef, useState } from "react";

export interface MediaTexts {
  processing: string;
  refused: string;
  gone: string;
  /** What opens a picture in full. */
  open: string;
}

const ASK_MS = 3_000;
/** After a minute: it takes as long as it takes. */
const ASK_SLOWLY_MS = 15_000;
/** Less than TRAINING_MEDIA_SECONDS: an older address is not relied on. */
const FRESH_MS = 4 * 60_000;

const isWaiting = (media: TrainingMedia | null) =>
  media?.state === "uploading" || media?.state === "processing";

/**
 * What there is of it now; null: it is gone. `fresh` asks for new addresses,
 * at `from` when it is somebody else's: whoever got it with a programme (P3.38
 * part B) opens it only through what it stands in, which has it in `media`.
 */
export function useTrainingMedia(first: TrainingMedia | null, from?: string) {
  const [media, setMedia] = useState(first);
  const asked = useRef(0);
  useEffect(() => {
    asked.current = Date.now();
  }, []);
  const id = first?.id;
  const fresh = useCallback(async (): Promise<TrainingMedia | null> => {
    if (!id) return null;
    const res = await fetch(from ?? `/api/v1/me/training-media/${id}`, { cache: "no-store" });
    if (!res.ok) {
      if (res.status === 404) setMedia(null);
      return null;
    }
    const answer = (await res.json()) as TrainingMedia | { media: TrainingMedia[] };
    const now = "media" in answer ? (answer.media.find((m) => m.id === id) ?? null) : answer;
    asked.current = Date.now();
    setMedia(now);
    return now;
  }, [id, from]);
  const waiting = isWaiting(media);
  useEffect(() => {
    if (!waiting) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    const started = Date.now();
    const ask = () => {
      timer = setTimeout(
        () => {
          const now = document.visibilityState === "visible" ? fresh() : Promise.resolve(null);
          // Without a connection just now: asked again.
          void now.catch(() => null).then(() => current && ask());
        },
        Date.now() - started < 60_000 ? ASK_MS : ASK_SLOWLY_MS,
      );
    };
    ask();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [waiting, fresh]);
  return { media, fresh, askedAt: asked };
}

export function ProgrammeMedia({
  first,
  alt,
  name,
  texts,
  from,
}: {
  first: TrainingMedia | null;
  /** What it shows, in the writer's words. */
  alt: string;
  /** What it is called when nobody has written that. */
  name: string;
  texts: MediaTexts;
  /** Where new addresses are asked for, when it is somebody else's. */
  from?: string;
}) {
  const { media, fresh, askedAt } = useTrainingMedia(first, from);
  return <MediaView media={media} label={alt || name} {...{ fresh, askedAt, texts }} />;
}

export function MediaView({
  media,
  label,
  fresh,
  askedAt,
  texts,
  small = false,
}: {
  media: TrainingMedia | null;
  label: string;
  fresh: () => Promise<TrainingMedia | null>;
  askedAt: { readonly current: number };
  texts: MediaTexts;
  /** Beside its fields, where it is changed. */
  small?: boolean;
}) {
  const film = useRef<HTMLVideoElement>(null);
  const image = useRef<HTMLImageElement>(null);
  /** When an address failed last: twice in a row is no old address. */
  const failed = useRef(0);
  /** Where to go on with a film whose address ran out. */
  const goOn = useRef<{ at: number } | null>(null);
  const again = () => {
    if (Date.now() - failed.current < 30_000) return;
    failed.current = Date.now();
    void fresh().catch(() => null);
  };
  const { small: still = null, large = null, film: source = null } = media?.urls ?? {};
  useEffect(() => {
    // The browser may have tried before this code had started.
    const { current } = image;
    if (current?.complete && current.naturalWidth === 0) again();
  }, []);
  useEffect(() => {
    const at = goOn.current?.at;
    goOn.current = null;
    if (at === undefined || !film.current) return;
    film.current.currentTime = at;
    // Where the browser wants another tap, there is its own button.
    film.current.play().catch(() => undefined);
  }, [source]);

  if (!media || media.state !== "ready" || !media.urls) {
    const text = !media ? texts.gone : isWaiting(media) ? texts.processing : texts.refused;
    return (
      <p
        role="status"
        className="max-w-prose rounded-md border border-border bg-surface px-3 py-2 text-sm"
        data-testid="programme-media-state"
        data-state={media?.state ?? "gone"}
      >
        {text}
      </p>
    );
  }
  const size = {
    ...(media.width ? { width: media.width } : {}),
    ...(media.height ? { height: media.height } : {}),
  };
  const look = `h-auto w-auto max-w-full rounded-lg border border-border ${small ? "max-h-40" : "max-h-96"}`;
  if (media.kind === "film") {
    return (
      // No captions: a short film without sound, or with what was said in it.
      <video
        ref={film}
        src={source ?? undefined}
        poster={still ?? undefined}
        preload="none"
        controls
        playsInline
        aria-label={label}
        className={`${look} bg-black`}
        data-testid="programme-film"
        {...size}
        onError={() => {
          goOn.current = { at: film.current?.currentTime ?? 0 };
          again();
        }}
      />
    );
  }
  const picture = (
    <img
      ref={image}
      src={(small ? still : large) ?? undefined}
      {...(small || !still || !large
        ? {}
        : { srcSet: `${still} 480w, ${large} 1600w`, sizes: "(min-width: 640px) 28rem, 100vw" })}
      alt={label}
      loading="lazy"
      className={`${look} bg-raised`}
      data-testid="programme-picture"
      {...size}
      onError={again}
    />
  );
  if (small || !large) return picture;
  return (
    <a
      href={large}
      target="_blank"
      rel="noopener noreferrer"
      title={texts.open}
      className="inline-block"
      onClick={(event) => {
        if (Date.now() - askedAt.current < FRESH_MS) return;
        event.preventDefault();
        void fresh().then(
          (now) => now?.urls?.large && window.location.assign(now.urls.large),
          () => undefined,
        );
      }}
    >
      {picture}
    </a>
  );
}
