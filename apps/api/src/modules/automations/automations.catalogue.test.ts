// SPDX-License-Identifier: AGPL-3.0-only
import { pickText, renderTemplate, variableValues } from "@laganda/server-kit/automations";
import { AUTOMATION_LOCALES, automationTrigger } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { appletsDir, checksum, readOfficialApplets } from "./automations.catalogue.ts";
import { Resolver } from "./automations.steps.ts";

const dir = appletsDir();
const applets = dir ? readOfficialApplets(dir) : [];

/**
 * Every version that has been on main. An installation that has one of them does
 * not start with another text under the same number (the update of a server
 * stops there and goes back), so a line is never changed: a changed manifest gets
 * a higher version and a line of its own.
 */
const RELEASED: Readonly<Record<string, string>> = {
  "laganda.background-check-expiring 1.0.0":
    "1c42e673cd8b94f39513debe17e2d3df7da16bed9fc4157952708730ea2c152d",
  "laganda.cash-desk-contribution-reminder 1.0.0":
    "9bd5d6482d18d3227fd8cc250a5a27546ce7556bfcad303a46dbe41ce0a41a6c",
  "laganda.forward-federation-news 1.0.1":
    "f35018c96ec8ba2795c39b95f07809d9d6262dad1d067393cf6c779433d82203",
  "laganda.grant-deadline-reminder 1.0.0":
    "58163bae17566cc1373ad6c1d6a8e8d256259cf1858c1daa22a48df1b2e42a67",
  "laganda.new-board-member 1.0.0":
    "6c949acf1f2c475569ad74bffa4400fc6b2c80079f9aaf61f5321502ec0a7daf",
  "laganda.overdue-fee-reminder 1.0.0":
    "683dd0d2ee549e8d4092a8798e85f2471b72ee24fc1c9ab501b2784f9070df78",
  "laganda.weekly-letter 1.0.1": "5946366e9af196c3ee550914f2538c5276fcf75522fedd0614d490300e343669",
  "laganda.welcome-club 1.0.0": "1420b9fd42e440316beae3167bfe604078dca77a0b55ccc42fbd821a8dcc735d",
  "laganda.welcome-group 1.0.0": "c35f03bd8b0c96f9a5c7ca813900112b5b152305934c4934bf01c80037ca2d67",
};

describe("the official applets", () => {
  it("are never changed under the version they have", () => {
    for (const manifest of applets) {
      const version = `${manifest.key} ${manifest.version}`;
      expect(RELEASED[version], `${version} changed: give it a new version`).toBe(
        checksum(manifest),
      );
    }
  });

  it("are found and pass the manifest checks", () => {
    expect(dir).not.toBeNull();
    expect(applets.map((a) => a.key)).toEqual([
      "laganda.background-check-expiring",
      "laganda.cash-desk-contribution-reminder",
      "laganda.forward-federation-news",
      "laganda.grant-deadline-reminder",
      "laganda.new-board-member",
      "laganda.overdue-fee-reminder",
      "laganda.weekly-letter",
      "laganda.welcome-club",
      "laganda.welcome-group",
    ]);
  });

  it.each(applets.map((a) => [a.key, a] as const))(
    "%s has its name, description and every text in sv, en and nb, and they render",
    (_key, manifest) => {
      for (const locale of AUTOMATION_LOCALES) {
        expect(manifest.name[locale]).toBeTruthy();
        expect(manifest.description[locale]).toBeTruthy();
      }
      const resolver = new Resolver(manifest, {}, "sv");
      const vars = variableValues(
        {
          club: "Klubben",
          group: "P12",
          role: "Kassör",
          date: "2027-01-31",
          amountMinor: 50000,
          currency: "SEK",
          link: "/x",
          itemTitle: "Nyhet",
          itemSummary: "Sammanfattning",
          itemLink: "https://www.example.org/1",
          source: "RF",
        },
        "sv",
      );
      for (const step of manifest.steps) {
        const texts = [
          "title" in step ? step.title : undefined,
          "body" in step ? step.body : undefined,
          "description" in step ? step.description : undefined,
        ].filter((t) => t !== undefined);
        for (const text of texts) {
          const value = resolver.text(text);
          for (const locale of AUTOMATION_LOCALES) {
            const picked = pickText(value, locale);
            expect(picked?.locale, `${manifest.key} ${step.action} ${locale}`).toBe(locale);
            const out = renderTemplate(picked!.text, locale, {
              ...vars,
              "person.givenName": "Alva",
            });
            expect(out).not.toMatch(/[{}]/);
          }
        }
      }
      expect(automationTrigger(manifest.trigger.key)).toBeDefined();
    },
  );
});
