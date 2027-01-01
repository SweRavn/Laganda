// SPDX-License-Identifier: AGPL-3.0-only
// Requests per day and platform (P3.48, ADR 0109), counted in this process's
// memory: a request costs an addition, never a statement. The statistics
// module takes the sums about once a minute and adds them to the database;
// what a process had not handed over when it died is lost. The platform is
// what the client says it is (web, ios, android) and nothing else is read:
// no address, no account, no version.
import { type StatisticsPlatform, statisticsPlatform } from "@laganda/shared";

const DAY_MS = 86_400_000;

let dayNumber = -1;
let day = "";
let counts = new Map<string, number>();

export interface RequestCount {
  /** UTC. */
  day: string;
  platform: StatisticsPlatform;
  requests: number;
}

export function countRequest(header: string | string[] | undefined, now = Date.now()): void {
  const today = Math.floor(now / DAY_MS);
  if (today !== dayNumber) {
    dayNumber = today;
    day = new Date(now).toISOString().slice(0, 10);
  }
  const key = `${day} ${statisticsPlatform(header)}`;
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

/** What has been counted since the last time, which is then forgotten. */
export function takeRequestCounts(): RequestCount[] {
  const taken = counts;
  counts = new Map();
  return [...taken].map(([key, requests]) => {
    const [at = "", platform] = key.split(" ");
    return { day: at, platform: platform as StatisticsPlatform, requests };
  });
}

/** Puts back what could not be written, to try once more. */
export function returnRequestCounts(rows: readonly RequestCount[]): void {
  for (const row of rows) {
    const key = `${row.day} ${row.platform}`;
    counts.set(key, (counts.get(key) ?? 0) + row.requests);
  }
}
