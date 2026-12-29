// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { attendanceShare, attendanceWindow, awaitsAnswer } from "./attendance.ts";

describe("attendanceWindow", () => {
  const start = "2026-10-20T17:00:00+02:00";
  const at = (iso: string) => attendanceWindow(start, 30, Date.parse(iso));

  it("opens an hour before the start and locks days after it", () => {
    expect(at("2026-10-20T13:59:59Z")).toMatchObject({ open: false, locked: false });
    expect(at("2026-10-20T14:00:00Z")).toMatchObject({ open: true, locked: false });
    expect(at("2026-11-19T15:00:00Z")).toMatchObject({ open: true, locked: false });
    expect(at("2026-11-19T15:00:01Z")).toMatchObject({ open: true, locked: true });
    expect(at("2026-10-20T14:00:00Z").opensAt).toBe(Date.parse("2026-10-20T14:00:00Z"));
  });
});

describe("awaitsAnswer", () => {
  const now = Date.parse("2026-10-20T12:00:00Z");
  const match = {
    status: "scheduled",
    responseMode: "requested",
    endsAt: "2026-10-24T12:00:00Z",
    respondBy: "2026-10-23T12:00:00Z",
    responses: [
      { personId: "me", status: "attending", canRespond: true },
      { personId: "child", status: null, canRespond: true },
    ],
  };

  it("is true while somebody one answers for has not answered", () => {
    expect(awaitsAnswer(match, now)).toBe(true);
    expect(awaitsAnswer({ ...match, respondBy: null }, now)).toBe(true);
    expect(awaitsAnswer(match, now, "child")).toBe(true);
    expect(awaitsAnswer(match, now, "me")).toBe(false);
  });

  it.each([
    ["cancelled", { status: "cancelled" }],
    ["over", { endsAt: "2026-10-20T11:59:59Z" }],
    ["past the deadline", { respondBy: "2026-10-20T11:59:59Z" }],
    ["without a request for answers", { responseMode: "optional" }],
    ["without answers", { responseMode: "none" }],
    [
      "from a server that says nothing of answers",
      { responseMode: undefined, responses: undefined },
    ],
    [
      "of somebody one may not answer for",
      { responses: [{ personId: "child", status: null, canRespond: false }] },
    ],
    ["answered", { responses: [{ personId: "child", status: "not_attending", canRespond: true }] }],
  ])("is false when %s", (_, change) => {
    expect(awaitsAnswer({ ...match, ...change }, now)).toBe(false);
  });
});

describe("attendanceShare", () => {
  it("counts only the sessions with a mark, and is null without any", () => {
    expect(attendanceShare({ present: 0, absent: 0, excused: 0 })).toEqual({
      counted: 0,
      rate: null,
    });
    expect(attendanceShare({ present: 1, absent: 1, excused: 1 })).toEqual({
      counted: 3,
      rate: 0.333,
    });
    expect(attendanceShare({ present: 0, absent: 5, excused: 0 }).rate).toBe(0);
    expect(attendanceShare({ present: 7, absent: 0, excused: 0 }).rate).toBe(1);
  });
});
