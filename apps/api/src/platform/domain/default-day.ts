// SPDX-License-Identifier: AGPL-3.0-only
// Today's date for what has no club: where the deployment's default country
// is (DEFAULT_COUNTRY). With a club at hand, use the club's own day,
// `localDate(now, club.timeZone)`. Never the UTC date: between midnight and
// 01:00 in Sweden (02:00 in summer) that is still yesterday, so a birthday
// would come late, and on New Year's night the year would be last year's.

import { countryTimeZone } from "@laganda/country-packs";
import { localDate } from "@laganda/shared";

let timeZone = countryTimeZone("SE");

/** Set at start-up by the API. */
export function setDefaultCountry(country: string): void {
  timeZone = countryTimeZone(country);
}

/** Today's date (YYYY-MM-DD) in the default country. */
export const defaultToday = (now: Date = new Date()): string => localDate(now, timeZone);

/** The year it is in the default country. */
export const defaultYear = (now: Date = new Date()): number =>
  Number(defaultToday(now).slice(0, 4));
