// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import {
  appliedFilmSettings,
  FILM_LIMITS,
  filmCheck,
  filmCheckOf,
  type FilmFacts,
  type FilmFactsRow,
  filmParts,
  type FilmSettingsRow,
  filmStanding,
  filmWaitsFor,
  filmWindowOpen,
  isFilmedKind,
  isFilmHidden,
  mayFilmIn,
  refusingNames,
} from "./film.ts";

const facts = (over: Partial<FilmFacts> = {}): FilmFacts => ({
  service: true,
  club: true,
  groups: [{ on: true, underAgeReason: false }],
  birthDates: ["2010-05-01", "1980-01-01"],
  on: "2026-05-01",
  learningAge: 13,
  otherYoung: false,
  few: false,
  refusing: 0,
  opponentAgreed: null,
  mayFilm: true,
  ...over,
});

describe("may this be filmed? (P4.1)", () => {
  it("nothing stands in the way", () => {
    expect(filmCheck(facts())).toEqual([]);
    expect(filmCheck(facts({ opponentAgreed: true }))).toEqual([]);
  });

  it("1: the service, the club and every group have it on", () => {
    expect(filmCheck(facts({ service: false }))).toEqual(["off"]);
    expect(filmCheck(facts({ club: false }))).toEqual(["off"]);
    expect(filmCheck(facts({ groups: [{ on: false, underAgeReason: false }] }))).toEqual(["off"]);
    expect(filmCheck(facts({ groups: [] }))).toEqual(["off"]);
    // An activity for two groups shows the members of both.
    const second = { on: false, underAgeReason: false };
    expect(filmCheck(facts({ groups: [{ on: true, underAgeReason: false }, second] }))).toEqual([
      "off",
    ]);
  });

  it("2: the youngest is 13, on the day, or every group has written why", () => {
    // 13 on the day itself, and 12 the day before.
    expect(filmCheck(facts({ birthDates: ["2013-05-01"] }))).toEqual([]);
    expect(filmCheck(facts({ birthDates: ["1980-01-01", "2013-05-02"] }))).toEqual(["age"]);
    const reason = { on: true, underAgeReason: true };
    expect(filmCheck(facts({ birthDates: ["2017-01-01"], groups: [reason] }))).toEqual([]);
    expect(
      filmCheck(
        facts({
          birthDates: ["2017-01-01"],
          groups: [reason, { on: true, underAgeReason: false }],
        }),
      ),
    ).toEqual(["age"]);
  });

  it("2: an unknown age counts as a young child's, and the country decides the age", () => {
    expect(filmCheck(facts({ birthDates: [null] }))).toEqual(["age"]);
    expect(filmCheck(facts({ birthDates: ["2012-01-01"], learningAge: 15 }))).toEqual(["age"]);
  });

  it("3: nobody taking part is somebody who is not to be filmed", () => {
    expect(filmCheck(facts({ refusing: 1 }))).toEqual(["people"]);
  });

  it("4: the other club has said yes; no answer is a no", () => {
    expect(filmCheck(facts({ opponentAgreed: false }))).toEqual(["opponent"]);
  });

  it("5: the person may film in the group", () => {
    expect(filmCheck(facts({ mayFilm: false }))).toEqual(["not_allowed"]);
  });

  it("says everything that is missing at once", () => {
    expect(
      filmCheck(
        facts({
          club: false,
          birthDates: [null],
          refusing: 2,
          opponentAgreed: false,
          mayFilm: false,
        }),
      ),
    ).toEqual(["off", "age", "people", "opponent", "not_allowed"]);
  });
});

describe("the settings that apply in a group", () => {
  const row = (over: Partial<FilmSettingsRow> = {}): FilmSettingsRow => ({
    learningOn: null,
    whoMayFilm: null,
    keepDays: null,
    ...over,
  });

  it("is off by default, and the club's yes alone turns nothing on", () => {
    expect(appliedFilmSettings(null, []).on).toBe(false);
    expect(appliedFilmSettings(null, [row({ learningOn: true })]).on).toBe(false);
    expect(appliedFilmSettings(row({ learningOn: true }), [null]).on).toBe(false);
    expect(appliedFilmSettings(row({ learningOn: true }), [row({ learningOn: true })])).toEqual({
      on: true,
      whoMayFilm: "leaders",
      keepDays: 90,
    });
  });

  it("follows the group above until the group chooses for itself", () => {
    const club = row({ learningOn: true });
    const section = row({ learningOn: true, whoMayFilm: "adults", keepDays: 30 });
    expect(appliedFilmSettings(club, [null, section])).toEqual({
      on: true,
      whoMayFilm: "adults",
      keepDays: 30,
    });
    expect(appliedFilmSettings(club, [row({ learningOn: false }), section]).on).toBe(false);
  });

  it("never goes further than the club, neither in who films nor in days", () => {
    const club = row({ learningOn: true, whoMayFilm: "chosen", keepDays: 14 });
    const group = row({ learningOn: true, whoMayFilm: "everyone", keepDays: 60 });
    expect(appliedFilmSettings(club, [group])).toEqual({
      on: true,
      whoMayFilm: "chosen",
      keepDays: 14,
    });
    expect(appliedFilmSettings(club, [row({ whoMayFilm: "leaders", keepDays: 7 })])).toMatchObject({
      whoMayFilm: "leaders",
      keepDays: 7,
    });
  });
});

