// SPDX-License-Identifier: AGPL-3.0-only
// Reading somebody else's calendar (P3.43 part A): a recorded one with
// made-up teams, and the odd things that calendars hold.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { CALENDAR_LIMITS, CalendarReadError, plainText, readCalendar } from "./calendar-reader.ts";

const ADDRESS = "https://serien.example/calendar/teams/42.ics?key=hemlig";
const options = { address: ADDRESS, timeZone: "Europe/Stockholm" };
const series = readFileSync(
  join(import.meta.dirname, "testing", "calendars", "series.ics"),
  "utf8",
);

const calendar = (...lines: string[]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", ...lines, "END:VCALENDAR", ""].join("\r\n");
const event = (...lines: string[]) =>
  calendar("BEGIN:VEVENT", "UID:1", ...lines, "SUMMARY:A - B", "END:VEVENT");
const read = (text: string) => readCalendar(text, options);
const times = (...lines: string[]) =>
  read(event(...lines)).entries.map((e) => [e.startsAt.toISOString(), e.endsAt.toISOString()]);
const reason = (...lines: string[]) => read(event(...lines)).skipped.map((s) => s.reason);
const refusal = (text: string) => {
  try {
    read(text);
    return null;
  } catch (error) {
    return error instanceof CalendarReadError ? error.code : "other";
  }
};

describe("a recorded calendar", () => {
  const { entries, skipped } = read(series);

  it("reads title, time, place, point and link, and nothing else", () => {
    expect(entries[0]).toEqual({
      uid: "match-101@serien.example",
      title: "Storängens IF F2017 - Bergsjö VK",
      startsAt: new Date("2027-02-13T12:00:00Z"),
      endsAt: new Date("2027-02-13T13:30:00Z"),
      place: "Bana A, Storängshallen",
      latitude: 57.7012,
      longitude: 11.9736,
      link: "https://serien.example/match/101",
    });
    expect(JSON.stringify(entries)).not.toContain("Västra");
  });

  it("finds the link in the text, and a length instead of an end", () => {
    expect(entries[1]).toMatchObject({
      title: 'Kärra "Vita" VK – Storängens IF F2017',
      endsAt: new Date("2027-03-06T10:30:00Z"),
      link: "https://serien.example/match/102",
    });
  });

  it("puts folded lines together, uses the club's zone and leaves other hosts' links", () => {
    expect(entries[2]).toMatchObject({
      title:
        "Storängens IF F2017 - Ett lag med ett mycket långt namn som gör att raden måste vikas i kalendern",
      startsAt: new Date("2027-03-27T11:00:00Z"),
      link: null,
    });
  });

  it("says why the others are not taken in; a cancelled one is as if gone", () => {
    expect(entries).toHaveLength(3);
    expect(skipped.map((s) => [s.uid?.slice(0, 9), s.reason])).toEqual([
      ["match-104", "no_time"],
      ["match-105", "no_time"],
      ["match-106", "repeats"],
      ["match-107", "not_understood"],
    ]);
  });
});

describe("times", () => {
  it("knows the same local time on both sides of the change of clocks", () => {
    expect(
      times(
        "DTSTART;TZID=Europe/Stockholm:20270327T120000",
        "DTEND;TZID=Europe/Stockholm:20270327T130000",
      ),
    ).toEqual([["2027-03-27T11:00:00.000Z", "2027-03-27T12:00:00.000Z"]]);
    expect(
      times(
        "DTSTART;TZID=Europe/Stockholm:20270328T120000",
        "DTEND;TZID=Europe/Stockholm:20270328T130000",
      ),
    ).toEqual([["2027-03-28T10:00:00.000Z", "2027-03-28T11:00:00.000Z"]]);
  });

  it("does not guess at the hour that is skipped, and takes the first of two", () => {
    expect(reason("DTSTART:20270328T023000", "DTEND:20270328T040000")).toEqual(["not_understood"]);
    expect(times("DTSTART:20271031T023000", "DTEND:20271031T040000")).toEqual([
      ["2027-10-31T00:30:00.000Z", "2027-10-31T03:00:00.000Z"],
    ]);
  });

  it("reads quoted, prefixed and other systems' names of zones", () => {
    for (const zone of [
      '"Europe/Oslo"',
      "/freeassociation.sourceforge.net/Tzfile/Europe/Oslo",
      "W. Europe Standard Time",
    ]) {
      expect(times(`DTSTART;TZID=${zone}:20270213T130000`, "DTEND:20270213T133000Z"), zone).toEqual(
        [["2027-02-13T12:00:00.000Z", "2027-02-13T13:30:00.000Z"]],
      );
    }
  });

  it("refuses dates and times that are none, an end before the start and a week's match", () => {
    for (const [start, end] of [
      ["20270231T100000Z", "20270231T110000Z"],
      ["20270213T250000Z", "20270213T260000Z"],
      ["nonsense", "20270213T110000Z"],
      ["20270213T110000Z", "20270213T100000Z"],
      ["20270213T110000Z", "20270220T110000Z"],
    ]) {
      expect(reason(`DTSTART:${start}`, `DTEND:${end}`), start).toEqual(["not_understood"]);
    }
    expect(reason("DTSTART:20270213T110000Z", "DTEND:20270213T110000Z")).toEqual(["no_time"]);
  });
});

describe("what comes from outside", () => {
  it("is plain text, without tags or characters that turn or hide it", () => {
    expect(plainText("<b>Hemma</b>\u202e lag\u0007\n - <script>x</script> B", 200)).toBe(
      "Hemma lag - x B",
    );
    expect(plainText("  \u200b ", 10)).toBeNull();
    expect(plainText("å".repeat(300), 250)).toHaveLength(250);
  });

  it("gives no link without https, to another host, with a login, or to the calendar itself", () => {
    const at = ["DTSTART:20270213T100000Z", "DTEND:20270213T110000Z"];
    for (const url of [
      "http://serien.example/match/1",
      "https://serien.example.evil.example/match/1",
      "https://user:x@serien.example/match/1",
      "https://serien.example:8443/match/1",
      "javascript:alert(1)",
      ADDRESS,
    ]) {
      expect(read(event(...at, `URL:${url}`)).entries[0]!.link, url).toBeNull();
    }
  });

  it("takes no point that is none", () => {
    const at = ["DTSTART:20270213T100000Z", "DTEND:20270213T110000Z"];
    for (const geo of ["0;0", "91;10", "57", "a;b"]) {
      expect(read(event(...at, `GEO:${geo}`)).entries[0]!.latitude, geo).toBeNull();
    }
  });
});

describe("a calendar that is refused, or empty", () => {
  it("refuses what is no calendar, and one that is cut off", () => {
    expect(refusal("")).toBe("not_a_calendar");
    expect(refusal("<!doctype html><p>Logga in</p>")).toBe("not_a_calendar");
    expect(refusal(series.slice(0, series.length / 2))).toBe("not_a_calendar");
    expect(refusal(series.replace("END:VCALENDAR\r\n", ""))).toBe("not_a_calendar");
  });

  it("refuses too many entries, and reads an empty one", () => {
    const one = ["BEGIN:VEVENT", "UID:x", "SUMMARY:A - B", "END:VEVENT"];
    const many = (n: number) => calendar(...Array.from({ length: n }, () => one).flat());
    expect(refusal(many(CALENDAR_LIMITS.entries + 1))).toBe("too_many_entries");
    expect(refusal(many(CALENDAR_LIMITS.entries))).toBeNull();
    expect(read(calendar())).toEqual({ entries: [], skipped: [] });
  });

  it("keeps the last of two entries with the same identity", () => {
    const text = calendar(
      ...["20270213", "20270214"].flatMap((day) => [
        "BEGIN:VEVENT",
        "UID:1",
        "SUMMARY:A - B",
        `DTSTART:${day}T100000Z`,
        `DTEND:${day}T110000Z`,
        "END:VEVENT",
      ]),
    );
    expect(read(text).entries.map((e) => e.startsAt.toISOString())).toEqual([
      "2027-02-14T10:00:00.000Z",
    ]);
  });
});
