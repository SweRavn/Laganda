// SPDX-License-Identifier: AGPL-3.0-only
// Texts that have been wrong before: the number and the words agree,
// quotation marks are the language's own, and two pages that do different
// things have different titles.

import { IntlMessageFormat } from "intl-messageformat";
import { describe, expect, it } from "vitest";

import { type Catalogue, catalogues, translate } from "./index.ts";

const LOCALES = ["sv", "en", "nb"] as const;

/** The quotation marks that are not the language's own: ”…”, “…” and «…». */
const FOREIGN = { sv: /["“„«»]/, en: /["„«»]/, nb: /["“”„]/ } as const;

function* messages(node: Catalogue, path = ""): Generator<[string, string]> {
  for (const [name, value] of Object.entries(node)) {
    const key = path ? `${path}.${name}` : name;
    if (typeof value === "string") yield [key, value];
    else yield* messages(value, key);
  }
}

describe.each(LOCALES)("texts in %s", (locale) => {
  it("have the language's quotation marks", () => {
    const wrong = [...messages(catalogues[locale])].filter(
      // Released consent texts are never edited (ADR 0041).
      ([key, text]) => FOREIGN[locale].test(text) && !key.startsWith("consentTexts."),
    );
    expect(wrong).toEqual([]);
  });

  it("name the page that changes administrators and the page that suspends them differently", () => {
    expect(translate(locale, "managers.title")).not.toBe(translate(locale, "administrators.title"));
  });
});

it("one and several unpaid invoices", () => {
  const text = (locale: (typeof LOCALES)[number], count: number) =>
    new IntlMessageFormat(
      translate(locale, "privacy.deletion.blocker.outstanding_invoices"),
      locale,
    ).format({ club: "IKN", count, role: "Kassör" });
  expect(text("sv", 1)).toBe("IKN: 1 faktura är inte reglerad. Kontakta föreningen (Kassör).");
  expect(text("sv", 2)).toBe("IKN: 2 fakturor är inte reglerade. Kontakta föreningen (Kassör).");
  expect(text("en", 1)).toContain("1 invoice is not settled");
  expect(text("nb", 2)).toContain("2 fakturaer er ikke gjort opp");
});
