// SPDX-License-Identifier: AGPL-3.0-only
// From the entries of a calendar to a team's matches (P3.43 part A, ADR
// 0105), without a database: who plays, home or away, which of the club's
// places it is, and which match that a leader typed in it may be.

import { createHash } from "node:crypto";

import type { CalendarEntry } from "@laganda/server-kit/calendar-reader";
import { type HomeAway, localDate, MATCH_CALENDAR_LIMITS } from "@laganda/shared";

/** Names compared without regard to case and spaces. */
export const sameName = (name: string) => name.toLowerCase().replace(/\s+/g, " ").trim();

const BETWEEN = /\s+(?:[-–—]|vs?\.?)\s+/gi;
/** Every way to read a title as two teams: a name may hold a dash of its own. */
export function sides(title: string): { home: string; away: string }[] {
  return [...title.matchAll(BETWEEN)].flatMap((m) => {
    const home = title.slice(0, m.index).trim();
    const away = title.slice(m.index + m[0].length).trim();
    const fits = (name: string) => name !== "" && name.length <= MATCH_CALENDAR_LIMITS.teamName;
    return fits(home) && fits(away) ? [{ home, away }] : [];
  });
}

/** The names in the calendar, in most matches first: a team's own is in all of them. */
export function teamNames(entries: readonly Pick<CalendarEntry, "title">[]): string[] {
  const count = new Map<string, { name: string; n: number }>();
  for (const { title } of entries) {
    const here = new Map(
      sides(title).flatMap(({ home, away }) => [home, away].map((n) => [sameName(n), n] as const)),
    );
    for (const [key, name] of here) {
      count.set(key, { name: count.get(key)?.name ?? name, n: (count.get(key)?.n ?? 0) + 1 });
    }
  }
  return [...count.values()].sort((a, b) => b.n - a.n).map((c) => c.name);
}

/** The team's name if one is in more matches than any other. */
export function guessTeam(entries: readonly Pick<CalendarEntry, "title">[]): string | null {
  const names = teamNames(entries);
  const n = (name: string | undefined) =>
    name === undefined ? 0 : entries.filter((e) => versus(e.title, name) !== null).length;
  return n(names[0]) > n(names[1]) ? names[0]! : null;
}

/** The two teams of a title, when one of them is `team`. */
export function versus(
  title: string,
  team: string,
): { home: string; away: string; homeAway: HomeAway; opponent: string } | null {
  const own = sameName(team);
  for (const { home, away } of sides(title)) {
    if (sameName(home) === own) return { home, away, homeAway: "home", opponent: away };
    if (sameName(away) === own) return { home, away, homeAway: "away", opponent: home };
  }
  return null;
}

export interface TeamMatch {
  /** The entry's identity, as it is stored. */
  key: string;
  link: string | null;
  home: string;
  away: string;
  startsAt: Date;
  endsAt: Date;
  place: string | null;
  latitude: number | null;
  longitude: number | null;
}

export const entryKey = (uid: string) => createHash("sha256").update(uid).digest("hex");

export function teamMatch(entry: CalendarEntry, team: string): TeamMatch | null {
  const teams = versus(entry.title, team);
  if (!teams) return null;
  return {
    key: entryKey(entry.uid),
    link: entry.link,
    home: teams.home,
    away: teams.away,
    startsAt: entry.startsAt,
    endsAt: entry.endsAt,
    place: entry.place,
    latitude: entry.latitude,
    longitude: entry.longitude,
  };
}

export const homeAwayOf = (match: Pick<TeamMatch, "home">, team: string): HomeAway =>
  sameName(match.home) === sameName(team) ? "home" : "away";
export const opponentOf = (match: Pick<TeamMatch, "home" | "away">, team: string): string =>
  homeAwayOf(match, team) === "home" ? match.away : match.home;
/** What a new activity is called: at most as long as a title may be. */
export const titleOf = (match: Pick<TeamMatch, "home" | "away">): string =>
  [...`${match.home} – ${match.away}`].slice(0, 120).join("").trim();

// --- Places --------------------------------------------------------------------

/** As near as this it is the same hall (a pin is set by hand, on both sides). */
const SAME_PLACE_METRES = 150;

function metresBetween(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const rad = Math.PI / 180;
  const x = (b.longitude - a.longitude) * rad * Math.cos(((a.latitude + b.latitude) / 2) * rad);
  const y = (b.latitude - a.latitude) * rad;
  return Math.hypot(x, y) * 6_371_000;
}

export interface KnownPlace {
  id: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
}

/** The club's own place: by its name, or by a part of "Court A, Example Arena", or by the point. */
export function placeAmong(
  match: Pick<TeamMatch, "place" | "latitude" | "longitude">,
  places: readonly KnownPlace[],
): KnownPlace | null {
  if (match.place !== null) {
    const parts = [match.place, ...match.place.split(",")].map(sameName);
    for (const part of parts) {
      const found = places.find((p) => sameName(p.name) === part);
      if (found) return found;
    }
  }
  if (match.latitude === null || match.longitude === null) return null;
  const at = { latitude: match.latitude, longitude: match.longitude };
  const near = places
    .flatMap((p) =>
      p.latitude === null || p.longitude === null
        ? []
        : [{ p, m: metresBetween(at, { latitude: p.latitude, longitude: p.longitude }) }],
    )
    .filter(({ m }) => m <= SAME_PLACE_METRES)
    .sort((a, b) => a.m - b.m);
  return near[0]?.p ?? null;
}

// --- Matches typed in before ---------------------------------------------------------

export interface OwnMatch {
  id: string;
  title: string;
  startsAt: Date;
  opponent: string | null;
}

/** On a day with several matches a time this close is the same one. */
const SAME_TIME_MS = 90 * 60_000;

const mentions = (own: OwnMatch, opponent: string) => {
  const name = sameName(opponent);
  const text = sameName(`${own.opponent ?? ""} ${own.title}`);
  return text.includes(name) || (own.opponent !== null && name.includes(sameName(own.opponent)));
};

/**
 * Which of the team's own matches are the calendar's: the same local day, and
 * on a day with several of either the same opponent or nearly the same time.
 * Each is used once.
 */
export function sameMatches(
  matches: readonly TeamMatch[],
  own: readonly OwnMatch[],
  team: string,
  timeZone: string,
): Map<string, OwnMatch> {
  const byDay = <T extends { startsAt: Date }>(list: readonly T[]) => {
    const days = new Map<string, T[]>();
    for (const m of list) {
      const day = localDate(m.startsAt, timeZone);
      days.set(day, [...(days.get(day) ?? []), m]);
    }
    return days;
  };
  const ownDays = byDay(own);
  const found = new Map<string, OwnMatch>();
  for (const [day, theirs] of byDay(matches)) {
    const ours = ownDays.get(day) ?? [];
    const alone = theirs.length === 1 && ours.length === 1;
    const pairs = theirs
      .flatMap((match) =>
        ours.map((o) => ({
          match,
          own: o,
          named: mentions(o, opponentOf(match, team)),
          apart: Math.abs(o.startsAt.getTime() - match.startsAt.getTime()),
        })),
      )
      .filter((p) => alone || p.named || p.apart <= SAME_TIME_MS)
      .sort((a, b) => Number(b.named) - Number(a.named) || a.apart - b.apart);
    const used = new Set<string>();
    for (const p of pairs) {
      if (found.has(p.match.key) || used.has(p.own.id)) continue;
      found.set(p.match.key, p.own);
      used.add(p.own.id);
    }
  }
  return found;
}
