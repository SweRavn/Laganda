// SPDX-License-Identifier: AGPL-3.0-only
// The form that asks other teams for another match time (P3.42 part D): what
// it holds, as the API takes it. The page and its route read the same fields:
// `date.<n>`, `startTime.<n>` in the club's zone, `team` (a ticked team),
// `link.<n>` (what a team outside is called), `reason`, `words`, and how many
// rows there are (`timerows`, `linkrows`).

import {
  type AskMatchMoveInput,
  isUuid,
  MATCH_MOVE_LIMITS,
  MATCH_MOVE_REASONS,
  zonedTime,
} from "@laganda/shared";

import type { InvalidForm } from "./form-action.ts";

/** Its name: of the draft it leaves, and of its fields' errors. */
export const ASK_FORM = "match-move-ask";

/** What a form or its draft answers for a field. */
export interface Fields {
  get(name: string): string;
  all(name: string): readonly string[];
}
export const fieldsOf = (form: FormData): Fields => ({
  get: (name) => {
    const value = form.get(name);
    return typeof value === "string" ? value.trim() : "";
  },
  all: (name) => form.getAll(name).filter((v) => typeof v === "string"),
});
export const fieldsOfDraft = (draft: ReadonlyMap<string, readonly string[]> | null): Fields => ({
  get: (name) => draft?.get(name)?.[0]?.trim() ?? "",
  all: (name) => draft?.get(name) ?? [],
});

/** A ticked team: its club, its group and what the page calls it, in one value. */
export interface ChosenTeam {
  clubId: string;
  groupId: string;
  label: string;
}
export const teamValue = (t: ChosenTeam) => `${t.clubId}:${t.groupId}:${t.label}`;
export function chosenTeams(fields: Fields): ChosenTeam[] {
  const teams = fields.all("team").flatMap((value) => {
    const [, clubId = "", groupId = "", label = ""] =
      /^([^:]*):([^:]*):([\s\S]*)$/.exec(value) ?? [];
    return isUuid(clubId) && isUuid(groupId) ? [{ clubId, groupId, label }] : [];
  });
  return teams.filter((t, i) => teams.findIndex((x) => x.groupId === t.groupId) === i);
}

/** The rows of a list: as many as were asked for, never more than the API takes. */
export function rowsOf(fields: Fields, name: "timerows" | "linkrows", first: number): number {
  const max = name === "timerows" ? MATCH_MOVE_LIMITS.times : MATCH_MOVE_LIMITS.teams;
  const rows = Number(fields.get(name) || first);
  return Number.isInteger(rows) ? Math.min(Math.max(rows, first), max) : first;
}

/** Row by row the start as an instant: null when the row is empty, "invalid" when it is no time. */
export function startsOf(fields: Fields, timeZone: string): (string | null)[] {
  return Array.from({ length: MATCH_MOVE_LIMITS.times }, (_, i) => {
    const [date, clock] = [fields.get(`date.${i}`), fields.get(`startTime.${i}`)];
    if (!date && !clock) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(clock)) return "invalid";
    try {
      return zonedTime(date, clock, timeZone)?.toISOString() ?? "invalid";
    } catch {
      return "invalid";
    }
  });
}

export function askOf(fields: Fields, timeZone: string): AskMatchMoveInput | InvalidForm {
  const starts = startsOf(fields, timeZone);
  const wrong: Record<string, string> = {};
  for (const [i, start] of starts.entries()) {
    if (start === "invalid") {
      if (!fields.get(`date.${i}`)) wrong[`date.${i}`] = "required";
      else if (!fields.get(`startTime.${i}`)) wrong[`startTime.${i}`] = "required";
      else wrong[`startTime.${i}`] = "invalid_time";
    } else if (start && starts.indexOf(start) < i) {
      wrong[`date.${i}`] = "match_move_same_time";
    }
  }
  const times = starts.flatMap((s) => (s ? [{ startsAt: s }] : []));
  if (times.length === 0) wrong["date.0"] = "required";
  const teams = chosenTeams(fields).map(({ clubId, groupId }) => ({ clubId, groupId }));
  const links = Array.from({ length: MATCH_MOVE_LIMITS.teams }, (_, i) => fields.get(`link.${i}`))
    .filter((name) => name !== "")
    .map((name) => ({ name }));
  const asked = teams.length + links.length;
  if (asked === 0) wrong["q"] = "match_move_no_team";
  if (asked > MATCH_MOVE_LIMITS.teams) wrong["q"] = "match_move_many_teams";
  const reason = MATCH_MOVE_REASONS.find((r) => r === fields.get("reason"));
  if (!reason) wrong["reason"] = "required";
  if (!reason || Object.keys(wrong).length > 0) return { invalid: "invalid_input", fields: wrong };
  return { times, reason, words: fields.get("words") || null, teams, links };
}

/** The cookie with the links made just now, by the question to each team. */
export function linksOf(cookie: string | undefined): Record<string, string> {
  try {
    const links: unknown = JSON.parse(cookie ?? "{}");
    if (typeof links !== "object" || links === null) return {};
    return Object.fromEntries(
      Object.entries(links).filter(
        (entry): entry is [string, string] => isUuid(entry[0]) && typeof entry[1] === "string",
      ),
    );
  } catch {
    return {};
  }
}
