// SPDX-License-Identifier: AGPL-3.0-only
// The year after a fiscal year, and how near its end a club is (issue 69).
import { describe, expect, it } from "vitest";

import { nextFiscalYear, yearEndStage } from "./accounting.ts";

describe("the next fiscal year", () => {
  const after = (endsOn: string) => nextFiscalYear({ endsOn, currency: "NOK", method: "cash" });

  it("follows on the day after, with the same currency and method", () => {
    expect(after("2026-12-31")).toEqual({
      startsOn: "2027-01-01",
      endsOn: "2027-12-31",
      currency: "NOK",
      method: "cash",
    });
  });

  it("is twelve months, whatever length the last one had and in leap years", () => {
    // Shortened to June, and split years.
    expect(after("2026-06-30")).toMatchObject({ startsOn: "2026-07-01", endsOn: "2027-06-30" });
    expect(after("2027-08-31")).toMatchObject({ startsOn: "2027-09-01", endsOn: "2028-08-31" });
    expect(after("2027-02-28")).toMatchObject({ startsOn: "2027-03-01", endsOn: "2028-02-29" });
    expect(after("2028-02-28")).toMatchObject({ startsOn: "2028-02-29", endsOn: "2029-02-28" });
  });
});

describe("how near the end of the last year is", () => {
  it("is said from 30 days before, on the day itself, and after", () => {
    const stage = (today: string) => yearEndStage("2026-12-31", today);
    expect(stage("2026-11-30")).toBeNull();
    expect(stage("2026-12-01")).toBe("soon");
    expect(stage("2026-12-30")).toBe("soon");
    expect(stage("2026-12-31")).toBe("last_day");
    expect(stage("2027-01-01")).toBe("ended");
  });
});
