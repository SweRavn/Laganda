// SPDX-License-Identifier: AGPL-3.0-only
import type { Redis } from "ioredis";
import { describe, expect, it } from "vitest";

import { countActivePeople, cpuPercent, parseCores, parseCpu, parseMemory } from "./statistics.ts";

const STAT = `cpu  1000 50 450 8000 500 0 0 0 0 0
cpu0 500 25 225 4000 250 0 0 0 0 0
cpu1 500 25 225 4000 250 0 0 0 0 0
intr 12345
`;

describe("the machine's figures", () => {
  it("are read from /proc/stat and /proc/meminfo", () => {
    expect(parseCpu(STAT)).toEqual({ total: 10_000, idle: 8500 });
    expect(parseCores(STAT)).toBe(2);
    expect(parseCpu("nothing")).toBeNull();
    expect(
      parseMemory("MemTotal:       16000000 kB\nMemFree:  100 kB\nMemAvailable:    6000000 kB\n"),
    ).toEqual({ total: 16_384_000_000, available: 6_144_000_000 });
    expect(parseMemory("MemTotal: 1 kB\n")).toBeNull();
  });

  it("give the share of the processors that worked between two readings", () => {
    expect(cpuPercent({ total: 10_000, idle: 8500 }, { total: 11_000, idle: 9200 })).toBe(30);
    // The machine started again, or nothing to compare with.
    expect(cpuPercent({ total: 10_000, idle: 8500 }, { total: 100, idle: 90 })).toBeNull();
    expect(cpuPercent(null, { total: 100, idle: 90 })).toBeNull();
    expect(cpuPercent({ total: 100, idle: 90 }, { total: 100, idle: 90 })).toBeNull();
  });
});

/** As much of Valkey as the count uses: the keys in two pages, and each person's sessions. */
function fakeValkey(people: Record<string, string[]>): Redis {
  const keys = Object.keys(people);
  const half = Math.ceil(keys.length / 2);
  return {
    scan: (cursor: string, _match: string, pattern: string) => {
      expect(pattern).toBe("bff:person-sessions:*");
      return Promise.resolve(cursor === "0" ? ["7", keys.slice(0, half)] : ["0", keys.slice(half)]);
    },
    pipeline: () => {
      const asked: string[] = [];
      const pipeline = {
        hvals: (key: string) => {
          asked.push(key);
          return pipeline;
        },
        exec: () => Promise.resolve(asked.map((key) => [null, people[key]])),
      };
      return pipeline;
    },
  } as unknown as Redis;
}

describe("active people", () => {
  it("are those with a session used during the last 24 hours, as a number", async () => {
    const now = Date.UTC(2027, 0, 2, 0, 13);
    const session = (lastSeenAt: string) =>
      JSON.stringify({ id: "h", createdAt: "2026-12-01T00:00:00.000Z", lastSeenAt, device: "x" });
    const valkey = fakeValkey({
      "bff:person-sessions:a": [
        session("2027-01-01T18:00:00.000Z"),
        session("2026-12-20T18:00:00.000Z"),
      ],
      "bff:person-sessions:b": [session("2027-01-01T00:12:59.000Z")],
      "bff:person-sessions:c": [session("2027-01-02T00:05:00.000Z")],
      "bff:person-sessions:d": [],
      "bff:person-sessions:e": ["not json"],
    });
    expect(await countActivePeople(valkey, now)).toBe(2);
    expect(await countActivePeople(undefined, now)).toBeNull();
  });
});
