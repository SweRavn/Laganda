// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Watching a film for the team's own learning (P4.1): the browser's own
// player, made when somebody taps "Titta" and never before. The film comes
// straight from the storage by an address that works for five minutes; when
// it has run out while watching, a new one is asked for at the same place.
// Before the first film of the day: that it is only for the team.
import { buttonClass, secondaryButtonClass } from "@laganda/ui/look";
import { useEffect, useRef, useState } from "react";

export interface FilmPlayerTexts {
  watch: string;
  opening: string;
  failed: string;
  again: string;
  cannotPlay: string;
  before: { title: string; text: string; ok: string };
}

const TOLD = "film.told";
const today = () => new Date().toDateString();
const told = () => {
  try {
    return localStorage.getItem(TOLD) === today();
  } catch {
    return false;
  }
};

export function FilmPlayer({
  filmId,
  name,
  still,
  texts,
}: {
  filmId: string;
  name: string;
  still: string | null;
  texts: FilmPlayerTexts;
}) {
  const [state, setState] = useState<
    "closed" | "before" | "opening" | "open" | "failed" | "unable"
  >("closed");
  const [source, setSource] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  /** Where to go on, and when the address was asked for: a second failure at once is a failure. */
  const going = useRef({ at: 0, asked: 0 });

  const open = async () => {
    setState((s) => (s === "open" ? s : "opening"));
    going.current.asked = Date.now();
    try {
      const res = await fetch(`/api/v1/films/${filmId}/watch`, { cache: "no-store" });
      if (!res.ok) return setState("failed");
      const { url, codec } = (await res.json()) as { url: string; codec: string };
      const plays = document
        .createElement("video")
        .canPlayType(codec === "hevc" ? 'video/mp4; codecs="hvc1.1.6.L93.B0"' : "video/mp4");
      if (!plays) return setState("unable");
      setSource(url);
      setState("open");
    } catch {
      setState("failed");
    }
  };
  const start = () => (told() ? void open() : setState("before"));

  useEffect(() => {
    if (state !== "open" || !video.current || !source) return;
    video.current.currentTime = going.current.at;
    // Somebody tapped to see it. Where the browser wants another tap, there is its own button.
    video.current.play().catch(() => undefined);
  }, [state, source]);

  if (state === "open" && source) {
    return (
      // No captions: a film without sound, or with what was heard at a training.
      <video
        ref={video}
        src={source}
        poster={still ?? undefined}
        controls
        playsInline
        controlsList="nodownload noremoteplayback"
        disablePictureInPicture
        aria-label={name}
        className="aspect-video max-h-[80vh] w-full rounded-md bg-black"
        data-testid="film-video"
        onContextMenu={(e) => e.preventDefault()}
        onError={() => {
          going.current.at = video.current?.currentTime ?? 0;
          if (Date.now() - going.current.asked > 30_000) void open();
          else setState("failed");
        }}
      />
    );
  }
  if (state === "before") {
    return (
      <div className="space-y-2 rounded-md border border-border p-3" data-testid="film-before">
        <p className="font-medium">{texts.before.title}</p>
        <p className="text-sm">{texts.before.text}</p>
        <button
          type="button"
          className={buttonClass}
          data-testid="film-before-ok"
          onClick={() => {
            try {
              localStorage.setItem(TOLD, today());
            } catch {
              // Not kept: it is said again next time.
            }
            void open();
          }}
        >
          {texts.before.ok}
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {still ? (
        // The storage's own address, for a few minutes: next/image cannot fetch it.
        <img
          src={still}
          alt=""
          className="aspect-video w-full rounded-md bg-black object-contain"
          loading="lazy"
        />
      ) : null}
      {state === "failed" || state === "unable" ? (
        <p role="alert" className="text-sm" data-testid="film-failed">
          {state === "unable" ? texts.cannotPlay : texts.failed}
        </p>
      ) : null}
      {state === "unable" ? null : (
        <button
          type="button"
          className={state === "failed" ? secondaryButtonClass : buttonClass}
          disabled={state === "opening"}
          aria-label={`${state === "failed" ? texts.again : texts.watch}: ${name}`}
          data-testid="film-watch"
          onClick={start}
        >
          {state === "opening" ? texts.opening : state === "failed" ? texts.again : texts.watch}
        </button>
      )}
    </div>
  );
}
