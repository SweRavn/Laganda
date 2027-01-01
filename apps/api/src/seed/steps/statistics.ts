// SPDX-License-Identifier: AGPL-3.0-only
// Statistics for the operator (P3.48, ADR 0109), as the host's service
// and the worker leave them on an installation that is a year and a half old:
// the server's figures every five minutes for 14 days, per hour for 90 days
// and per day since the start; the numbers of clubs and people per day, with
// the first days under five; the requests by web, iPhone and Android; and
// (part B) the functions opened and the repeated presses of the last 90 days,
// a tenth of the functions hardly ever.
// Made up from the clock alone, so the page at /ops/statistics shows something
// in development: nobody is in them, as in the real ones.

import { USE_TOPICS } from "../../modules/statistics/use-names.ts";
import type { DemoStep } from "../environment.ts";

/** Days since the installation started. */
const AGE_DAYS = 548;

/** A number 0–99 that depends on the time only. */
const noise = (t: string, salt: string) => `(abs(hashtext('${salt}' || ${t}::text)) % 100)`;

/** Busy in the evening, quiet at night, with a peak now and then. */
const cpu = (t: string) => `least(97, greatest(2, 9
  + 34 * greatest(0, sin((extract(hour FROM ${t}) + extract(minute FROM ${t}) / 60 - 11) / 24 * 2 * pi()))
  + ${noise(t, "c")} / 9.0 + CASE WHEN ${noise(t, "p")} = 0 THEN 38 ELSE 0 END))`;

/** What a row of each table holds beside its time: 4 processors, 8 GB, 160 GB that slowly fills. */
const figures = (t: string, seconds: number) => `
  (c)::real, (c * 0.045)::real, (8e9)::bigint, (8e9 * (0.62 - c / 300))::bigint, (160e9)::bigint,
  (160e9 * 0.12 + extract(epoch FROM now() - ${t}) * 900)::bigint,
  ((4e3 + c * 9e2) * ${seconds})::bigint, ((2e4 + c * 6e3) * ${seconds})::bigint`;

const SERVER = `
  INSERT INTO ops.statistics_samples (sampled_at, source, seconds, cores, cpu_percent, load,
    memory_total_bytes, memory_available_bytes, disk_total_bytes, disk_free_bytes,
    network_in_bytes, network_out_bytes)
  SELECT t, 'host', 300, 4, ${figures("t", 300)}
  FROM (SELECT t, ${cpu("t")} AS c FROM generate_series(
      date_bin('5 minutes', now(), '2000-01-01') - interval '14 days' + interval '5 minutes',
      -- The night between the fourth and the third day before: the host's service was off.
      date_bin('5 minutes', now(), '2000-01-01'), interval '5 minutes') t
    WHERE t NOT BETWEEN date_trunc('day', now()) - interval '3 days' - interval '2 hours'
      AND date_trunc('day', now()) - interval '3 days' + interval '3 hours') s;
  INSERT INTO ops.statistics_hours (hour, samples, host_samples, seconds, cpu_percent_max,
    cpu_percent, load, memory_total_bytes, memory_available_bytes, disk_total_bytes,
    disk_free_bytes, network_in_bytes, network_out_bytes)
  SELECT t, 12, 12, 3600, least(100, c + 14), ${figures("t", 3600)}
  FROM (SELECT t, ${cpu("t")} AS c FROM generate_series(date_trunc('hour', now()) - interval '90 days',
      date_trunc('hour', now()), interval '1 hour') t
    WHERE t NOT BETWEEN date_trunc('day', now()) - interval '3 days' - interval '2 hours'
      AND date_trunc('day', now()) - interval '3 days' + interval '3 hours') s;
  INSERT INTO ops.statistics_days (day, samples, host_samples, seconds, cpu_percent_max,
    cpu_percent, load, memory_total_bytes, memory_available_bytes, disk_total_bytes,
    disk_free_bytes, network_in_bytes, network_out_bytes)
  SELECT t::date, 288, 288, 86400, least(100, c + 55), ${figures("t", 86_400)}
  FROM (SELECT t, 8 + ${noise("t", "d")} / 8.0 + (${AGE_DAYS} - extract(day FROM now() - t)) / 60.0 AS c
    FROM generate_series(date_trunc('day', now()) - interval '${AGE_DAYS} days',
      date_trunc('day', now()), interval '1 day') t) s;`;

