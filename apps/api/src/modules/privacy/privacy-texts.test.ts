// SPDX-License-Identifier: AGPL-3.0-only
// The privacy policy of a club that has not filled in its organisation
// number or address for questions: no empty brackets, no empty sentence.

import { SUPPORTED_LOCALES } from "@laganda/i18n";
import { describe, expect, it } from "vitest";

import { type PolicyValues, renderPolicy } from "./privacy-texts.ts";

const VALUES: PolicyValues = {
  club: "Klubben",
  organizationNumber: "802000-0009",
  contact: "kansli@example.test",
  formerMemberMonths: 24,
  attendanceMonths: 12,
  purposes: [],
  auditMonths: 24,
  historyMonths: 24,
  orphanMonths: 36,
};

const text = (locale: (typeof SUPPORTED_LOCALES)[number], version: number, values: PolicyValues) =>
  renderPolicy(locale, version, values)
    .map((s) => s.body)
    .join("\n");

describe.each(SUPPORTED_LOCALES)("the privacy policy in %s", (locale) => {
  it.each([1, 2, 3, 4])("version %i leaves out what the club has not filled in", (version) => {
    const full = text(locale, version, VALUES);
    expect(full).toContain("802000-0009)");
    expect(full).toContain("kansli@example.test.");
    const empty = text(locale, version, { ...VALUES, organizationNumber: "", contact: "" });
    expect(empty).not.toMatch(/\(\s*\)|number? \)|nummer \)|: ?\./);
    expect(empty).toContain("Klubben ");
  });
});
