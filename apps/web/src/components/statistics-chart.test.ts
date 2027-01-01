// SPDX-License-Identifier: AGPL-3.0-only
import type { StatisticsDay, StatisticsServerPoint } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { countRows, drawn, linePath, niceMax, rowStart, serverRows } from "./statistics-chart.ts";

const MINUTE = 60_000;
const span = { from: 0, to: 300 * MINUTE, max: 100, gap: 7.5 * MINUTE };

describe("the charts of the statistics", () => {
  it("draw a line through the points, and break it where a figure is missing", () => {
    const path = linePath(
      [
        { t: 0, v: 0 },
        { t: 5 * MINUTE, v: 50 },
        { t: 10 * MINUTE, v: null },
        { t: 15 * MINUTE, v: 100 },
        // Nothing for an hour: no line across it, and a point alone is a dot.
        { t: 75 * MINUTE, v: 25 },
        { t: 300 * MINUTE, v: 500 },
      ],
      span,
    );
    expect(path).toBe("M0 100L5 50M15 0h0.01M75 75h0.01M300 0h0.01");
    expect(linePath([{ t: 0, v: null }], span)).toBe("");
  });

  it("give a long line eighty points at most, and keep its peaks", () => {
    const points = Array.from({ length: 300 }, (_, i) => ({
      t: i * MINUTE,
      v: i === 151 ? 100 : i >= 200 && i < 220 ? null : 10,
    }));
    const path = linePath(points, { ...span, gap: 1.5 * MINUTE });
    // Two runs, one on each side of the twenty minutes without figures.
    expect(path.match(/M/g)).toHaveLength(2);
    expect(path.match(/[ML]/g)!.length).toBeLessThanOrEqual(80);
    // The one high minute is still the top of the drawing.
    expect(path).toContain("L151.9 0L");
    expect(path).toContain("L148.1 90L");
  });

  it("choose a round top for the scale", () => {
    expect([0, 3, 17, 100, 101, 4999].map((n) => niceMax(n))).toEqual([1, 5, 20, 100, 200, 5000]);
    expect(niceMax(3000, 1024)).toBe(4096);
    expect(niceMax(900 * 1024, 1024)).toBe(1024 * 1024);
  });

  it("know the start of an hour, a day, a week and a month", () => {
    const t = Date.UTC(2027, 0, 1, 13, 37); // A Friday.
    expect(new Date(rowStart(t, "hour")).toISOString()).toBe("2027-01-01T13:00:00.000Z");
    expect(new Date(rowStart(t, "day")).toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(new Date(rowStart(t, "week")).toISOString()).toBe("2026-12-28T00:00:00.000Z");
    expect(new Date(rowStart(t, "month")).toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("sum the server's points up for the table", () => {
    const point = (at: string, more: Partial<StatisticsServerPoint>): StatisticsServerPoint => ({
      at,
      seconds: 300,
      source: "host",
      cpuPercent: null,
      cpuPercentMax: null,
      load: null,
      memoryTotalBytes: 8,
      memoryAvailableBytes: null,
      diskTotalBytes: 100,
      diskFreeBytes: null,
      networkInBytes: null,
      networkOutBytes: null,
      ...more,
    });
    const rows = serverRows(
      [
        point("2027-01-01T10:00:00Z", {
          cpuPercent: 10,
          cpuPercentMax: 10,
          memoryAvailableBytes: 5,
        }),
        point("2027-01-01T10:05:00Z", {
          seconds: 900,
          cpuPercent: 50,
          cpuPercentMax: 90,
          memoryAvailableBytes: 2,
          diskFreeBytes: 40,
          networkInBytes: 7,
        }),
        point("2027-01-01T11:00:00Z", { diskFreeBytes: 30, networkInBytes: 1, networkOutBytes: 2 }),
      ],
      "hour",
    );
    expect(rows).toEqual([
      {
        t: Date.UTC(2027, 0, 1, 10),
        cpu: 40,
        cpuMax: 90,
        memoryUsed: 6,
        memoryTotal: 8,
        diskFree: 40,
        diskTotal: 100,
        networkIn: 7,
        networkOut: null,
      },
      {
        t: Date.UTC(2027, 0, 1, 11),
        cpu: null,
        cpuMax: null,
        memoryUsed: null,
        memoryTotal: null,
        diskFree: 30,
        diskTotal: 100,
        networkIn: 1,
        networkOut: 2,
      },
    ]);
  });

  it("make weeks of days from what was given only: a day under five adds nothing", () => {
    const days = (["few", 10, null, 20, "few"] as const).map((logins, index): StatisticsDay => ({
      day: ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"][index]!,
      clubs: index === 4 ? 7 : "few",
      accounts: null,
      activePeople: "few",
      logins,
      requests: { web: null, ios: null, android: null, other: null },
    }));
    expect(days.map((d) => d.day)).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
    ]);
    const week = Date.UTC(2026, 11, 28);
    expect(countRows(days, (d) => d.logins, "average")).toEqual([{ t: week, v: 15 }]);
    expect(countRows(days, (d) => d.clubs, "last")).toEqual([{ t: week, v: 7 }]);
    expect(countRows(days, (d) => d.activePeople, "average")).toEqual([{ t: week, v: "few" }]);
    expect(countRows(days, (d) => d.accounts, "last")).toEqual([{ t: week, v: null }]);
    // By month: December's four days and January's one.
    expect(countRows(days, (d) => d.logins, "average", "month")).toEqual([
      { t: Date.UTC(2026, 11, 1), v: 15 },
      { t: Date.UTC(2027, 0, 1), v: "few" },
    ]);
    const each = countRows(days, (d) => d.logins, false);
    expect(each.map((r) => r.v)).toEqual(["few", 10, null, 20, "few"]);
    // Only numbers are drawn.
    expect(drawn(each).map((p) => p.v)).toEqual([null, 10, null, 20, null]);
  });
});
