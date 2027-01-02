// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from "vitest";

import { defaultToday, defaultYear, setDefaultCountry } from "./default-day.ts";

afterEach(() => setDefaultCountry("SE"));

describe("the default country's day", () => {
  it("begins at midnight there, an hour (in summer two) before UTC's", () => {
    // 23:30 and 00:30 in Sweden.
    expect(defaultToday(new Date("2026-03-14T22:30:00Z"))).toBe("2026-03-14");
    expect(defaultToday(new Date("2026-03-14T23:30:00Z"))).toBe("2026-03-15");
    expect(defaultToday(new Date("2026-06-14T21:30:00Z"))).toBe("2026-06-14");
    expect(defaultToday(new Date("2026-06-14T22:30:00Z"))).toBe("2026-06-15");
  });

  it("is in the new year from midnight on New Year's night", () => {
    expect(defaultYear(new Date("2026-12-31T22:30:00Z"))).toBe(2026);
    expect(defaultYear(new Date("2026-12-31T23:30:00Z"))).toBe(2027);
  });

  it("has 29 February in a leap year", () => {
    expect(defaultToday(new Date("2028-02-28T22:30:00Z"))).toBe("2028-02-28");
    expect(defaultToday(new Date("2028-02-28T23:30:00Z"))).toBe("2028-02-29");
    expect(defaultToday(new Date("2028-02-29T23:30:00Z"))).toBe("2028-03-01");
  });

  it("follows DEFAULT_COUNTRY, and Sweden's for a country without a pack", () => {
    setDefaultCountry("NO");
    expect(defaultToday(new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01");
    setDefaultCountry("XX");
    expect(defaultToday(new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01");
  });
});
