// SPDX-License-Identifier: AGPL-3.0-only
// Reading somebody else's calendar (RFC 5545), for the matches of a team
// (P3.43 part A, ADR 0105). Only what a match needs is read: title, time,
// place, point and a link; nothing else leaves this file. The writer of our
// own calendars is packages/shared/src/calendar/ical.ts.
//
// The text comes from outside. It becomes plain text of a limited length, a
// link only to the host the calendar came from, and an entry that is not
// understood is told apart with a reason, never guessed at:
// - repeats:        a rule for repeating (matches are entries of their own);
// - no_time:        a whole day, or no end: the time is not set yet;
// - not_understood: a time or a time zone that means nothing, no title.
// An entry that the calendar itself calls cancelled is left out as if it were
// gone.

import { zonedTime } from "@laganda/shared";

export const CALENDAR_LIMITS = {
  bytes: 1024 * 1024,
  entries: 500,
  title: 250,
  place: 200,
  uid: 1000,
  link: 500,
} as const;

/** The whole calendar is refused. */
export type CalendarProblem = "not_a_calendar" | "too_many_entries";

export class CalendarReadError extends Error {
  readonly code: CalendarProblem;
  constructor(code: CalendarProblem) {
    super(code);
    this.name = "CalendarReadError";
    this.code = code;
  }
}

export interface CalendarEntry {
  uid: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  place: string | null;
  latitude: number | null;
  longitude: number | null;
  /** https, and on the calendar's own host. */
  link: string | null;
}

export type SkippedReason = "repeats" | "no_time" | "not_understood";

export interface SkippedEntry {
  reason: SkippedReason;
  uid: string | null;
  title: string | null;
}

export interface ReadCalendar {
  entries: CalendarEntry[];
  skipped: SkippedEntry[];
}

export interface ReadOptions {
  /** The calendar's own address: links are kept only to its host, and never to itself. */
  address: string;
  /** For times that name no zone. */
  timeZone: string;
}

interface Property {
  name: string;
  params: ReadonlyMap<string, string>;
  value: string;
}

/** Lines longer than this end there: no text is kept that is as long. */
const LINE_MAX = 20_000;

/** Folded lines put together (RFC 5545, 3.1); also with bare line feeds. */
function unfold(text: string): string[] {
  const lines: string[] = [];
  for (const raw of text.split(/\r\n|\n|\r/)) {
    const last = lines.length - 1;
    if ((raw.startsWith(" ") || raw.startsWith("\t")) && last >= 0) {
      if (lines[last]!.length < LINE_MAX) lines[last] += raw.slice(1);
    } else if (raw !== "") lines.push(raw);
  }
  return lines;
}

/** `NAME;PARAM="a:b";OTHER=c:value`; a colon or a semicolon in quotes belongs to the parameter. */
function parseLine(line: string): Property | null {
  let quoted = false;
  let end = -1;
  const cuts: number[] = [];
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && c === ";") cuts.push(i);
    else if (!quoted && c === ":") {
      end = i;
      break;
    }
  }
  if (end < 0) return null;
  const parts = [...cuts, end].map((cut, i) => line.slice(i === 0 ? 0 : cuts[i - 1]! + 1, cut));
  const params = new Map<string, string>();
  for (const part of parts.slice(1)) {
    const eq = part.indexOf("=");
    if (eq > 0) {
      params.set(part.slice(0, eq).trim().toUpperCase(), part.slice(eq + 1).replace(/^"|"$/g, ""));
    }
  }
  // "group.NAME" is allowed in the related vCard; harmless here.
  return { name: parts[0]!.trim().toUpperCase(), params, value: line.slice(end + 1) };
}

/** `\n`, `\,`, `\;` and `\\` (RFC 5545, 3.3.11). */
const unescape = (value: string) =>
  value.replace(/\\([nN,;\\])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));

/** One line of plain text: no tags, no control or direction characters, no more than `max`. */
export function plainText(value: string, max: number): string | null {
  const text = value
    .replace(/<[^<>]{0,500}>/g, " ")
    // eslint-disable-next-line no-control-regex -- they are what is taken away
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text === "") return null;
  return [...text].slice(0, max).join("").trim();
}

// --- Times -------------------------------------------------------------------

