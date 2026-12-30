// SPDX-License-Identifier: AGPL-3.0-only
// The demo's match calendar (P3.43 part A, docs/seed-data.md): SVK's Herr
// senior follows a made-up calendar, docs/demodata/feeds/matcher-*.ics,
// through the service as Anna would. The calendar was first read as it was a
// while ago (Lerums an hour earlier, and a match against Dalens VK that
// is no longer in it) and then as it is: two of the team's matches were
// linked, two came in, one has moved and one the leaders are asked about.
//
// Nothing is fetched while seeding. The file's matches are in 2036, so that
// it can always be tried by hand; here they are moved to the coming weeks.
// The job leaves the seeded link alone (its next check is a year away), or
// it would move the matches to 2036; "Hämta nu" does just that.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { sql, type TenantContext } from "@laganda/db";

import { MatchCalendarsService } from "../../modules/match-calendars/index.ts";
import { demoDataDir } from "../demodata.ts";
import type { DemoStep } from "../environment.ts";

const DAY_MS = 86_400_000;
const FILE = "matcher-strandviken-herr.ics";
const FIRST_DAY = Date.parse("2036-01-05T00:00:00Z");

/** The file's calendar with its first match on this day (YYYY-MM-DD). */
function calendarFrom(day: string, change: (text: string) => string = (t) => t): string {
  const days = Math.round((Date.parse(`${day}T00:00:00Z`) - FIRST_DAY) / DAY_MS);
  return change(readFileSync(join(demoDataDir(), "feeds", FILE), "utf8")).replace(
    /^(DTSTART|DTEND):(\d{4})(\d{2})(\d{2})T/gm,
    (_line, name: string, y: string, m: string, d: string) => {
      const moved = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)) + days * DAY_MS);
      return `${name}:${moved.toISOString().slice(0, 10).replaceAll("-", "")}T`;
    },
  );
}

/** As it was before: one match an hour earlier, and one more. */
const before = (text: string) =>
  text
    .replace("20360119T130000Z", "20360119T120000Z")
    .replace("20360119T143000Z", "20360119T133000Z")
    .replace(
      "END:VCALENDAR",
      [
        "BEGIN:VEVENT",
        "UID:match-5@feeds.laganda.localhost",
        "DTSTART:20360202T110000Z",
        "DTEND:20360202T123000Z",
        "SUMMARY:Dalens VK - Strandvikens VK",
        "LOCATION:Dalahallen",
        "URL:https://feeds.laganda.localhost/match/5",
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\r\n"),
    );

export const matchCalendarsDemoStep: DemoStep = {
  name: "match-calendars",
  async run(env, _data, core) {
    const [personId, clubId, groupId] = ["anna", "svk", "svk-herr"].map((k) => core.ids.get(k)!);
    const anna: TenantContext = {
      actorKind: "person",
      personId: personId!,
      clubId: clubId!,
      requestId: "seed:match-calendars",
    };
    // The first of the team's own coming matches (steps/activities.ts).
    const first = env.clock.day("+5d");
    let body = calendarFrom(first, before);
    let now = env.clock.now.getTime();
    const calendars = new MatchCalendarsService(env.db, {
      activities: env.services.activities,
      clubs: env.services.clubs,
      profiles: env.services.activityProfiles,
      encryption: env.services.encryption,
      fetch: () => Promise.resolve({ status: 200, headers: {}, body: Buffer.from(body) }),
      now: () => new Date(now),
    });
    const seen = await calendars.preview(anna, groupId!, {
      address: `https://feeds.laganda.localhost/${FILE}`,
    });
    const calendar = await calendars.connect(anna, groupId!, {
      token: seen.token,
      teamName: "Strandvikens VK",
      leaveOut: [],
    });
    now += 10 * 60_000;
    body = calendarFrom(first);
    await calendars.checkNow(anna, { groupId: groupId!, calendarId: calendar.id });
    await env.db.withSystem("seed:match-calendars", {}, (tx) =>
      tx.execute(sql`
        UPDATE public.match_calendar_sources SET next_fetch_at = now() + interval '1 year'`),
    );
  },
};