describe("who may film", () => {
  const child = { leads: false, chosen: false, adult: false, member: true };
  const adult = { ...child, adult: true };
  const chosen = { ...child, chosen: true };
  const leader = { leads: true, chosen: false, adult: true, member: true };
  // "chosen" is a child whom the leaders chose: not one of the adults.

  it.each([
    ["leaders", [false, false, false, true]],
    ["chosen", [false, false, true, true]],
    ["adults", [false, true, false, true]],
    ["everyone", [true, true, true, true]],
  ] as const)("%s", (who, expected) => {
    expect([child, adult, chosen, leader].map((p) => mayFilmIn(who, p))).toEqual(expected);
  });

  it("never somebody who has left the group, whatever was chosen", () => {
    for (const who of ["chosen", "adults", "everyone"] as const) {
      expect(mayFilmIn(who, { leads: false, chosen: true, adult: true, member: false })).toBe(
        false,
      );
    }
  });
});

describe("an activity's facts", () => {
  const settings = { learningOn: true, whoMayFilm: null, keepDays: null };
  const person = (id: string, over = {}) => ({
    personId: id,
    guest: false,
    member: true,
    inPicture: true,
    tookPart: true,
    refuses: false,
    plays: true,
    birthDate: "2008-01-01",
    ...over,
  });
  const row = (over: Partial<FilmFactsRow> = {}): FilmFactsRow => ({
    kind: "training",
    status: "scheduled",
    startsAt: "2026-05-01T16:00:00Z",
    endsAt: "2026-05-01T17:30:00Z",
    day: "2026-05-01",
    today: "2026-05-01",
    timeZone: "Europe/Stockholm",
    country: "SE",
    opponent: false,
    club: settings,
    groups: [{ id: "g", underAgeReason: false, chosen: [], chain: [settings] }],
    people: [person("a"), person("b"), person("c")],
    agreement: null,
    removalAsked: false,
    ...over,
  });
  const others = { otherRefuses: false, otherYoung: false };
  const none = new Set<string>();
  const check = (facts: FilmFactsRow) =>
    filmCheckOf(facts, filmStanding(facts, 13), {
      service: true,
      mayFilm: true,
      learningAge: 13,
    });

  it("a training may be filmed; a meeting never", () => {
    expect(check(row())).toEqual([]);
    expect(check(row({ kind: "meeting" }))).toEqual(["off"]);
  });

  it("asks somebody else at a match, also when nobody wrote whom", () => {
    expect(check(row({ kind: "match" }))).toEqual(["opponent"]);
    const agreement = { id: "x", answer: "yes" as const, keepDays: 30, ...others };
    const agreed = row({ kind: "match", opponent: true, agreement });
    expect(check(agreed)).toEqual([]);
    // They agreed to 30 days.
    expect(filmStanding(agreed, 13).keepDays).toBe(30);
    // Somebody of theirs "ska inte filmas": as a no.
    expect(check(row({ kind: "match", agreement: { ...agreement, otherRefuses: true } }))).toEqual([
      "opponent",
    ]);
    for (const answer of ["no", null] as const) {
      expect(check(row({ kind: "match", agreement: { ...agreement, answer } }))).toEqual([
        "opponent",
      ]);
    }
    const two = [...row().groups, { ...row().groups[0]!, id: "h" }];
    expect(check(row({ kind: "match", groups: two }))).toEqual([]);
  });

  it("somebody added afterwards hides the film until a leader has looked", () => {
    expect(isFilmHidden(filmStanding(row(), 13), none)).toBe(false);
    const refusing = filmStanding(
      row({ people: [person("a"), person("c", { refuses: true })] }),
      13,
    );
    expect(isFilmHidden(refusing, none)).toBe(true);
    expect(filmWaitsFor(refusing, none)).toEqual(["c"]);
    expect(isFilmHidden(refusing, new Set(["c"]))).toBe(false);
    const young = filmStanding(row({ people: [person("d", { birthDate: "2015-01-01" })] }), 13);
    expect(filmWaitsFor(young, none)).toEqual(["d"]);
    const reason = [{ ...row().groups[0]!, underAgeReason: true }];
    expect(
      isFilmHidden(
        filmStanding(row({ groups: reason, people: [person("d", { birthDate: null })] }), 13),
        none,
      ),
    ).toBe(false);
  });

  it("the other team's youngest asks for the same written reason", () => {
    const agreement = { id: "x", answer: "yes" as const, keepDays: 30, ...others };
    const match = row({ kind: "match", agreement: { ...agreement, otherYoung: true } });
    expect(check(match)).toEqual(["age"]);
    expect(isFilmHidden(filmStanding(match, 13), none)).toBe(true);
    const explained = { ...match, groups: [{ ...match.groups[0]!, underAgeReason: true }] };
    expect(check(explained)).toEqual([]);
    expect(isFilmHidden(filmStanding(explained, 13), none)).toBe(false);
  });

  it("one or two alone are not filmed until each can consent", () => {
    const leader = person("l", { plays: false });
    const away = person("x", { inPicture: false });
    for (const [people, few] of [
      [[person("a")], true],
      [[person("a"), leader], true],
      [[person("a"), person("b"), leader, person("m", { plays: false }), away], true],
      [[person("a"), person("b"), person("c")], false],
      [[leader, person("m", { plays: false })], true],
      [["l", "m", "n"].map((id) => person(id, { plays: false })), false],
      [[], false],
    ] as const) {
      expect(check(row({ people }))).toEqual(few ? ["few"] : []);
    }
  });

  it("a request to take the films away hides every one, whenever it was sent", () => {
    const asked = filmStanding(row({ removalAsked: true }), 13);
    expect(isFilmHidden(asked, new Set(["a", "b", "c"]))).toBe(true);
    expect(filmWaitsFor(asked, none)).toEqual([]);
  });

  it("whoever was not there hides nothing", () => {
    const people = [...row().people, person("d", { refuses: true, inPicture: false })];
    const facts = row({ people });
    expect(check(facts)).toEqual([]);
    expect(isFilmHidden(filmStanding(facts, 13), none)).toBe(false);
  });

  it("the other club taking its yes back hides the film, and no leader can clear that", () => {
    const facts = row({
      kind: "match",
      agreement: { id: "x", answer: "no", keepDays: 90, ...others },
    });
    expect(isFilmHidden(filmStanding(facts, 13), none)).toBe(true);
  });
});

