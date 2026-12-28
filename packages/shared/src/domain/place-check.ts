// SPDX-License-Identifier: AGPL-3.0-only
// What the activity and series forms ask about their place while they are
// filled in (P3.15 part C): the times that are written, and what the answers
// mean together. For the web's browser code and the app; no imports.

/** The places that can be booked, by location: the space that is all of it, and the parts. */
export interface BookablePlace {
  /** Null: the club has not named all of the place; then it cannot be checked. */
  wholeId: string | null;
}
export type BookablePlaces = Record<string, BookablePlace>;

/** The choice of a place in a form: its ID, or `<place>:<space>` for a part of it. */
export function placeChoice(value: string): { locationId: string; spaceId: string | null } {
  const [locationId = "", spaceId = ""] = value.split(":");
  return { locationId, spaceId: spaceId || null };
}

export interface PlaceQuestion {
  spaceId: string;
  date: string;
  startTime: string;
  endTime: string;
  dates?: string[];
}
interface Collision {
  startsAt: string;
  endsAt: string;
  spaceName: string;
  takenBy: { kind: string; groupName: string | null };
}
export interface PlaceAnswer {
  problem: string | null;
  direct: boolean;
  times: { startsAt: string; free: boolean; collisions: Collision[] }[];
  suggestions: {
    spaceId: string;
    spaceName: string;
    date: string;
    startTime: string;
    endTime: string;
  }[];
}

/** At most this many dates of a series are asked about (BOOKING_LIMITS.times). */
const DATES = 60;
const DAY_MS = 86_400_000;
type Get = (name: string) => string;

const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const isTime = (value: string) => /^\d{2}:\d{2}$/.test(value);
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;

const spaceOf = (value: string, places: BookablePlaces): string | null => {
  const { locationId, spaceId } = placeChoice(value);
  const place = places[locationId];
  return place ? (spaceId ?? place.wholeId) : null;
};

/** An activity's time; nothing until it is written, and nothing over midnight. */
export function activityQuestions(get: Get, places: BookablePlaces): PlaceQuestion[] {
  const [date, startTime, end] = [get("date"), get("startTime"), get("endTime")];
  const spaceId = spaceOf(get("locationId"), places);
  const endTime = end === "00:00" ? "24:00" : end;
  if (!spaceId || !isDate(date) || !isTime(startTime) || !isTime(endTime) || endTime <= startTime) {
    return [];
  }
  return [{ spaceId, date, startTime, endTime }];
}

/** A weekly series: a question per weekday, with its dates. Other rules are answered when saved. */
export function seriesQuestions(get: Get, places: BookablePlaces, today: string): PlaceQuestion[] {
  if ((get("freq") || "weekly") !== "weekly") return [];
  const startsOn = get("startsOn") || get("from") || today;
  const first = startsOn > today ? startsOn : today;
  const interval = Number(get("interval") || "1");
  if (!isDate(first) || !Number.isInteger(interval) || interval < 1) return [];
  const endsOn = get("endMode") !== "never" && isDate(get("endsOn")) ? get("endsOn") : null;
  const last = endsOn ?? addDays(first, 7 * DATES);
  const skipped = new Set(get("skipDates").split(/[\s,;]+/));
  const questions: PlaceQuestion[] = [];
  for (let n = 0; n < 7; n++) {
    const weekday = Number(get(`weekday.${n}`));
    const startTime = get(`startTime.${n}`);
    const spaceId = spaceOf(get(`slotLocation.${n}`) || get("locationId"), places);
    if (!weekday || !isTime(startTime) || !spaceId) continue;
    const [h, m] = startTime.split(":").map(Number) as [number, number];
    const end = h * 60 + m + Number(get(`duration.${n}`) || "90");
    if (!(end > h * 60 + m) || end > 24 * 60) continue;
    const endTime = `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
    const dates: string[] = [];
    for (
      let date = addDays(first, (weekday - weekdayOf(first) + 7) % 7);
      date <= last && dates.length < DATES;
      date = addDays(date, 7 * interval)
    ) {
      if (!skipped.has(date)) dates.push(date);
    }
    if (dates.length > 0) questions.push({ spaceId, date: dates[0]!, startTime, endTime, dates });
  }
  return questions;
}

export interface PlaceSummary {
  text: "direct" | "ask" | "taken" | "someTaken" | "rules";
  count: number;
  taken: number;
  collisions: Collision[];
  /** Only for one time: another place or time to tap. */
  suggestions: PlaceAnswer["suggestions"];
}

/** What the answers say together; null: nothing worth saying (a time that has passed). */
export function summaryOf(answers: readonly PlaceAnswer[]): PlaceSummary | null {
  if (answers.length === 0 || answers.some((a) => a.problem === "booking_past")) return null;
  const times = answers.flatMap((a) => a.times);
  const busy = times.filter((t) => !t.free);
  return {
    text:
      busy.length > 0
        ? times.length > 1
          ? "someTaken"
          : "taken"
        : answers.some((a) => a.problem !== null)
          ? "rules"
          : answers.every((a) => a.direct)
            ? "direct"
            : "ask",
    count: times.length,
    taken: busy.length,
    collisions: busy.flatMap((t) => t.collisions),
    suggestions: times.length === 1 ? answers[0]!.suggestions : [],
  };
}

/** Puts values into a translated text: "{taken} av {count}". */
export const fill = (text: string, values: Record<string, string | number>): string =>
  text.replace(/\{(\w+)\}/g, (all, name: string) => String(values[name] ?? all));
