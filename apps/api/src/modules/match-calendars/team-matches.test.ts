// SPDX-License-Identifier: AGPL-3.0-only
// Reading a team's matches out of titles (P3.43 part A): names with dashes,
// home and away, places by name and point, and matches typed in before.

import { describe, expect, it } from "vitest";

import {
  entryKey,
  guessTeam,
  type OwnMatch,
  placeAmong,
  sameMatches,
  sides,
  type TeamMatch,
  teamNames,
  titleOf,
  versus,
} from "./team-matches.ts";

const titles = (...list: string[]) => list.map((title) => ({ title }));

describe("the names", () => {
  it("splits on dashes and vs with spaces around them, not inside a name", () => {
    expect(sides("A-laget – B/C 04")).toEqual([{ home: "A-laget", away: "B/C 04" }]);
    expect(sides("Lions vs. Bears")).toEqual([{ home: "Lions", away: "Bears" }]);
    expect(sides("Avslutning")).toEqual([]);
    expect(sides(" - B")).toEqual([]);
    expect(sides("SIF - Dam - KVK")).toEqual([
      { home: "SIF", away: "Dam - KVK" },
      { home: "SIF - Dam", away: "KVK" },
    ]);
  });

  it("knows the team in either place whatever the spaces and case, also with a dash in a name", () => {
    expect(versus("SIF - Dam - KVK", "sif -  dam")).toEqual({
      home: "SIF - Dam",
      away: "KVK",
      homeAway: "home",
      opponent: "KVK",
    });
    expect(versus("KVK - SIF - Dam", "SIF - Dam")).toMatchObject({
      homeAway: "away",
      opponent: "KVK",
    });
    expect(versus("KVK - BVK", "SIF")).toBeNull();
  });

  it("guesses the name in most matches, and none when two are as common", () => {
    const list = titles("SIF - Dam - KVK", "BVK - SIF - Dam", "SIF - Dam - GVK");
    expect(guessTeam(list)).toBe("SIF - Dam");
    expect(teamNames(list)[0]).toBe("SIF - Dam");
    expect(guessTeam(titles("A - B"))).toBeNull();
    expect(guessTeam([])).toBeNull();
  });
});

const match = (patch: Partial<TeamMatch> = {}): TeamMatch => ({
  key: entryKey("1"),
  link: null,
  home: "SIF",
  away: "KVK",
  startsAt: new Date("2027-02-13T12:00:00Z"),
  endsAt: new Date("2027-02-13T13:30:00Z"),
  place: null,
  latitude: null,
  longitude: null,
  ...patch,
});

describe("the place", () => {
  const places = [
    { id: "1", name: "Storängshallen", latitude: 57.7, longitude: 11.97 },
    { id: "2", name: "Kärrahallen", latitude: null, longitude: null },
    { id: "3", name: "Bana A", latitude: 57.8, longitude: 12.1 },
  ];
  const at = (patch: Partial<TeamMatch>) => placeAmong(match(patch), places)?.id ?? null;

  it("is known by its whole name, a part of it, or a point within a stone's throw", () => {
    expect(at({ place: "kärrahallen" })).toBe("2");
    expect(at({ place: "Plan 2, Storängshallen" })).toBe("1");
    expect(at({ place: "Okänd hall", latitude: 57.7005, longitude: 11.9705 })).toBe("1");
    expect(at({ place: "Okänd hall", latitude: 57.71, longitude: 11.97 })).toBeNull();
    expect(at({ place: "Kärra" })).toBeNull();
    expect(at({})).toBeNull();
  });
});

describe("matches typed in before", () => {
  const own = (id: string, startsAt: string, patch: Partial<OwnMatch> = {}): OwnMatch => ({
    id,
    title: "Match",
    startsAt: new Date(startsAt),
    opponent: null,
    ...patch,
  });
  const found = (matches: TeamMatch[], mine: OwnMatch[]) =>
    Object.fromEntries(
      [...sameMatches(matches, mine, "SIF", "Europe/Stockholm")].map(([k, m]) => [k, m.id]),
    );
  const one = match();

  it("is the only one of that local day, whatever its time", () => {
    expect(found([one], [own("x", "2027-02-13T08:00:00Z")])).toEqual({ [one.key]: "x" });
    // Half past eleven in the evening in Stockholm the day before.
    expect(found([one], [own("x", "2027-02-12T22:30:00Z")])).toEqual({});
    expect(found([one], [own("x", "2027-02-12T23:30:00Z")])).toEqual({ [one.key]: "x" });
  });

  it("is on a day with several the one with the same opponent, or nearly the same time", () => {
    const two = match({
      key: entryKey("2"),
      away: "BVK",
      startsAt: new Date("2027-02-13T15:00:00Z"),
    });
    const mine = [
      own("late", "2027-02-13T15:30:00Z"),
      own("named", "2027-02-13T08:00:00Z", { title: "Hemma mot KVK" }),
      own("other", "2027-02-13T18:00:00Z"),
    ];
    expect(found([one, two], mine)).toEqual({ [one.key]: "named", [two.key]: "late" });
  });
});

it("keeps a title as short as titles are", () => {
  expect(titleOf({ home: "å".repeat(100), away: "b".repeat(100) })).toHaveLength(120);
  expect(titleOf({ home: "SIF", away: "KVK" })).toBe("SIF – KVK");
});
