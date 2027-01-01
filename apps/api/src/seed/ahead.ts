// SPDX-License-Identifier: AGPL-3.0-only
// pnpm db:ahead [--days n]: `pnpm db:reset` as it will go on each of the
// coming days (seven unless told otherwise), at noon and half an hour before
// midnight UTC, when it is already tomorrow where the demo's clubs are. The
// demo is made of dates counted from today: weekdays, the turn of the month
// and of the year, summer time. What fails on some day fails here first, a
// week before it stops everybody's `pnpm db:reset` (Nightly runs this).
//
// pnpm db:ahead --at <ISO time>: one run at that time.
//
// Only this process's clock is moved (shifted-clock.ts); PostgreSQL keeps
// its own, which the seed tolerates for some days but not for months. The
// development database is reset for every run, and once more at the end
// with the real clock.

/* eslint-disable no-console -- a command-line tool; prints no personal data */

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const DAY_MS = 86_400_000;
const file = (name: string) => fileURLToPath(new URL(name, import.meta.url));

function times(argv: string[]): Date[] {
  const value = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const at = value("--at");
  if (at) {
    const time = new Date(at);
    if (Number.isNaN(time.getTime())) throw new Error(`--at ${at} is not a time`);
    return [time];
  }
  const days = Number(value("--days") ?? 7);
  if (!Number.isInteger(days) || days < 1 || days > 14) {
    throw new Error("--days is a number of days from 1 to 14");
  }
  const midnight = new Date().setUTCHours(0, 0, 0, 0);
  return Array.from({ length: days }, (_, i) => midnight + (i + 1) * DAY_MS).flatMap((day) => [
    new Date(day + 12 * 3_600_000),
    new Date(day + 23.5 * 3_600_000),
  ]);
}

/** `pnpm db:reset` with the clock at `time` (the real clock without one); its output when it fails. */
function reset(time: Date | null): string | null {
  const shifted = time
    ? ["--import", file("./shifted-clock.js"), "--enable-source-maps"]
    : ["--enable-source-maps"];
  const run = spawnSync(process.execPath, [...shifted, file("./cli.js"), "reset"], {
    encoding: "utf8",
    env: {
      ...process.env,
      ...(time ? { SEED_CLOCK_OFFSET_MS: String(time.getTime() - Date.now()) } : {}),
    },
  });
  if (run.status === 0) return null;
  // The end of it: the step that failed and why.
  return `${run.stdout}${run.stderr}`.trim().split("\n").slice(-12).join("\n");
}

function main(argv: string[]): number {
  const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
  let failed = 0;
  for (const time of times(argv)) {
    const label = `${weekday.format(time)} ${time.toISOString().slice(0, 16)}Z`;
    const problem = reset(time);
    console.log(problem ? `FAILED ${label}\n${problem}\n` : `ok     ${label}`);
    if (problem) failed += 1;
  }
  const problem = reset(null);
  if (problem) console.log(`FAILED with the real clock\n${problem}`);
  return failed > 0 || problem ? 1 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
