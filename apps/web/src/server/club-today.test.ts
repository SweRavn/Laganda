// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it, vi } from "vitest";

const getMyClubs = vi.fn();
const resolveTimeZone = vi.fn();
vi.mock("./data.ts", () => ({ getMyClubs }));
vi.mock("./context.ts", () => ({ resolveTimeZone }));

const { clubToday } = await import("./club-today.ts");

const CLUB = "0199a000-0000-7000-8001-000000000001";

beforeEach(() => {
  getMyClubs.mockResolvedValue({ clubs: [{ club: { id: CLUB, timeZone: "Europe/Stockholm" } }] });
  resolveTimeZone.mockResolvedValue("UTC");
});

describe("clubToday", () => {
  it("is the club's day, which after midnight there is not the UTC day", async () => {
    // Ten past midnight on New Year's Day in Sweden.
    expect(await clubToday(CLUB, new Date("2026-12-31T23:10:00Z"))).toBe("2027-01-01");
    expect(await clubToday(CLUB, new Date("2026-12-31T22:50:00Z"))).toBe("2026-12-31");
    // Summer time: two hours.
    expect(await clubToday(CLUB, new Date("2027-06-30T22:10:00Z"))).toBe("2027-07-01");
    expect(await clubToday(CLUB, new Date("2027-06-30T12:00:00Z"))).toBe("2027-06-30");
  });

  it("goes by the viewer's zone for a club that is not theirs", async () => {
    const other = "0199a000-0000-7000-8001-000000000002";
    expect(await clubToday(other, new Date("2026-12-31T23:10:00Z"))).toBe("2026-12-31");
  });
});
