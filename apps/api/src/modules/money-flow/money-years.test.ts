// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { moneyYears } from "./money-years.ts";

const base = { fiscalYears: [], since: "2024-05-01", currency: "SEK" };
const year = (startsOn: string, endsOn: string, status = "closed") => ({
  startsOn,
  endsOn,
  status,
  currency: "EUR",
});
const names = (years: { name: string; inBooks: boolean }[]) =>
  years.map((y) => `${y.name}${y.inBooks ? " books" : ""}`);

describe("the years of where the money goes", () => {
  it("without books: calendar years a month after they ended, since the club came", () => {
    expect(names(moneyYears({ ...base, today: "2026-12-28" }))).toEqual(["2025", "2024"]);
    expect(names(moneyYears({ ...base, today: "2026-01-31" }))).toEqual(["2024"]);
    expect(names(moneyYears({ ...base, today: "2026-02-01" }))).toEqual(["2025", "2024"]);
    expect(moneyYears({ ...base, today: "2024-12-28" })).toEqual([]);
    expect(moneyYears({ ...base, since: "2001-01-01", today: "2026-12-28" })).toHaveLength(5);
  });

  it("with books: the closed fiscal years, and calendar years beside them that never overlap", () => {
    const fiscalYears = [
      year("2026-07-01", "2027-06-30", "open"),
      year("2025-07-01", "2026-06-30"),
    ];
    const years = moneyYears({ ...base, fiscalYears, today: "2026-12-28" });
    // 2025 shares months with the fiscal year.
    expect(years.map((y) => [y.name, y.inBooks, y.currency])).toEqual([
      ["2025/26", true, "EUR"],
      ["2024", false, "SEK"],
    ]);
  });

  it("an open year is not shown, nor a calendar year in its place", () => {
    const fiscalYears = [year("2025-01-01", "2025-12-31", "open")];
    expect(names(moneyYears({ ...base, fiscalYears, today: "2026-12-28" }))).toEqual(["2024"]);
  });

  it("two fiscal years in one month: the later", () => {
    const fiscalYears = [year("2025-04-15", "2025-12-31"), year("2024-05-15", "2025-04-14")];
    const years = moneyYears({ ...base, since: "2025-01-01", fiscalYears, today: "2026-12-28" });
    expect(years.map((y) => y.startsOn)).toEqual(["2025-04-01"]);
  });
});
