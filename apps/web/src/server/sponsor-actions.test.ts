// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { SPONSOR_ACTIONS, typedInstalments, typedWebsite } from "./sponsor-actions.ts";

const CLUB = "0199a000-0000-7000-8000-000000000001";
const ID = "0199a000-0000-7000-8000-000000000002";
const form = (values: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries({ clubId: CLUB, sponsorId: ID, ...values })) {
    for (const v of [value].flat()) data.append(name, v);
  }
  return data;
};
const agreement = {
  level: "main",
  startsOn: "2027-01-01",
  endsOn: "2027-12-31",
  amount: "20 000",
  placement: ["public_page", "app_club", "elsewhere"],
};

describe("the forms of the sponsors", () => {
  it("completes an address without https, and leaves everything else to the API", () => {
    expect(typedWebsite("bygg.example/om")).toBe("https://bygg.example/om");
    expect(typedWebsite(" https://bygg.example ")).toBe("https://bygg.example");
    expect(typedWebsite("javascript:alert(1)")).toBe("javascript:alert(1)");
    expect(typedWebsite("")).toBeNull();
  });

  it("divides what is not invoiced yet into equal parts", () => {
    const parts = typedInstalments(
      form({ ...agreement, split: "2", handledMinor: "500000" }),
      2_000_000,
    );
    expect(parts).toEqual([
      { dueOn: "2027-01-01", amountMinor: 750_000 },
      { dueOn: "2027-07-02", amountMinor: 750_000 },
    ]);
    expect(typedInstalments(form({ ...agreement, split: "2" }), null)).toEqual([]);
    expect(typedInstalments(form({ ...agreement, split: "none" }), 100)).toEqual([]);
  });

  it("reads rows of one's own, and marks the one that is wrong", () => {
    const own = (rows: Record<string, string>) =>
      typedInstalments(form({ ...agreement, split: "own", ...rows }), 100);
    expect(
      own({
        "part.0.dueOn": "2027-03-01",
        "part.0.amount": "1 234,50",
        "part.1.dueOn": "",
        "part.1.amount": "",
      }),
    ).toEqual([{ dueOn: "2027-03-01", amountMinor: 123_450 }]);
    expect(own({ "part.0.dueOn": "", "part.0.amount": "5" })).toMatchObject({
      fields: { "part.0.dueOn": "invalid_date" },
    });
    expect(own({ "part.0.dueOn": "2027-03-01", "part.0.amount": "x" })).toMatchObject({
      fields: { "part.0.amount": "invalid_input" },
    });
  });

  it("sends a new agreement as a draft unless it is to be in force", () => {
    const send = (values: object) =>
      SPONSOR_ACTIONS["sponsor-agreement-create"]!.call(form({ ...agreement, ...values }));
    expect(send({ status: "active" })).toMatchObject({
      path: `/api/v1/clubs/${CLUB}/sponsor-agreements`,
      method: "POST",
      body: {
        sponsorId: ID,
        status: "active",
        groupId: null,
        amountMinor: 2_000_000,
        placements: ["public_page", "app_club"],
        instalments: [],
      },
    });
    expect(send({})).toMatchObject({ body: { status: "draft" } });
    expect(send({ amount: "mycket" })).toMatchObject({ fields: { amount: "invalid_input" } });
  });

  it("sends nothing without IDs, and returns only within the site", () => {
    const remove = SPONSOR_ACTIONS["sponsor-logo-remove"]!;
    expect(remove.call(form({ sponsorId: "x" }))).toBeNull();
    expect(remove.done(form({ back: "https://evil.example" }), null)).toBe(
      `/clubs/${CLUB}/sponsors/${ID}`,
    );
  });
});