describe("when, what and in which parts", () => {
  const activity = {
    startsAt: new Date("2026-05-01T16:00:00Z"),
    endsAt: new Date("2026-05-01T17:30:00Z"),
    status: "scheduled",
  };

  it("from an hour before until a week after, never for a cancelled one", () => {
    const at = (iso: string, over = {}) => filmWindowOpen({ ...activity, ...over }, new Date(iso));
    expect(at("2026-05-01T14:59:00Z")).toBe(false);
    expect(at("2026-05-01T15:00:00Z")).toBe(true);
    expect(at("2026-05-08T17:30:00Z")).toBe(true);
    expect(at("2026-05-08T17:31:00Z")).toBe(false);
    expect(at("2026-05-01T16:30:00Z", { status: "cancelled" })).toBe(false);
  });

  it("films trainings and matches, not meetings or parties", () => {
    expect(["training", "match", "meeting", "other"].filter(isFilmedKind)).toEqual([
      "training",
      "match",
    ]);
  });

  it("sends in parts of the same size, the last with what is left", () => {
    const { partBytes } = FILM_LIMITS;
    expect(filmParts(1)).toEqual([{ number: 1, size: 1 }]);
    expect(filmParts(partBytes)).toEqual([{ number: 1, size: partBytes }]);
    expect(filmParts(partBytes * 2 + 5).map((p) => p.size)).toEqual([partBytes, partBytes, 5]);
  });
});

describe("those who refuse", () => {
  it("are named where the API gave a name, and otherwise counted", () => {
    expect(refusingNames([{ displayName: "Alva A" }, { displayName: null }])).toEqual({
      names: ["Alva A"],
      unnamed: 1,
    });
  });
});
