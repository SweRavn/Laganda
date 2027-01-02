// SPDX-License-Identifier: AGPL-3.0-only
// Only official test numbers: Skatteverket's testpersonnummer (SE) and
// synthetic Tenor test numbers from Skatteetaten (NO, month + 80).
import { describe, expect, it } from "vitest";

import {
  ageOn,
  countryTimeZone,
  dayIn,
  getCountryPack,
  isSupportedCountry,
  NO,
  SE,
  UnsupportedCountryError,
} from "./index.ts";

const TODAY = new Date("2026-06-15T12:00:00Z");

describe("SE personnummer", () => {
  const { personalIdFormat: f } = SE;

  it("parses and normalises the accepted formats", () => {
    for (const input of ["193512208194", "19351220-8194", "351220-8194", " 351220 8194 "]) {
      expect(f.parse(input, TODAY)).toEqual({
        normalized: "193512208194",
        birthDate: "1935-12-20",
        kind: "birth_number",
      });
    }
    expect(f.normalize("800102-2386", TODAY)).toBe("198001022386");
  });

  it("uses the + separator for people aged 100 or more", () => {
    expect(f.normalize("900101-9802", TODAY)).toBe("199001019802");
    expect(f.normalize("900101+9802", TODAY)).toBe("189001019802");
    expect(f.normalize("18900101-9802", TODAY)).toBe("189001019802");
  });

  it("recognises samordningsnummer (day + 60)", () => {
    // Derived from the test number 800102-2386: day + 60, check digit recomputed.
    const parsed = f.parse("800162-2383", TODAY);
    expect(parsed?.kind).toBe("coordination_number");
    expect(parsed?.birthDate).toBe("1980-01-02");
  });

  it("rejects bad checksums, dates and shapes", () => {
    expect(f.isValid("193512208195", TODAY)).toBe(false);
    expect(f.isValid("19351320-8194", TODAY)).toBe(false);
    expect(f.isValid("abc", TODAY)).toBe(false);
    expect(f.isValid("19351220+8194", TODAY)).toBe(false);
    expect(f.normalize("", TODAY)).toBeNull();
  });
});

describe("NO fødselsnummer", () => {
  const { personalIdFormat: f } = NO;

  it("parses synthetic Tenor test numbers (month + 80)", () => {
    expect(f.parse("01811450010", TODAY)).toEqual({
      normalized: "01811450010",
      birthDate: "2014-01-01",
      kind: "test_number",
    });
    expect(f.parse("15817900078", TODAY)?.birthDate).toBe("1979-01-15");
  });

  it("rejects bad check digits and impossible dates", () => {
    expect(f.isValid("01811450011", TODAY)).toBe(false);
    expect(f.isValid("0181145001", TODAY)).toBe(false);
    expect(f.isValid("32811450010", TODAY)).toBe(false);
  });
});

describe("packs", () => {
  it("provide age rules and locale defaults", () => {
    expect(SE.ageRules).toEqual({
      consentAge: 13,
      ownAccountMinAge: 13,
      adultAge: 18,
      childSelfBookingAge: 13,
      publicationAge: 16,
    });
    // P3.11: Norway asks for a consent per picture of a child, from both.
    expect(NO.ageRules.publicationAge).toBe(18);
    expect([SE.childPictures, NO.childPictures]).toEqual(["standing_consent", "unavailable"]);
    expect(NO.localeDefaults).toEqual({
      locale: "nb-NO",
      timeZone: "Europe/Oslo",
      currency: "NOK",
    });
    // P2.6: Sweden forbids a duty that leaves an adult alone with children.
    expect(SE.dutyRules).toEqual({ aloneWithChildren: "forbidden" });
    expect(NO.dutyRules).toEqual({ aloneWithChildren: "allowed" });
    expect(getCountryPack("se")).toBe(SE);
    expect(isSupportedCountry("DK")).toBe(false);
    expect(() => getCountryPack("DK")).toThrow(UnsupportedCountryError);
  });

  it("computes ages", () => {
    expect(ageOn("2013-06-15", "2026-06-15")).toBe(13);
    expect(ageOn("2013-06-16", "2026-06-15")).toBe(12);
    // Born on 29 February: a year older on 1 March in other years, on the day itself in a leap year.
    expect(ageOn("2008-02-29", "2026-02-28")).toBe(17);
    expect(ageOn("2008-02-29", "2026-03-01")).toBe(18);
    expect(ageOn("2008-02-29", "2028-02-28")).toBe(19);
    expect(ageOn("2008-02-29", "2028-02-29")).toBe(20);
    // New Year: one day apart, one year apart.
    expect(ageOn("2009-01-01", "2026-12-31")).toBe(17);
    expect(ageOn("2009-01-01", "2027-01-01")).toBe(18);
  });

  it("counts a day where the country is, not in UTC", () => {
    expect(countryTimeZone("se")).toBe("Europe/Stockholm");
    expect(countryTimeZone("NO")).toBe("Europe/Oslo");
    expect(countryTimeZone("DK")).toBe("Europe/Stockholm");
    // 23:30 and 00:30 in Sweden around a winter and a summer midnight (22:30 UTC both times).
    expect(dayIn(new Date("2026-12-31T22:30:00Z"), "Europe/Stockholm")).toBe("2026-12-31");
    expect(dayIn(new Date("2026-12-31T23:30:00Z"), "Europe/Stockholm")).toBe("2027-01-01");
    expect(dayIn(new Date("2026-06-14T21:30:00Z"), "Europe/Stockholm")).toBe("2026-06-14");
    expect(dayIn(new Date("2026-06-14T22:30:00Z"), "Europe/Stockholm")).toBe("2026-06-15");
    expect(dayIn(new Date("2028-02-28T23:30:00Z"), "Europe/Stockholm")).toBe("2028-02-29");
  });

  it("reads a two-digit year by the country's day on New Year's night", () => {
    // 00:30 on 1 January 2027 in Sweden: somebody born that night is not a hundred years old.
    const night = new Date("2026-12-31T23:30:00Z");
    expect(SE.personalIdFormat.parse("270101-2391", night)?.birthDate).toBe("2027-01-01");
    const evening = new Date("2026-12-31T22:30:00Z");
    expect(SE.personalIdFormat.parse("270101-2391", evening)?.birthDate).toBe("1927-01-01");
  });
});

