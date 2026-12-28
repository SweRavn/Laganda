// SPDX-License-Identifier: AGPL-3.0-only
// What the forms about film send to the API (P4.1).

import { describe, expect, it } from "vitest";

import { FILM_ACTIONS } from "./film-actions.ts";

const ID = "0199a000-0000-7000-8000-000000000001";
const OTHER = "0199a000-0000-7000-8000-000000000002";
const form = (...fields: [string, string][]) => {
  const data = new FormData();
  for (const [name, value] of fields) data.append(name, value);
  return data;
};
const call = (name: string, ...fields: [string, string][]) =>
  FILM_ACTIONS[name]!.call(form(...fields));

describe("the settings' forms", () => {
  it("send only what the form is about", () => {
    const group: [string, string] = ["groupId", ID];
    const path = `/api/v1/groups/${ID}/film-settings`;
    const body = (value: object) => ({ path, method: "PUT", body: value });
    expect(call("film-group-settings", group, ["on", "true"])).toEqual(body({ learningOn: true }));
    expect(call("film-group-settings", group, ["on", "inherit"])).toEqual(
      body({ learningOn: null }),
    );
    expect(call("film-group-settings", group, ["who", "adults"])).toEqual(
      body({ whoMayFilm: "adults" }),
    );
    expect(call("film-group-settings", group, ["reason", " "])).toEqual(
      body({ underAgeReason: null }),
    );
    expect(call("film-group-settings", group, ["days", ""])).toEqual(body({ keepDays: null }));
    // Nobody ticked is nobody chosen.
    expect(call("film-group-settings", group, ["chosen", "1"])).toEqual(
      body({ chosenPersonIds: [] }),
    );
    expect(
      call("film-group-settings", group, ["chosen", "1"], ["person", OTHER], ["person", "x"]),
    ).toEqual(body({ chosenPersonIds: [OTHER] }));
  });

  it("turn the club on with the reason to go on without an assessment", () => {
    expect(
      call("film-club-settings", ["clubId", ID], ["on", "true"], ["withoutAssessment", "Soon"]),
    ).toMatchObject({ body: { learningOn: true, withoutAssessment: { reason: "Soon" } } });
    expect(call("film-club-settings", ["clubId", ID], ["days", "0"])).toMatchObject({
      invalid: "invalid_input",
    });
    expect(call("film-club-settings", ["clubId", "x"], ["on", "true"])).toBeNull();
  });
});

describe("a film's forms", () => {
  it("show a hidden film only when the leader has looked", () => {
    const film: [string, string][] = [
      ["activityId", ID],
      ["filmId", OTHER],
    ];
    expect(call("film-keep", ...film)).toBeNull();
    expect(call("film-keep", ...film, ["looked", "1"])).toBeNull();
    expect(call("film-keep", ...film, ["looked", "1"], ["seen", "mark"])).toEqual({
      path: `/api/v1/films/${OTHER}/keep`,
      method: "POST",
      body: { notInPicture: true, seen: "mark" },
    });
    expect(call("film-take-down", ...film)).toEqual({
      path: `/api/v1/films/${OTHER}/take-down`,
      method: "POST",
    });
    expect(call("film-keep-longer", ...film, ["keepUntil", "soon"])).toMatchObject({
      invalid: "film_keep_date",
    });
  });
});
