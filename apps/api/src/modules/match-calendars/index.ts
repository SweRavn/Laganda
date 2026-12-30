// SPDX-License-Identifier: AGPL-3.0-only
// Public interface of the match calendars module (P3.43 part A, ADR 0105): a
// team's matches from the calendar link of the federation's system.
export type { CalendarFetch } from "./calendar-fetch.ts";
export { MatchCalendarsModule } from "./match-calendars.module.ts";
export { MATCH_CALENDAR_PERSON_REFERENCES } from "./match-calendars.references.ts";
export { MatchCalendarsService } from "./match-calendars.service.ts";
