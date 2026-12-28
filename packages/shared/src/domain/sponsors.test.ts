// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { publicBlocks } from "../public-pages/items.ts";
import {
  agreementState,
  CreateSponsorSchema,
  isRestrictedBusiness,
  renewedDates,
  splitInstalments,
  SPONSOR_BUSINESSES,
  sponsorLogoSize,
  UpdateSponsorSchema,
} from "./sponsors.ts";

describe("an agreement's state", () => {
  const a = { status: "active", startsOn: "2027-01-01", endsOn: "2027-12-31" } as const;
  it("is a matter of dates: it runs on its last day, and is over the day after", () => {
    expect(agreementState(a, "2026-12-31")).toBe("coming");
    expect(agreementState(a, "2027-01-01")).toBe("running");
    expect(agreementState(a, "2027-12-31")).toBe("running");
    expect(agreementState(a, "2028-01-01")).toBe("over");
  });
  it("is a draft, or over, whatever the dates", () => {
    expect(agreementState({ ...a, status: "draft" }, "2028-01-01")).toBe("draft");
    expect(agreementState({ ...a, status: "ended" }, "2027-05-01")).toBe("over");
  });
});

describe("renewing", () => {
  it.each([
    ["2026-01-01", "2026-12-31", "2027-01-01", "2027-12-31"],
    ["2027-03-01", "2028-02-29", "2028-03-01", "2029-02-28"],
    ["2026-07-15", "2027-01-14", "2027-01-15", "2027-07-14"],
    // No whole months: as many days.
    ["2026-01-01", "2026-01-10", "2026-01-11", "2026-01-20"],
  ])("%s – %s becomes %s – %s", (startsOn, endsOn, from, to) => {
    expect(renewedDates({ startsOn, endsOn })).toEqual({ startsOn: from, endsOn: to });
  });
});

describe("dividing an amount", () => {
  it("adds up, whatever the öre, over the period", () => {
    const parts = splitInstalments(
      { startsOn: "2027-01-01", endsOn: "2027-12-31", amountMinor: 100_00 },
      3,
    );
    expect(parts.map((p) => p.amountMinor)).toEqual([33_34, 33_33, 33_33]);
    expect(parts.map((p) => p.dueOn)).toEqual(["2027-01-01", "2027-05-02", "2027-09-01"]);
  });
});

describe("a sponsor", () => {
  it("has an https address and nothing else", () => {
    const ok = (website: string) => CreateSponsorSchema.safeParse({ name: "X", website }).success;
    expect(ok("https://bygg.example/om?x=1")).toBe(true);
    for (const bad of [
      "http://bygg.example",
      "javascript:alert(1)",
      "data:text/html,x",
      "bygg.example",
      "https://bygg.example x",
      "",
    ]) {
      expect(ok(bad), bad).toBe(false);
    }
  });
  it("is not taken for something else when only one thing changes", () => {
    expect(UpdateSponsorSchema.parse({ note: null })).toEqual({ note: null });
  });
  it("is restricted for the four lines of business that may not be aimed at children", () => {
    expect(SPONSOR_BUSINESSES.filter(isRestrictedBusiness)).toEqual([
      "alcohol",
      "gambling",
      "tobacco",
      "loans",
    ]);
  });
  it("has a logo of its own proportions, larger for a higher level", () => {
    expect(sponsorLogoSize("main", { width: 512, height: 128 })).toEqual({
      width: 176,
      height: 44,
    });
    expect(sponsorLogoSize("supporter", { width: 100, height: 400 })).toEqual({
      width: 12,
      height: 48,
    });
  });
});

describe("the public page", () => {
  it("has the sponsors last, whatever the club's order", () => {
    const blocks = publicBlocks([
      { key: "sponsors", shown: true },
      { key: "news", shown: true },
    ]);
    expect(blocks.at(-1)?.key).toBe("sponsors");
    expect(blocks[0]?.key).toBe("news");
  });
});
