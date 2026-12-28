// SPDX-License-Identifier: AGPL-3.0-only
// What the activity and series forms ask about their place (P3.15 part C).
import { describe, expect, it } from "vitest";

import {
  activityQuestions,
  fill,
  type PlaceAnswer,
  placeChoice,
  seriesQuestions,
  summaryOf,
} from "./place-check.ts";

const places = { hall: { wholeId: "whole" }, field: { wholeId: null } };
const from = (values: Record<string, string>) => (name: string) => values[name] ?? "";
const activity = { date: "2027-01-12", startTime: "18:00", endTime: "19:30", locationId: "hall" };

describe("an activity's time", () => {
  it("asks for all of the place, or the chosen part", () => {
    expect(activityQuestions(from(activity), places)).toEqual([
      { spaceId: "whole", date: "2027-01-12", startTime: "18:00", endTime: "19:30" },
    ]);
    expect(
      activityQuestions(from({ ...activity, locationId: "hall:court" }), places)[0]?.spaceId,
    ).toBe("court");
    expect(placeChoice("other")).toEqual({ locationId: "other", spaceId: null });
  });

  it("asks nothing before it is written, elsewhere or over midnight", () => {
    for (const change of [
      { date: "" },
      { endTime: "" },
      { endTime: "17:00" },
      { locationId: "" },
      { locationId: "other" },
      { locationId: "school" },
      { locationId: "field" },
    ]) {
      expect(activityQuestions(from({ ...activity, ...change }), places)).toEqual([]);
    }
    expect(activityQuestions(from({ ...activity, endTime: "00:00" }), places)[0]?.endTime).toBe(
      "24:00",
    );
  });
});

describe("a weekly series", () => {
  const series = {
    "weekday.0": "2",
    "startTime.0": "17:30",
    "duration.0": "60",
    "weekday.1": "4",
    "startTime.1": "18:00",
    "duration.1": "75",
    "slotLocation.1": "hall:court",
    locationId: "hall",
    startsOn: "2027-01-13",
    endsOn: "2027-02-05",
    endMode: "date",
    skipDates: "2027-01-26",
  };

  it("asks once per weekday, with its dates and its own place", () => {
    expect(seriesQuestions(from(series), places, "2027-01-01")).toEqual([
      {
        spaceId: "whole",
        date: "2027-01-19",
        startTime: "17:30",
        endTime: "18:30",
        dates: ["2027-01-19", "2027-02-02"],
      },
      {
        spaceId: "court",
        date: "2027-01-14",
        startTime: "18:00",
        endTime: "19:15",
        dates: ["2027-01-14", "2027-01-21", "2027-01-28", "2027-02-04"],
      },
    ]);
  });

  it("asks about at most 60 dates, and not about other rules", () => {
    const open = { ...series, endMode: "never", interval: "2" };
    const [first] = seriesQuestions(from(open), places, "2027-01-01");
    expect(first?.dates?.slice(0, 2)).toEqual(["2027-01-19", "2027-02-02"]);
    expect(first!.dates!.length).toBeLessThanOrEqual(60);
    expect(seriesQuestions(from({ ...series, freq: "monthly" }), places, "2027-01-01")).toEqual([]);
  });
});

describe("the answers together", () => {
  const answer = (change: Partial<PlaceAnswer> = {}): PlaceAnswer => ({
    problem: null,
    direct: true,
    times: [{ startsAt: "2027-01-12T17:00:00Z", free: true, collisions: [] }],
    suggestions: [],
    ...change,
  });
  const taken = {
    startsAt: "2027-01-12T17:00:00Z",
    free: false,
    collisions: [
      {
        startsAt: "2027-01-12T17:00:00Z",
        endsAt: "2027-01-12T18:00:00Z",
        spaceName: "Hela hallen",
        takenBy: { kind: "group", groupName: "Herr senior" },
      },
    ],
  };
  const tip = {
    spaceId: "court",
    spaceName: "Bana 1",
    date: "2027-01-12",
    startTime: "17:30",
    endTime: "19:00",
  };

  it("says what saving does", () => {
    expect(summaryOf([answer()])?.text).toBe("direct");
    expect(summaryOf([answer(), answer({ direct: false })])?.text).toBe("ask");
    expect(summaryOf([answer({ problem: "booking_closed", direct: false })])?.text).toBe("rules");
    expect(summaryOf([answer({ times: [taken], suggestions: [tip] })])).toMatchObject({
      text: "taken",
      suggestions: [tip],
    });
    expect(summaryOf([answer(), answer({ times: [taken], suggestions: [tip] })])).toMatchObject({
      text: "someTaken",
      taken: 1,
      count: 2,
      suggestions: [],
    });
    expect(summaryOf([])).toBeNull();
    expect(summaryOf([answer({ problem: "booking_past" })])).toBeNull();
  });

  it("puts values into a text", () => {
    expect(fill("{taken} av {count} {x}", { taken: 2, count: 30 })).toBe("2 av 30 {x}");
  });
});