describe("public holidays (P1.4)", () => {
  it("computes Easter-based and floating Swedish holidays", () => {
    const se = getCountryPack("SE").publicHolidays(2025);
    expect(se).toEqual(
      expect.arrayContaining([
        "2025-04-18", // Långfredagen
        "2025-04-20", // Påskdagen
        "2025-04-21", // Annandag påsk
        "2025-05-29", // Kristi himmelsfärdsdag
        "2025-06-08", // Pingstdagen
        "2025-06-20", // Midsommarafton
        "2025-06-21", // Midsommardagen
        "2025-11-01", // Alla helgons dag
        "2025-12-24",
      ]),
    );
    expect(getCountryPack("SE").publicHolidays(2026)).toEqual(
      expect.arrayContaining([
        "2026-04-03",
        "2026-04-05",
        "2026-06-19",
        "2026-06-20",
        "2026-10-31",
      ]),
    );
  });

  it("computes the Norwegian ones", () => {
    expect(getCountryPack("NO").publicHolidays(2025)).toEqual([
      "2025-01-01",
      "2025-04-17",
      "2025-04-18",
      "2025-04-20",
      "2025-04-21",
      "2025-05-01",
      "2025-05-17",
      "2025-05-29",
      "2025-06-08",
      "2025-06-09",
      "2025-12-25",
      "2025-12-26",
    ]);
  });
});

describe("questions about personal data and breaches (P3.31)", () => {
  it.each([SE, NO])(
    "$code: the times of the regulation, and every text of the documents",
    (pack) => {
      const { answerMonths, extensionMonths, breach } = pack.dataProtection;
      expect([answerMonths, extensionMonths, breach.hours]).toEqual([1, 2, 72]);
      const { authority, people } = breach.documents;
      expect(authority.intro).toMatch(/\{authority\}.*\{address\}/);
      expect(authority.peopleTold).toContain("{date}");
      expect(people.intro).toContain("{club}");
      expect(people.contactText).toContain("{contact}");
      expect(people.complain).toMatch(/\{authority\}.*\{url\}/);
    },
  );
});

describe("organisation numbers (P1.6b)", () => {
  it("accepts and normalises a Swedish organisationsnummer", () => {
    // Synthetic numbers: Luhn-valid, an association (starts with 8).
    expect(getCountryPack("SE").normalizeOrganizationNumber("8020000009")).toBe("802000-0009");
    expect(getCountryPack("SE").normalizeOrganizationNumber("802000-0008")).toBeNull();
    expect(getCountryPack("SE").normalizeOrganizationNumber("801231-1234")).toBeNull();
  });

  it("accepts and normalises a Norwegian organisasjonsnummer", () => {
    // A number with a valid modulus-11 check digit.
    expect(getCountryPack("NO").normalizeOrganizationNumber("970078851")).toBe("970 078 851");
    expect(getCountryPack("NO").normalizeOrganizationNumber("970078852")).toBeNull();
  });
});

describe("film for the team's own learning (P4.1, ADR 0090 decision 14)", () => {
  it.each([SE, NO])("$code: from 13, with the confederation's advice and where it is from", (p) => {
    expect(p.film.learningAge).toBe(13);
    for (const text of Object.values(p.film.advice)) expect(text.length).toBeGreaterThan(40);
    expect(p.film.source.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