/** Names that some systems write instead of the IANA ones. */
const OTHER_ZONE_NAMES: Record<string, string> = {
  "W. Europe Standard Time": "Europe/Berlin",
  "Central Europe Standard Time": "Europe/Budapest",
  "Central European Standard Time": "Europe/Warsaw",
  "Romance Standard Time": "Europe/Paris",
  "FLE Standard Time": "Europe/Helsinki",
  "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Atlantic/Reykjavik",
};

const isZone = (name: string) => {
  try {
    return Boolean(new Intl.DateTimeFormat("en", { timeZone: name }));
  } catch {
    return false;
  }
};

function zoneOf(tzid: string): string | null {
  if (tzid === "UTC" || tzid === "GMT") return "UTC";
  const known = OTHER_ZONE_NAMES[tzid];
  if (known) return known;
  // Some write a path before the name: "/example.org/Tzfile/Europe/Oslo".
  const parts = tzid.split("/");
  const names = [parts.slice(-2).join("/"), parts.slice(-3).join("/")];
  return names.find((name) => name.includes("/") && isZone(name)) ?? null;
}

type Moment = { kind: "time"; at: Date } | { kind: "day" } | null;

/** `20260214T130000Z`, with TZID, or without a zone (the caller's); whole minutes. */
function moment(property: Property, timeZone: string): Moment {
  const value = property.value.trim();
  if (/^\d{8}$/.test(value)) return { kind: "day" };
  const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)?(Z)?$/.exec(value);
  if (!m) return null;
  const [, y, mo, d, h, mi, , utc] = m as unknown as [string, ...string[]];
  const date = `${y}-${mo}-${d}`;
  // A date that is not one (31 February) would roll over to the next month.
  const day = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date) return null;
  if (Number(h) > 23 || Number(mi) > 59) return null;
  const tzid = property.params.get("TZID");
  const zone = utc ? "UTC" : tzid ? zoneOf(tzid) : timeZone;
  if (!zone) return null;
  // Null: an hour that the spring change skips.
  const at =
    zone === "UTC" ? new Date(`${date}T${h}:${mi}:00Z`) : zonedTime(date, `${h}:${mi}`, zone);
  return at ? { kind: "time", at } : null;
}

/** `PT1H30M`, `P1DT2H`, `P2W` in milliseconds; null when it is none. */
function durationMs(value: string): number | null {
  const m =
    /^\+?P(?:(\d{1,3})W|(?:(\d{1,3})D)?(?:T(?:(\d{1,4})H)?(?:(\d{1,5})M)?(?:(\d{1,6})S)?)?)$/.exec(
      value.trim(),
    );
  if (!m) return null;
  const [w, d, h, mi, s] = m.slice(1).map((n) => Number(n ?? 0)) as [
    number,
    number,
    number,
    number,
    number,
  ];
  return ((w * 7 + d) * 86_400 + h * 3600 + mi * 60 + s) * 1000;
}

/** A match longer than this is a mistake, or a whole cup in one entry. */
const LONGEST_MS = 24 * 3_600_000;

// --- The entry -----------------------------------------------------------------

function pointOf(value: string | undefined): { latitude: number; longitude: number } | null {
  const m = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*[;,]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(
    (value ?? "").replace(/\\/g, ""),
  );
  if (!m) return null;
  const latitude = Number(m[1]);
  const longitude = Number(m[2]);
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  // 0;0 is what a system writes when it does not know.
  return latitude === 0 && longitude === 0 ? null : { latitude, longitude };
}

/** The first of these that is an https address on the calendar's host, and not the calendar. */
function linkOf(candidates: readonly string[], own: URL): string | null {
  for (const candidate of candidates) {
    let url: URL;
    try {
      url = new URL(candidate.trim());
    } catch {
      continue;
    }
    if (url.protocol !== "https:" || url.hostname !== own.hostname) continue;
    if (url.username || url.password || url.port !== own.port) continue;
    if (url.pathname === own.pathname && url.search === own.search) continue;
    const link = url.toString();
    if (link.length <= CALENDAR_LIMITS.link) return link;
  }
  return null;
}

const wholeMinute = (at: Date): Date => new Date(Math.floor(at.getTime() / 60_000) * 60_000);

