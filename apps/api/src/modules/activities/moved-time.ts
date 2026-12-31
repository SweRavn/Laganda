// SPDX-License-Identifier: AGPL-3.0-only
// An activity at another time, decided somewhere else than on its own page:
// by the federation's calendar (P3.43) or between the teams (P3.42 part D).

import { localDate, localTime, type UpdateActivityInput, zonedTime } from "@laganda/shared";

import type { ActivityRow } from "./activities.repository.ts";

const sameTime = (a: Date, b: Date) => a.getTime() === b.getTime();

/**
 * A new time. The gathering keeps its distance to the start, and the last day
 * to answer its days before it and its hour: they are the leader's own, and
 * would be wrong with the old times. A day that has been is not set.
 */
export function movedTo(
  activity: Pick<ActivityRow, "startsAt" | "endsAt" | "meetAt" | "respondBy">,
  startsAt: Date,
  endsAt: Date,
  timeZone: string,
  now: Date,
): UpdateActivityInput {
  const input: UpdateActivityInput = {};
  if (!sameTime(activity.endsAt, endsAt)) input.endsAt = endsAt.toISOString();
  if (sameTime(activity.startsAt, startsAt)) return input;
  const by = startsAt.getTime() - activity.startsAt.getTime();
  input.startsAt = startsAt.toISOString();
  if (activity.meetAt) input.meetAt = new Date(activity.meetAt.getTime() + by).toISOString();
  if (activity.respondBy) {
    const day = (d: Date) => Date.parse(`${localDate(d, timeZone)}T00:00:00Z`);
    const days = day(startsAt) - day(activity.startsAt);
    const on = new Date(day(activity.respondBy) + days).toISOString().slice(0, 10);
    const moved = zonedTime(on, localTime(activity.respondBy, timeZone), timeZone);
    if (moved && moved > now && moved <= startsAt) input.respondBy = moved.toISOString();
    else if (activity.respondBy > startsAt) input.respondBy = null;
  }
  return input;
}