// Two clubs for the first weeks (so the first month is "fewer than 5"), then
// growth to some sixty; more people on the days with matches.
const COUNTS = `
  INSERT INTO ops.statistics_counts (day, clubs, accounts, active_people, logins)
  SELECT d, clubs, clubs * 38 + n / 3,
    (clubs * 38 * (0.16 + CASE WHEN extract(isodow FROM d) >= 6 THEN 0.09 ELSE 0 END) + n / 2)::int,
    (clubs * 38 * (0.03 + CASE WHEN extract(isodow FROM d) = 1 THEN 0.02 ELSE 0 END) + n / 12)::int
  FROM (SELECT t::date AS d, (2 + greatest(0, ${AGE_DAYS} - 45 - extract(day FROM now() - t)) / 8.5)::int AS clubs,
      ${noise("t", "n")} AS n
    FROM generate_series(date_trunc('day', now()) - interval '${AGE_DAYS} days',
      date_trunc('day', now()) - interval '1 day', interval '1 day') t) s;
  INSERT INTO ops.statistics_requests (day, platform, requests)
  SELECT d, p.platform, (clubs * p.each * (0.8 + n / 250.0))::bigint
  FROM (SELECT t::date AS d, (2 + greatest(0, ${AGE_DAYS} - 45 - extract(day FROM now() - t)) / 8.5)::int AS clubs,
      ${noise("t", "r")} AS n
    FROM generate_series(date_trunc('day', now()) - interval '${AGE_DAYS} days',
      date_trunc('day', now()), interval '1 day') t) s
  -- The Android app came half a year after the start; before that, nothing is counted as none.
  JOIN (VALUES ('web', 520), ('ios', 410), ('android', 260), ('other', 35)) AS p(platform, each)
    ON p.platform <> 'android' OR s.d > (now() - interval '${AGE_DAYS - 180} days')::date
  ON CONFLICT (day, platform) DO UPDATE SET requests = excluded.requests;`;

/** Where somebody pressed again and again, and how often per day at most: real names from the source. */
const PRESSES = [
  ["web", "activities.answer", "activity-save", 3],
  ["web", "chat.room", "chat-send", 2],
  ["web", "account.profile", "contact-save", 1],
  ["web", "bookings.mine", "other", 1],
  ["ios", "chat.room", "chat-send", 2],
  ["android", "chat.room", "chat-send", 4],
  ["android", "schedule.mine", "other", 1],
] as const;
const quoted = (words: readonly (string | number)[]) =>
  words.map((word) => (typeof word === "number" ? word : `'${word}'`)).join(", ");

/** Every function has its own liking (0–99); most openings go to a handful of them. */
const USE = `
  INSERT INTO ops.statistics_use (day, platform, topic, times)
  SELECT day, platform, topic, times FROM (
    SELECT t::date AS day, p.platform, topic,
      (p.part * power(${noise("topic", "u")} / 100.0, 5) * 320 * (0.5 + ${noise("(t || topic)", "v")} / 100.0)
        + CASE WHEN ${noise("topic", "u")} > 10 AND ${noise("(t || topic || platform)", "w")} < 4 THEN 1 ELSE 0 END)::int AS times
    FROM unnest(ARRAY[${quoted(USE_TOPICS)}]) topic
    CROSS JOIN (VALUES ('web', 1.0), ('ios', 0.8), ('android', 0.5)) AS p(platform, part)
    CROSS JOIN generate_series(date_trunc('day', now()) - interval '89 days',
      date_trunc('day', now()), interval '1 day') t) s
  WHERE times > 0
  ON CONFLICT (day, platform, topic) DO UPDATE SET times = excluded.times;
  INSERT INTO ops.statistics_presses (day, platform, topic, control, times)
  SELECT t::date, platform, topic, control, 1 + ${noise("(t || topic || platform)", "x")} % most
  FROM (VALUES ${PRESSES.map((row) => `(${quoted(row)})`).join(", ")}) AS c(platform, topic, control, most)
  CROSS JOIN generate_series(date_trunc('day', now()) - interval '89 days',
    date_trunc('day', now()), interval '1 day') t
  WHERE ${noise("(t || topic || platform)", "y")} < 12 * most
  ON CONFLICT (day, platform, topic, control) DO UPDATE SET times = excluded.times;`;

export const statisticsDemoStep: DemoStep = {
  name: "statistics",
  async run(env) {
    await env.admin(SERVER);
    await env.admin(COUNTS);
    await env.admin(USE);
  },
};