function entryOf(
  properties: readonly Property[],
  options: ReadOptions,
  own: URL,
): CalendarEntry | SkippedEntry | null {
  const first = (name: string) => properties.find((p) => p.name === name);
  if (first("STATUS")?.value.trim().toUpperCase() === "CANCELLED") return null;
  const title = plainText(unescape(first("SUMMARY")?.value ?? ""), CALENDAR_LIMITS.title);
  const uid = plainText(unescape(first("UID")?.value ?? ""), CALENDAR_LIMITS.uid);
  const skip = (reason: SkippedReason): SkippedEntry => ({ reason, uid, title });
  if (properties.some((p) => ["RRULE", "RDATE", "RECURRENCE-ID", "EXRULE"].includes(p.name))) {
    return skip("repeats");
  }
  const start = first("DTSTART");
  if (!start || !title) return skip("not_understood");
  const from = moment(start, options.timeZone);
  if (!from) return skip("not_understood");
  if (from.kind === "day") return skip("no_time");
  const until = first("DTEND");
  const lasts = first("DURATION");
  let endsAt: Date;
  if (until) {
    const to = moment(until, options.timeZone);
    if (!to) return skip("not_understood");
    if (to.kind === "day") return skip("no_time");
    endsAt = to.at;
  } else if (lasts) {
    const ms = durationMs(lasts.value);
    if (ms === null) return skip("not_understood");
    endsAt = new Date(from.at.getTime() + ms);
  } else return skip("no_time");
  // Whole minutes, as the forms have them: a match is never "changed" by seconds.
  const startsAt = wholeMinute(from.at);
  endsAt = wholeMinute(endsAt);
  const length = endsAt.getTime() - startsAt.getTime();
  if (length === 0) return skip("no_time");
  if (length < 0 || length > LONGEST_MS) return skip("not_understood");

  const link = linkOf(
    [
      first("URL")?.value ?? "",
      // Only the link is read out of the text; the text itself is never kept.
      ...(unescape(first("DESCRIPTION")?.value ?? "").match(/https:\/\/[^\s<>"')\]]+/g) ?? []),
    ],
    own,
  );
  const point = pointOf(first("GEO")?.value);
  // Without a UID the match's page says which one it is.
  const identity = uid ?? link;
  if (!identity) return skip("not_understood");
  return {
    uid: identity,
    title,
    startsAt,
    endsAt,
    place: plainText(unescape(first("LOCATION")?.value ?? ""), CALENDAR_LIMITS.place),
    latitude: point?.latitude ?? null,
    longitude: point?.longitude ?? null,
    link,
  };
}

/**
 * The entries of a calendar. Throws CalendarReadError for a text that is no
 * calendar, or for one with too many entries. A calendar without entries is
 * one: what that means is the caller's to say.
 */
export function readCalendar(text: string, options: ReadOptions): ReadCalendar {
  const lines = unfold(text.replace(/^\ufeff/, ""));
  if (lines[0]?.trim().toUpperCase() !== "BEGIN:VCALENDAR") {
    throw new CalendarReadError("not_a_calendar");
  }
  const own = new URL(options.address);
  const found = new Map<string, CalendarEntry>();
  const skipped: SkippedEntry[] = [];
  // Only what is directly in an event: alarms and time zones have dates of their own.
  const inside: string[] = [];
  let event: Property[] | null = null;
  let count = 0;
  let ended = false;
  for (const line of lines) {
    const begin = /^BEGIN:(.+)$/i.exec(line)?.[1]?.trim().toUpperCase();
    const end = /^END:(.+)$/i.exec(line)?.[1]?.trim().toUpperCase();
    if (begin) {
      inside.push(begin);
      if (begin === "VEVENT") {
        count += 1;
        if (count > CALENDAR_LIMITS.entries) throw new CalendarReadError("too_many_entries");
        event = [];
      }
      continue;
    }
    if (end) {
      if (inside.pop() !== end) throw new CalendarReadError("not_a_calendar");
      if (end === "VCALENDAR") ended = true;
      if (end === "VEVENT" && event) {
        const entry = entryOf(event, options, own);
        if (entry && "reason" in entry) skipped.push(entry);
        // The same match twice: the last one written is the newest.
        else if (entry) found.set(entry.uid, entry);
        event = null;
      }
      continue;
    }
    if (event && inside.at(-1) === "VEVENT") {
      const property = parseLine(line);
      if (property) event.push(property);
    }
  }
  // Cut off on the way: what is missing at the end would look like matches gone.
  if (!ended || inside.length > 0) throw new CalendarReadError("not_a_calendar");
  return { entries: [...found.values()], skipped };
}
