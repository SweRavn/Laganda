// SPDX-License-Identifier: AGPL-3.0-only
// Dates and times in a given time zone (the club's for club data). One style
// each (P3.33): a date is "27 dec. 2026", with the weekday ("full") where
// something happens, a time is hours and minutes; the reader's language
// decides how they look. The zone is named, and the viewer's own time added,
// only when their zone differs (docs/architecture.md, "Locale"). Pure:
// renders the same on the server and in the browser.

import type { ReactNode } from "react";

export interface DateTimeFormatOptions {
  locale: string;
  timeZone: string;
  dateStyle?: "full" | "medium";
  timeStyle?: "short";
}

export function formatDateTime(value: Date | string, options: DateTimeFormatOptions): string {
  const { locale, timeZone, dateStyle, timeStyle } = options;
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    ...(dateStyle ? { dateStyle } : {}),
    ...(timeStyle ? { timeStyle } : {}),
    ...(!dateStyle && !timeStyle ? { dateStyle: "medium", timeStyle: "short" } : {}),
    // The clock has 24 hours in every language (English would say "4:30 PM").
    ...(timeStyle || !dateStyle ? { hourCycle: "h23" } : {}),
  }).format(typeof value === "string" ? new Date(value) : value);
}

/** A day in a list or a calendar, where the year is known: "sön 27 dec.". */
export function formatDay(
  value: Date | string,
  { locale, timeZone }: Pick<DateTimeFormatOptions, "locale" | "timeZone">,
): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(typeof value === "string" ? new Date(value) : value);
}

/** The zone's short name at that moment, e.g. "CET" or "GMT+1". */
export function zoneName(value: Date | string, locale: string, timeZone: string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return (
    new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: "short" })
      .formatToParts(date)
      .find((part) => part.type === "timeZoneName")?.value ?? timeZone
  );
}

/** True if both zones show the same wall-clock time at that moment. */
export function sameOffset(value: Date | string, a: string, b: string): boolean {
  if (a === b) return true;
  const date = typeof value === "string" ? new Date(value) : value;
  const at = (timeZone: string) =>
    new Intl.DateTimeFormat("en", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  return at(a) === at(b);
}

export interface DateTimeProps extends DateTimeFormatOptions {
  value: Date | string;
  /** The viewer's zone; its time is added, and both zones named, when it differs from `timeZone`. */
  viewerTimeZone?: string | null;
  /** Renders the viewer's time, e.g. "14:00 for you (EST)". */
  renderViewerTime?: (time: string, zone: string) => ReactNode;
}

export function DateTime({ value, viewerTimeZone, renderViewerTime, ...options }: DateTimeProps) {
  const iso = (typeof value === "string" ? new Date(value) : value).toISOString();
  const showViewer =
    viewerTimeZone && renderViewerTime && !sameOffset(value, options.timeZone, viewerTimeZone);
  return (
    <span data-time-zone={options.timeZone}>
      <time dateTime={iso}>
        {formatDateTime(value, options)}
        {showViewer ? ` ${zoneName(value, options.locale, options.timeZone)}` : null}
      </time>
      {showViewer ? (
        <span className="ml-1 text-muted" data-viewer-time-zone={viewerTimeZone}>
          {renderViewerTime(
            formatDateTime(value, { ...options, timeZone: viewerTimeZone }),
            zoneName(value, options.locale, viewerTimeZone),
          )}
        </span>
      ) : null}
    </span>
  );
}
