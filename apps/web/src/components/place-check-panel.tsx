// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Whether the place is free, while an activity or a series is written (P3.15
// part C): asked for when the time or the place changes, with the nearest
// free times to tap. The form can always be saved. Without JavaScript the
// activity's page says it afterwards. Fetched by place-check.tsx once the page
// can be used.
import {
  activityQuestions,
  type BookablePlaces,
  fill,
  type PlaceAnswer,
  placeChoice,
  type PlaceSummary,
  seriesQuestions,
  summaryOf,
} from "@laganda/shared/place-check";
import { quietButtonClass } from "@laganda/ui/look";
import { useEffect, useRef, useState } from "react";

export interface PlaceCheckTexts {
  direct: string;
  ask: string;
  taken: string;
  someTaken: string;
  rules: string;
  suggestions: string;
  /** "{space} {start}–{end}" */
  suggestion: string;
  /** "{when}: {who} ({space})" */
  takenBy: string;
  rented: string;
  blocked: string;
}

/** The fields that say when and where; a change in any other asks nothing. */
const RELEVANT =
  /^(date|startTime|endTime|locationId|startsOn|from|endsOn|endMode|freq|interval|skipDates|(weekday|startTime|duration|slotLocation)\.\d)$/;
const SHOWN = 6;

const valueOf = (form: HTMLFormElement) => (name: string) => {
  const value = new FormData(form).get(name);
  return typeof value === "string" ? value.trim() : "";
};

export interface PlaceCheckProps {
  clubId: string;
  csrf: string;
  places: BookablePlaces;
  series: boolean;
  /** The club's local date. */
  today: string;
  timeZone: string;
  locale: string;
  texts: PlaceCheckTexts;
}

export function PlaceCheckPanel({
  clubId,
  csrf,
  places,
  series,
  today,
  timeZone,
  locale,
  texts,
}: PlaceCheckProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [summary, setSummary] = useState<PlaceSummary | null>(null);
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let asked = "";
    let abort: AbortController | undefined;
    const ask = async () => {
      const get = valueOf(form);
      const questions = series
        ? seriesQuestions(get, places, today)
        : activityQuestions(get, places);
      // What is being changed is not in its own way.
      const [activityId, seriesId] = [get("activityId"), get("seriesId")];
      const bodies = questions.map((question) =>
        JSON.stringify({
          ...question,
          ...(activityId ? { activityId } : {}),
          ...(seriesId ? { seriesId } : {}),
        }),
      );
      if (bodies.join() === asked) return;
      asked = bodies.join();
      abort?.abort();
      abort = new AbortController();
      const { signal } = abort;
      try {
        const answers = await Promise.all(
          bodies.map(async (body) => {
            const res = await fetch(`/api/v1/clubs/${clubId}/booking-checks`, {
              method: "POST",
              headers: {
                accept: "application/json",
                "content-type": "application/json",
                "x-csrf-token": csrf,
              },
              body,
              signal,
            });
            if (!res.ok) throw new Error(String(res.status));
            return (await res.json()) as PlaceAnswer;
          }),
        );
        setSummary(summaryOf(answers));
      } catch {
        // Without an answer nothing is said: saving tells what became of it.
        if (!signal.aborted) {
          asked = "";
          setSummary(null);
        }
      }
    };
    const changed = (event: Event) => {
      const { name } = event.target as HTMLInputElement;
      if (!RELEVANT.test(name)) return;
      clearTimeout(timer);
      timer = setTimeout(() => void ask(), 350);
    };
    void ask();
    form.addEventListener("input", changed);
    return () => {
      clearTimeout(timer);
      abort?.abort();
      form.removeEventListener("input", changed);
    };
  }, [clubId, csrf, places, series, today]);

  const choose = (s: PlaceSummary["suggestions"][number]) => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const place = form.elements.namedItem("locationId") as HTMLSelectElement;
    const { locationId } = placeChoice(place.value);
    const values = {
      locationId:
        places[locationId]?.wholeId === s.spaceId ? locationId : `${locationId}:${s.spaceId}`,
      date: s.date,
      startTime: s.startTime,
      endTime: s.endTime === "24:00" ? "00:00" : s.endTime,
    };
    for (const [name, value] of Object.entries(values)) {
      const field = form.elements.namedItem(name) as HTMLInputElement;
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
  };

  const clock = new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const day = new Intl.DateTimeFormat(locale, { timeZone, dateStyle: "medium" });
  return (
    <div ref={ref} className="space-y-2 text-sm empty:hidden" data-testid="place-check">
      <p role="status" className="font-medium empty:hidden" data-state={summary?.text}>
        {summary ? fill(texts[summary.text], { taken: summary.taken, count: summary.count }) : null}
      </p>
      {summary && summary.collisions.length > 0 ? (
        <ul className="space-y-1" data-testid="place-check-taken">
          {summary.collisions.slice(0, SHOWN).map((c, i) => {
            const [start, end] = [new Date(c.startsAt), new Date(c.endsAt)];
            const span = `${clock.format(start)}–${clock.format(end)}`;
            return (
              <li key={`${c.startsAt}-${i}`}>
                {fill(texts.takenBy, {
                  when: series ? `${day.format(start)} ${span}` : span,
                  who:
                    c.takenBy.groupName ??
                    (c.takenBy.kind === "none" ? texts.blocked : texts.rented),
                  space: c.spaceName,
                })}
              </li>
            );
          })}
          {summary.collisions.length > SHOWN ? <li>…</li> : null}
        </ul>
      ) : null}
      {summary && summary.suggestions.length > 0 ? (
        <div className="space-y-1" data-testid="place-check-suggestions">
          <p>{texts.suggestions}</p>
          <ul className="flex flex-wrap gap-2">
            {summary.suggestions.map((s) => (
              <li key={s.spaceId}>
                <button type="button" className={quietButtonClass} onClick={() => choose(s)}>
                  {fill(texts.suggestion, {
                    space: s.spaceName,
                    start: s.startTime,
                    end: s.endTime,
                  })}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
