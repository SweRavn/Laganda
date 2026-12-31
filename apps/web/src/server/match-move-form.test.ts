// SPDX-License-Identifier: AGPL-3.0-only
import { AskMatchMoveSchema } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import {
  askOf,
  chosenTeams,
  fieldsOf,
  fieldsOfDraft,
  rowsOf,
  teamValue,
} from "./match-move-form.ts";

const ZONE = "Europe/Stockholm";
const TEAM = {
  clubId: "0199a000-0000-7000-8000-000000000001",
  groupId: "0199a000-0000-7000-8000-000000000002",
  label: "Dam A: lag 2, Bergby",
};
const form = (values: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) {
    for (const v of [value].flat()) data.append(name, v);
  }
  return fieldsOf(data);
};
const whole = {
  "date.0": "2027-01-12",
  "startTime.0": "18:00",
  team: teamValue(TEAM),
  reason: "place",
};

describe("asking for another match time", () => {
  it("reads times in the club's zone, teams, links and words", () => {
    const input = askOf(
      form({
        ...whole,
        "date.2": "2027-07-12",
        "startTime.2": "18:00",
        "link.1": " Lag B ",
        words: "",
      }),
      ZONE,
    );
    expect(AskMatchMoveSchema.safeParse(input).success).toBe(true);
    expect(input).toEqual({
      times: [{ startsAt: "2027-01-12T17:00:00.000Z" }, { startsAt: "2027-07-12T16:00:00.000Z" }],
      reason: "place",
      words: null,
      teams: [{ clubId: TEAM.clubId, groupId: TEAM.groupId }],
      links: [{ name: "Lag B" }],
    });
  });

  it("says what is missing, by the field", () => {
    const wrong = (values: Record<string, string | string[]>) =>
      (askOf(form(values), ZONE) as { fields?: Record<string, string> }).fields;
    expect(wrong({})).toEqual({
      "date.0": "required",
      q: "match_move_no_team",
      reason: "required",
    });
    expect(wrong({ ...whole, "date.1": "2027-01-13" })).toEqual({ "startTime.1": "required" });
    expect(wrong({ ...whole, "date.1": "2027-01-12", "startTime.1": "18:00" })).toEqual({
      "date.1": "match_move_same_time",
    });
    // The hour that does not exist when summer time begins.
    expect(wrong({ ...whole, "date.0": "2027-03-28", "startTime.0": "02:30" })).toEqual({
      "startTime.0": "invalid_time",
    });
    const links = Object.fromEntries([0, 1, 2, 3, 4].map((i) => [`link.${i}`, `Lag ${i}`]));
    expect(wrong({ ...whole, ...links })).toEqual({ q: "match_move_many_teams" });
  });

  it("keeps a ticked team once, with its name, and drops what is no team", () => {
    const value = teamValue(TEAM);
    expect(chosenTeams(form({ team: [value, value, "x:y:z", ""] }))).toEqual([TEAM]);
  });

  it("shows as many rows as were asked for, within the limits", () => {
    const rows = (value?: string) =>
      rowsOf(fieldsOfDraft(value ? new Map([["timerows", [value]]]) : null), "timerows", 2);
    expect([rows(), rows("3"), rows("9"), rows("x"), rows("-1")]).toEqual([2, 3, 5, 2, 2]);
  });
});
