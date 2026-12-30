// SPDX-License-Identifier: AGPL-3.0-only
// The forms of a team's calendar links (P3.43): the address goes to the API
// and never into an address of ours, only sealed; what is unticked is left
// out; a decision is one of the few the page has.
import { describe, expect, it } from "vitest";

import { decisionOf, MATCH_CALENDAR_ACTIONS } from "./match-calendar-actions.ts";

const GROUP = "0199a000-0000-7000-8002-000000000001";
const CALENDAR = "0199a000-0000-7000-8002-000000000002";
const ENTRY = "0199a000-0000-7000-8002-000000000003";
const ACTIVITY = "0199a000-0000-7000-8002-000000000004";
const PAGE = `/groups/${GROUP}/match-calendars`;

function form(values: Record<string, string | readonly string[]>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) {
    for (const one of typeof value === "string" ? [value] : value) data.append(name, one);
  }
  return data;
}
const run = (name: string) => MATCH_CALENDAR_ACTIONS[`match-calendar-${name}`]!;

describe("looking at a calendar", () => {
  const action = run("preview");
  it("sends the address, and shows what came by the sealed token only", () => {
    const typed = form({ groupId: GROUP, address: " webcal://m.example.org/a.ics?key=secret " });
    expect(action.call(typed)).toEqual({
      path: `/api/v1${PAGE}/preview`,
      method: "POST",
      body: { address: "webcal://m.example.org/a.ics?key=secret" },
    });
    expect(action.done(typed, { token: "a+b/c", teamName: "SIF" })).toBe(
      `${PAGE}?calendar=a%2Bb%2Fc`,
    );
  });

  it("says what is wrong with an address before it is sent", () => {
    for (const [address, code] of [
      ["", "match_calendar_invalid"],
      ["lagets sida", "match_calendar_invalid"],
      ["http://m.example.org/a.ics", "match_calendar_not_https"],
      [`https://m.example.org/${"a".repeat(1000)}`, "match_calendar_invalid"],
    ] as const) {
      expect(action.call(form({ groupId: GROUP, address }))).toEqual({
        invalid: code,
        fields: { address: code },
      });
    }
  });

  it("keeps the calendar when another of the names is chosen", () => {
    const typed = form({ groupId: GROUP, calendar: "sealed", teamName: "SIF 2" });
    expect(action.call(typed)).toMatchObject({ body: { token: "sealed", teamName: "SIF 2" } });
    expect(action.done(typed, { token: "sealed", teamName: "SIF 2" })).toBe(
      `${PAGE}?calendar=sealed&team=SIF+2`,
    );
  });
});

it("leaves out the matches that are not ticked", () => {
  const typed = form({
    groupId: GROUP,
    calendar: "sealed",
    teamName: "SIF",
    match: ["a", "b", "c"],
    take: ["a", "c"],
  });
  expect(run("connect").call(typed)).toMatchObject({
    body: { token: "sealed", teamName: "SIF", leaveOut: ["b"] },
  });
  expect(run("connect").done(typed, null)).toBe(`${PAGE}?added=1`);
});

it("knows the decisions of the page, and no others", () => {
  expect(decisionOf(`link:${ACTIVITY}`)).toEqual({ action: "link", activityId: ACTIVITY });
  expect(decisionOf("cancel")).toEqual({ action: "cancel" });
  for (const wrong of ["", "link", "link:x", "delete"]) expect(decisionOf(wrong)).toBeNull();
});

it("goes back to the match when its link is taken away, with its form open", () => {
  const typed = form({
    groupId: GROUP,
    calendarId: CALENDAR,
    entryId: ENTRY,
    activityId: ACTIVITY,
  });
  expect(run("unlink").call(typed)).toMatchObject({ body: { action: "leave_out" } });
  expect(run("unlink").done(typed, null)).toBe(`/activities/${ACTIVITY}?edit=1&unlinked=1`);
});

it("takes the link away only with an answer about its matches", () => {
  const typed = (matches: string) =>
    form({ groupId: GROUP, calendarId: CALENDAR, coming: matches });
  expect(run("remove").call(typed("remove"))).toEqual({
    path: `/api/v1${PAGE}/${CALENDAR}?matches=remove`,
    method: "DELETE",
  });
  expect(run("remove").call(typed(""))).toBeNull();
});
