// SPDX-License-Identifier: AGPL-3.0-only
// The dates in a screenshot (P3.14 part D). The demo data follows today, so
// a date would make every picture new every week. They are moved a whole
// number of weeks to the first week of March 2027: the weekday still fits.

import type { Locale } from "@laganda/i18n";

const DAY = 86_400_000;
/** A Monday. */
const REFERENCE = Date.UTC(2027, 2, 1);
/** Further away than this it is no demo date but a birthday or a season: left alone. */
const NEAR = 200 * DAY;

const TAGS: Record<Locale, string> = { sv: "sv-SE", en: "en-GB", nb: "nb-NO" };

const midnight = (now: Date): number =>
  Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
const mondayOf = (time: number): number => time - ((new Date(time).getUTCDay() + 6) % 7) * DAY;

const iso = (time: number) => new Date(time).toISOString().slice(0, 10);

/** As the pages write them: "jan." with its full stop, "mars" without. */
const months = (locale: Locale, month: "long" | "short"): string[] =>
  Array.from(
    { length: 12 },
    (_, m) =>
      new Intl.DateTimeFormat(TAGS[locale], { month, day: "numeric", timeZone: "UTC" })
        .formatToParts(Date.UTC(2027, m, 1))
        .find((p) => p.type === "month")!.value,
  );

/** The text with its dates moved; the same text when it has none. */
export function moveDates(text: string, locale: Locale, now: Date): string {
  const today = midnight(now);
  const by = REFERENCE - mondayOf(today);
  const near = (time: number) => Math.abs(time - today) <= NEAR;
  const long = months(locale, "long");
  const short = months(locale, "short");
  const bare = (name: string) => name.replace(/\.$/, "").toLowerCase();
  const names = [...new Set([...long, ...short].map(bare))]
    .sort((a, b) => b.length - a.length)
    .join("|");
  return text
    .replace(/\b(\d{4})-(\d\d)-(\d\d)\b/g, (whole) => {
      const time = Date.parse(`${whole}T00:00:00Z`);
      return Number.isFinite(time) && near(time) ? iso(time + by) : whole;
    })
    .replace(
      new RegExp(`(?<!\\d)(\\d{1,2})(\\.?\\s)(${names})(?!\\p{L})(\\.?)(?:(\\s)(\\d{4}))?`, "giu"),
      (whole, day: string, gap: string, name: string, dot: string, space = "", year = "") => {
        const lower = name.toLowerCase();
        const isLong = long.some((m) => bare(m) === lower);
        const month = (isLong ? long : short).findIndex((m) => bare(m) === lower);
        // Without a year it is the nearest one.
        const thisYear = now.getUTCFullYear();
        const time = (year ? [Number(year)] : [thisYear - 1, thisYear, thisYear + 1])
          .map((y) => Date.UTC(y, month, Number(day)))
          .reduce((a, b) => (Math.abs(b - today) < Math.abs(a - today) ? b : a));
        if (!near(time)) return whole;
        const to = new Date(time + by);
        const moved = (isLong ? long : short)[to.getUTCMonth()]!;
        const upper = name[0] === name[0]!.toUpperCase();
        const cased = upper ? moved[0]!.toUpperCase() + moved.slice(1) : moved;
        return `${to.getUTCDate()}${gap}${cased}${isLong ? dot : ""}${space}${year && to.getUTCFullYear()}`;
      },
    );
}
