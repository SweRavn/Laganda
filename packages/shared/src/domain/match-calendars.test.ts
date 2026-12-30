// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import {
  calendarAddress,
  calendarAddressProblem,
  ConnectMatchCalendarSchema,
  PreviewMatchCalendarSchema,
} from "./match-calendars.ts";
import { MATCH_SYSTEMS, matchSystemName, matchSystemOf } from "./match-systems.ts";

describe("the address of a calendar", () => {
  it("is taken as calendar programs write it", () => {
    expect(calendarAddress("  webcal://matcher.example.org/a.ics ")).toBe(
      "https://matcher.example.org/a.ics",
    );
    expect(calendarAddressProblem("WEBCAL://matcher.example.org/a.ics")).toBeNull();
    expect(calendarAddressProblem("https://matcher.example.org/a?b=c")).toBeNull();
  });

  it("is refused without https, with a login or a port, and when it is none", () => {
    expect(calendarAddressProblem("http://matcher.example.org/a.ics")).toBe("not_https");
    for (const bad of [
      "",
      "matcher.example.org/a.ics",
      "https://localhost/a.ics",
      "https://a:b@matcher.example.org/a.ics",
      "https://matcher.example.org:8443/a.ics",
      "file:///etc/passwd",
      "javascript:alert(1)",
    ]) {
      expect(calendarAddressProblem(bad), bad).toBe("invalid");
    }
  });

  it("is given once: then the preview's token stands for it", () => {
    const ok = (value: unknown) => PreviewMatchCalendarSchema.safeParse(value).success;
    expect(ok({ address: "https://matcher.example.org/a.ics" })).toBe(true);
    expect(ok({ token: "sealed", teamName: "Notis IF" })).toBe(true);
    expect(ok({})).toBe(false);
    expect(ok({ address: "https://matcher.example.org/a.ics", token: "sealed" })).toBe(false);
    expect(ConnectMatchCalendarSchema.parse({ token: "sealed", teamName: " Notis IF " })).toEqual({
      token: "sealed",
      teamName: "Notis IF",
      leaveOut: [],
    });
  });
});

describe("the system a calendar comes from", () => {
  it("is known by its domain and the hosts below it, nothing that only looks like it", () => {
    for (const { name, domains } of MATCH_SYSTEMS) {
      for (const domain of domains) {
        expect(matchSystemName(domain.toUpperCase())).toBe(name);
        expect(matchSystemName(`www.${domain}`)).toBe(name);
        expect(matchSystemOf(`not${domain}`)).toBeNull();
        expect(matchSystemOf(`${domain}.example.org`)).toBeNull();
      }
    }
    expect(matchSystemName("matcher.example.org")).toBe("matcher.example.org");
  });
});
