// SPDX-License-Identifier: AGPL-3.0-only
// Today's date where the club is. A page that fills in "today" in a form, or
// says what is late, goes by the club's day as the API does: the server's
// UTC date is yesterday's between midnight and 01:00 in Sweden (02:00 in
// summer), and on New Year's night last year's.

import { localDate } from "@laganda/shared";

import { resolveTimeZone } from "./context.ts";
import { getMyClubs } from "./data.ts";

/** The club's zone from the viewer's own clubs (already read for the menu), else the viewer's. */
export async function clubZone(clubId: string): Promise<string> {
  const mine = await getMyClubs();
  return mine.clubs.find((c) => c.club.id === clubId)?.club.timeZone ?? (await resolveTimeZone());
}

/** Today's date for what has no club (somebody's age on a page of one's own): the viewer's day. */
export async function myToday(now: Date = new Date()): Promise<string> {
  return localDate(now, await resolveTimeZone());
}

/** Today's date (YYYY-MM-DD) in the club's time zone. */
export async function clubToday(clubId: string, now: Date = new Date()): Promise<string> {
  return localDate(now, await clubZone(clubId));
}
