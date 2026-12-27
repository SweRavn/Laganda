// SPDX-License-Identifier: AGPL-3.0-only
// "My schedule" by day for the start screen (P1.4), and what in it waits for
// an answer (P3.34 part B): both from the list on the phone, without the network.

import { awaitsAnswer, localDate } from "@laganda/shared";
import { useState } from "react";

import type { ScheduleEntry } from "../api/queries.ts";

/** Entries by local date (each in its club's time zone), leaving out what has ended. */
export function scheduleDays(
  items: readonly ScheduleEntry[],
  person: string | null,
  now: number,
): { date: string; items: ScheduleEntry[] }[] {
  const days: { date: string; items: ScheduleEntry[] }[] = [];
  for (const item of items) {
    if (Date.parse(item.endsAt) < now) continue;
    if (person && !item.people.some((p) => p.id === person)) continue;
    const date = localDate(new Date(item.startsAt), item.club.timeZone);
    const day = days.at(-1);
    if (day?.date === date) day.items.push(item);
    else days.push({ date, items: [item] });
  }
  return days;
}

/**
 * The activities that wait for an answer, and showing only those. `shown` is
 * null while everything shows. What has been answered since the filter was
 * chosen stays in `shown` until it is left, so that nothing moves under the
 * finger; what begins to wait meanwhile is added. `viewer` is whose schedule
 * it is and `person` the chosen chip: when either changes the filter begins
 * again, or is left if nothing waits there.
 */
export function useWaitingForAnswer(
  items: readonly ScheduleEntry[],
  viewer: string,
  person: string | null,
  now: number,
): { count: number; shown: ReadonlySet<string> | null; toggle: () => void } {
  const [filter, setFilter] = useState<{ of: string; shown: ReadonlySet<string> } | null>(null);
  const waiting = items.filter((e) => awaitsAnswer(e, now, person)).map((e) => e.activityId);
  const of = `${viewer} ${person ?? ""}`;
  const start = () => (waiting.length > 0 ? { of, shown: new Set(waiting) } : null);
  // Set while rendering, so that no list with the wrong rows is ever drawn.
  if (filter && filter.of !== of) setFilter(start());
  else if (filter && waiting.some((id) => !filter.shown.has(id)))
    setFilter({ of, shown: new Set([...filter.shown, ...waiting]) });
  return {
    count: waiting.length,
    shown: filter?.shown ?? null,
    toggle: () => setFilter(filter ? null : start()),
  };
}
