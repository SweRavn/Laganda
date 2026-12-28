// SPDX-License-Identifier: AGPL-3.0-only
// A day of a bookable place on a phone (P3.15): one space at a time, what is
// taken and what is free in the order of the day. A space is taken when
// something has any of its units.
import { addDays, isoWeekday, localDate, localTime } from "@laganda/shared";

import type { BookingCalendar } from "../api/bookings.ts";

export type BookingItem = BookingCalendar["items"][number];
export type DayRow =
  | { kind: "free"; from: string; to: string }
  | { kind: "taken"; from: string; to: string; item: BookingItem };

export interface SpaceDay {
  /** Null: closed that day. */
  hours: { opens: string; closes: string } | null;
  rows: DayRow[];
}

/** Local times on the date; what goes on past midnight is cut at it. Null: another day. */
export function spanOnDay(
  item: { startsAt: string; endsAt: string },
  date: string,
  timeZone: string,
): { from: string; to: string } | null {
  const [start, end] = [new Date(item.startsAt), new Date(item.endsAt)];
  const [first, last] = [localDate(start, timeZone), localDate(end, timeZone)];
  if (first > date || last < date) return null;
  const from = first < date ? "00:00" : localTime(start, timeZone);
  const to = last > date ? "24:00" : localTime(end, timeZone);
  return to > from ? { from, to } : null;
}

export function spaceDay(calendar: BookingCalendar, date: string, spaceId: string): SpaceDay {
  const day = calendar.days.find((d) => d.date === date);
  const hours = day?.opens && day.closes ? { opens: day.opens, closes: day.closes } : null;
  const units = new Set(calendar.place.spaces.find((s) => s.id === spaceId)?.units ?? []);
  const taken = calendar.items
    .filter((i) => i.status === "confirmed" && i.space.units.some((u) => units.has(u)))
    .flatMap((item) => {
      const span = spanOnDay(item, date, calendar.timeZone);
      return span ? [{ kind: "taken" as const, ...span, item }] : [];
    })
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  if (!hours) return { hours, rows: taken };
  const rows: DayRow[] = [];
  let at = hours.opens;
  for (const row of taken) {
    const until = row.from < hours.closes ? row.from : hours.closes;
    if (until > at) rows.push({ kind: "free", from: at, to: until });
    rows.push(row);
    if (row.to > at) at = row.to;
  }
  if (at < hours.closes) rows.push({ kind: "free", from: at, to: hours.closes });
  return { hours, rows };
}

/** The Monday and the Sunday of a date's week, moved by whole weeks. */
export function weekOf(date: string, weeks = 0): { from: string; to: string } {
  const from = addDays(date, 1 - isoWeekday(date) + 7 * weeks);
  return { from, to: addDays(from, 6) };
}
