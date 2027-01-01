// SPDX-License-Identifier: AGPL-3.0-only
// Relative times of the demo data ("-6y", "-14mo", "+3d", "now"), resolved
// against the day of seeding, and birth dates that keep ages correct.
//
// Days, years and ages are counted where the demo's clubs are, as the
// product counts them: between midnight there and midnight UTC the two
// differ by a day, and at New Year by a year.

import { addDays, localDate, type RelativeTime } from "@laganda/shared";

/** The demo's clubs are Swedish and Norwegian: one clock. */
export const DEMO_TIME_ZONE = "Europe/Stockholm";

const lastDayOf = (year: number, month: number) =>
  new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

/** The same day of the month `months` away, or that month's last day (31 March - 1 month = 28 February). */
function addMonths(from: Date, months: number): Date {
  const date = new Date(from);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  date.setUTCDate(Math.min(day, lastDayOf(date.getUTCFullYear(), date.getUTCMonth())));
  return date;
}

function parse(time: RelativeTime): { amount: number; unit: "y" | "mo" | "d" } | null {
  if (time === "now") return null;
  const match = /^([+-])(\d+)(y|mo|d)$/.exec(time);
  if (!match) throw new Error(`invalid relative time ${time}`);
  return {
    amount: Number(match[2]) * (match[1] === "-" ? -1 : 1),
    unit: match[3] as "y" | "mo" | "d",
  };
}

export class SeedClock {
  /** The moment the seed runs; every relative time is resolved against it. */
  readonly now: Date;
  /** Today's date (YYYY-MM-DD) where the demo's clubs are. */
  readonly today: string;

  constructor(now: Date = new Date(), timeZone: string = DEMO_TIME_ZONE) {
    this.now = now;
    this.today = localDate(now, timeZone);
  }

  at(time: RelativeTime): Date {
    const step = parse(time);
    if (!step) return new Date(this.now);
    if (step.unit === "d") return new Date(this.now.getTime() + step.amount * 86_400_000);
    return addMonths(this.now, step.unit === "y" ? step.amount * 12 : step.amount);
  }

  /** The past moment, or undefined for "now" (no time travel). */
  past(time: RelativeTime | null | undefined): Date | undefined {
    return time && time !== "now" ? this.at(time) : undefined;
  }

  /** A calendar date (YYYY-MM-DD) relative to today. */
  day(time: RelativeTime): string {
    const step = parse(time);
    if (!step) return this.today;
    if (step.unit === "d") return this.days(step.amount);
    const today = new Date(`${this.today}T00:00:00Z`);
    return addMonths(today, step.unit === "y" ? step.amount * 12 : step.amount)
      .toISOString()
      .slice(0, 10);
  }

  /**
   * Noon of today, as UTC milliseconds: whole days added to it, and its UTC
   * year and month, are the clubs' calendar.
   */
  get noon(): number {
    return Date.parse(`${this.today}T12:00:00Z`);
  }

  /** The calendar date (YYYY-MM-DD) `offset` days from today. */
  days(offset: number): string {
    return addDays(this.today, offset);
  }

  /** Birth date (YYYY-MM-DD) for someone who is `age` today and has their birthday on MM-DD. */
  birthDate(age: number, birthday: string): string {
    const year = this.year(age) - (birthday > this.today.slice(5) ? 1 : 0);
    // 29 February in a non-leap year becomes 28 February.
    const [month, day] = birthday.split("-").map(Number) as [number, number];
    const safeDay = Math.min(day, lastDayOf(year, month - 1));
    return `${year}-${String(month).padStart(2, "0")}-${String(safeDay).padStart(2, "0")}`;
  }

  /** The year `yearsAgo` years before the year of seeding. */
  year(yearsAgo: number): number {
    return Number(this.today.slice(0, 4)) - yearsAgo;
  }
}
