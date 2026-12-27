// SPDX-License-Identifier: AGPL-3.0-only
import { getCountryPack } from "@laganda/country-packs";
import { BREACH_DATA_KINDS } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { authorityLetter, type LetterFacts, peopleLetter } from "./breach-letters.ts";

const facts = (country: "SE" | "NO", change: Partial<LetterFacts["row"]> = {}): LetterFacts => {
  const { authority, breach } = getCountryPack(country).dataProtection;
  return {
    row: {
      id: "0193a000-0000-7000-8000-000000000001",
      clubId: "0193a000-0000-7000-8000-000000000002",
      source: "club",
      operatorTexts: null,
      happenedAt: null,
      knownAt: new Date("2026-03-01T10:00:00Z"),
      dueAt: new Date("2026-03-04T10:00:00Z"),
      dataKinds: ["children", "health"],
      peopleCount: 12,
      risk: "high",
      detailsSealed: null,
      authority: "told",
      authorityAt: new Date("2026-03-02T10:00:00Z"),
      people: "undecided",
      peopleAt: null,
      state: "open",
      closedAt: null,
      ...change,
    },
    details: {
      what: "A list went to {contact} $& the wrong address",
      consequences: null,
      measures: "Asked them to delete it",
      authorityReason: "It was a holiday",
      peopleReason: null,
    },
    club: { name: "Testklubben", organizationNumber: null, timeZone: "Europe/Stockholm" },
    reference: "ABCD1234",
    authority,
    rules: breach,
  };
};

it("every country has words for each kind of data", () => {
  for (const country of ["SE", "NO"] as const) {
    const { dataKinds } = getCountryPack(country).dataProtection.breach.documents;
    expect(Object.keys(dataKinds).toSorted()).toEqual([...BREACH_DATA_KINDS].toSorted());
  }
});

describe("the text for the authority", () => {
  it("has the authority of the country, the facts, and says what is missing", () => {
    for (const country of ["SE", "NO"] as const) {
      const { authority, breach } = getCountryPack(country).dataProtection;
      const text = authorityLetter(facts(country));
      expect(text).toContain(authority.name);
      expect(text).toContain(authority.address);
      expect(text).toContain("ABCD1234");
      expect(text).toContain(breach.documents.dataKinds.children);
      expect(text).toContain("{contact} $& the wrong address");
      expect(text).toContain(breach.documents.missing);
      // In time: nothing about being late.
      expect(text).not.toContain(breach.documents.authority.labels.late);
    }
  });

  it("asks why it is late after the last hour, and never answers with why not", () => {
    const { breach } = getCountryPack("SE").dataProtection;
    const late = authorityLetter(facts("SE", { authorityAt: new Date("2026-03-05T10:00:00Z") }));
    expect(late).toContain(`${breach.documents.authority.labels.late}\nIt was a holiday`);
    const undecided = authorityLetter(facts("SE", { authority: "undecided", authorityAt: null }));
    expect(undecided).toContain(
      `${breach.documents.authority.labels.late}\n${breach.documents.missing}`,
    );
  });

  it("writes times in the club's time zone", () => {
    expect(authorityLetter(facts("SE"))).toContain("11:00");
  });
});

it("the text for those affected says what they can do and where to complain", () => {
  const { authority } = getCountryPack("NO").dataProtection;
  const text = peopleLetter(facts("NO"));
  expect(text).toContain("Testklubben");
  expect(text).toContain(authority.url);
  expect(text).not.toContain("ABCD1234");
});
