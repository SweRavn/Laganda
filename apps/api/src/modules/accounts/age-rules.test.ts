// SPDX-License-Identifier: AGPL-3.0-only
// The day somebody's age is counted on (rule 8): the day where their clubs
// are, which just after midnight there is not UTC's. Whatever decides an age
// decides what a child may do and what the guardians see.
import { ageOn } from "@laganda/country-packs";
import type { Database } from "@laganda/db";
import { describe, expect, it } from "vitest";

import { AccountsService } from "./accounts.service.ts";

const SE = { country: "SE", timeZone: "Europe/Stockholm" };
const rulesAt = (now: string, clubs = [SE]) =>
  new AccountsService({} as Database, {
    people: {} as never,
    memberships: {} as never,
    clubs: {} as never,
    defaultCountry: "SE",
    now: () => new Date(now),
  }).ageRulesOfClubs(clubs);

/** 23:30 the evening before and 00:30 on the day, Swedish time. */
const around = (day: string, offset: "+01:00" | "+02:00" = "+01:00") => {
  const midnight = Date.parse(`${day}T00:00:00${offset}`);
  return {
    before: new Date(midnight - 30 * 60_000).toISOString(),
    after: new Date(midnight + 30 * 60_000).toISOString(),
  };
};

describe("the day an age is counted on", () => {
  it("is the club's: a birthday begins at midnight there, not an hour or two later", () => {
    // Thirteen on 14 March 2026 (winter time), eighteen on 14 June 2026 (summer time).
    const winter = around("2026-03-14");
    expect(ageOn("2013-03-14", rulesAt(winter.before).today)).toBe(12);
    expect(ageOn("2013-03-14", rulesAt(winter.after).today)).toBe(13);
    const summer = around("2026-06-14", "+02:00");
    expect(ageOn("2008-06-14", rulesAt(summer.before).today)).toBe(17);
    expect(ageOn("2008-06-14", rulesAt(summer.after).today)).toBe(18);
  });

  it("is in the new year from midnight on New Year's night", () => {
    const { before, after } = around("2027-01-01");
    expect(rulesAt(before).today).toBe("2026-12-31");
    expect(rulesAt(after).today).toBe("2027-01-01");
    expect(ageOn("2009-01-01", rulesAt(before).today)).toBe(17);
    expect(ageOn("2009-01-01", rulesAt(after).today)).toBe(18);
  });

  it("makes somebody born on 29 February a year older on 1 March, on the day in a leap year", () => {
    const march = around("2026-03-01");
    expect(ageOn("2008-02-29", rulesAt(march.before).today)).toBe(17);
    expect(ageOn("2008-02-29", rulesAt(march.after).today)).toBe(18);
    const leap = around("2028-02-29");
    expect(ageOn("2008-02-29", rulesAt(leap.before).today)).toBe(19);
    expect(ageOn("2008-02-29", rulesAt(leap.after).today)).toBe(20);
  });

  it("is the default country's without clubs, and the earliest of several clubs' days", () => {
    const { after } = around("2026-03-14");
    expect(rulesAt(after, []).today).toBe("2026-03-14");
    // A club further west is still on the day before: the person is a child a while longer.
    const west = { country: "SE", timeZone: "America/New_York" };
    expect(rulesAt(after, [SE, west]).today).toBe("2026-03-13");
    expect(rulesAt(after, [SE, west]).consentAge).toBe(rulesAt(after).consentAge);
  });
});
