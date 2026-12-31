// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Asked for when a suggested time changes (match-move-check.tsx). One's own
// team's calendar only; nothing is stored, and the form can always be sent.
import type { MatchMoveTimesCheck } from "@laganda/shared";
import { fill } from "@laganda/shared/place-check";
import { zonedTime } from "@laganda/shared/zoned-time";
import { useEffect, useRef, useState } from "react";

export interface MatchMoveCheckProps {
  /** Which suggestion: `date.<row>` and `startTime.<row>` in the form. */
  row: number;
  activityId: string;
  csrf: string;
  timeZone: string;
  locale: string;
  texts: { already: string; nothing: string; timed: string; allDay: string };
}
type Items = MatchMoveTimesCheck["items"][number]["inTheWay"];

export function MatchMoveCheckPanel({
  row,
  activityId,
  csrf,
  timeZone,
  locale,
  texts,
}: MatchMoveCheckProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [items, setItems] = useState<Items | null>(null);
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abort: AbortController | undefined;
    let asked: string | null = null;
    const names = [`date.${row}`, `startTime.${row}`];
    const ask = async () => {
      const [date = "", clock = ""] = names.map((name) => {
        const field = form.elements.namedItem(name);
        return field instanceof HTMLInputElement ? field.value : "";
      });
      // A year that is still being typed is no year yet.
      const at =
        /^2\d{3}-\d{2}-\d{2}$/.test(date) && clock ? zonedTime(date, clock, timeZone) : null;
      const startsAt = at?.toISOString() ?? null;
      if (startsAt === asked) return;
      asked = startsAt;
      abort?.abort();
      if (!startsAt) return setItems(null);
      abort = new AbortController();
      const { signal } = abort;
      try {
        const res = await fetch(`/api/v1/activities/${activityId}/move/check`, {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
            "x-csrf-token": csrf,
          },
          body: JSON.stringify({ times: [{ startsAt }] }),
          signal,
        });
        if (!res.ok) throw new Error(String(res.status));
        setItems(((await res.json()) as MatchMoveTimesCheck).items[0]?.inTheWay ?? null);
      } catch {
        if (signal.aborted) return;
        // Without an answer nothing is said.
        asked = null;
        setItems(null);
      }
    };
    const changed = (event: Event) => {
      if (!names.includes((event.target as HTMLInputElement).name)) return;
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
  }, [row, activityId, csrf, timeZone]);

  const clock = new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return (
    <div ref={ref} role="status" className="text-sm empty:hidden" data-testid="in-the-way-live">
      {items === null ? null : items.length === 0 ? (
        <p className="text-muted">{texts.nothing}</p>
      ) : (
        <>
          <p>{texts.already}</p>
          <ul className="list-disc ps-5">
            {items.map((a) => (
              <li key={a.activityId}>
                {fill(a.allDay ? texts.allDay : texts.timed, {
                  title: a.title,
                  span: `${clock.format(new Date(a.startsAt))}–${clock.format(new Date(a.endsAt))}`,
                })}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
