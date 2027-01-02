// SPDX-License-Identifier: AGPL-3.0-only
// @laganda/country-packs: country-specific rules (ADR 0015). The club's
// `country` selects the pack; the core never branches on country codes.

import { NO } from "./no/index.ts";
import { SE } from "./se/index.ts";
import type { CountryPack } from "./types.ts";

export type {
  AccountingRules,
  AccountKind,
  ChartTemplate,
  ChartTemplateAccount,
  ReportSection,
  VatCode,
} from "./accounting.ts";
export {
  addDays,
  kindOfNumber,
  localName,
  retentionCutoff,
  retentionPurgeDate,
  sectionOf,
} from "./accounting.ts";
export type { BudgetCategoryDefault, BudgetCategorySource, BudgetRules } from "./budgets.ts";
export type { CashDeskCategoryDefault, CashDeskRules } from "./cash-desks.ts";
export { mod10CheckDigit } from "./check-digits.ts";
export type { BankAccountKind, InvoicingRules, ReminderStep } from "./invoicing.ts";
export {
  isValidPaymentReference,
  mod11CheckDigit,
  normalizeBankAccount,
  paymentReference,
} from "./invoicing.ts";
export type { PayoutFile, PayoutFileAccount, PayoutFileFormat, PayoutRules } from "./payouts.ts";
export { lastDigits, writePain001 } from "./payouts.ts";
export type {
  AgendaTemplateDefault,
  AgeRules,
  BreachDataKindKey,
  BreachRules,
  CountryPack,
  DataProtectionRules,
  DutyRules,
  FilmRules,
  LocaleDefaults,
  MeetingKind,
  MemberImportRules,
  MileageRate,
  ParsedPersonalId,
  PersonalIdFormat,
  WatchSourceEntry,
} from "./types.ts";
export { dayIn, mileageRatePerKm } from "./types.ts";
export { NO, SE };

export const COUNTRY_PACKS: Readonly<Record<string, CountryPack>> = { SE, NO };

export const SUPPORTED_COUNTRIES = Object.keys(COUNTRY_PACKS) as readonly string[];

export class UnsupportedCountryError extends Error {
  constructor(code: string) {
    super(`no country pack for "${code}"`);
    this.name = "UnsupportedCountryError";
  }
}

export function getCountryPack(code: string): CountryPack {
  const pack = COUNTRY_PACKS[code.toUpperCase()];
  if (!pack) throw new UnsupportedCountryError(code);
  return pack;
}

export const isSupportedCountry = (code: string): boolean => code.toUpperCase() in COUNTRY_PACKS;

/**
 * Age in whole years on a day (both yyyy-mm-dd). The day is the local one
 * where the person's club or country is (`localDate(now, timeZone)`), never
 * the UTC date of an instant: between midnight and 01:00 or 02:00 in Sweden
 * that is still yesterday, and the birthday would come an hour or two late.
 */
export function ageOn(birthDate: string, on: string): number {
  const [y, m, d] = birthDate.split("-").map(Number) as [number, number, number];
  const [ty, tm, td] = on.split("-").map(Number) as [number, number, number];
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}

/** The time zone days are counted in for a country: its pack's, Sweden's without a pack. */
export const countryTimeZone = (country: string): string =>
  (COUNTRY_PACKS[country.toUpperCase()] ?? SE).localeDefaults.timeZone;
