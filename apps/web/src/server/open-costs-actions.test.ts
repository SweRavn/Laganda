// SPDX-License-Identifier: AGPL-3.0-only
// The forms of the operators' account (D.1): amounts as people write them, a
// month of what repeats and an entry of its own, and the way back.
import { describe, expect, it } from "vitest";

import { OPEN_COSTS_ACTIONS } from "./open-costs-actions.ts";

const ID = "0199a000-0000-7000-8001-000000000001";
const SERIES = "0199a000-0000-7000-8001-000000000002";
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.append(name, value);
  return data;
};
const call = (action: string, values: Record<string, string>) =>
  OPEN_COSTS_ACTIONS[action]!.call(form(values));
const done = (action: string, values: Record<string, string>) =>
  OPEN_COSTS_ACTIONS[action]!.done(form(values), null);

describe("adding", () => {
  it("sends money paid in and a cost with what was ticked", () => {
    expect(
      call("ops-cost-paid-in", {
        kind: "company",
        month: "2027-01",
        amount: "12 000,50",
        note: "",
      }),
    ).toMatchObject({
      method: "POST",
      body: { flow: "contribution", month: "2027-01", kind: "company", amountMinor: 1_200_050 },
    });
    const cost = { kind: "servers", month: "2027-01", amount: "100", note: "A", repeats: "on" };
    expect(call("ops-cost-add", cost)).toEqual({
      path: "/api/v1/ops/costs/entries",
      method: "POST",
      body: {
        flow: "cost",
        month: "2027-01",
        kind: "servers",
        amountMinor: 100_00,
        note: "A",
        repeats: true,
        confirmed: false,
        given: false,
      },
    });
  });

  it("says what is wrong at its field", () => {
    const cost = { kind: "servers", month: "2027-01", amount: "100" };
    for (const amount of ["", "0", "hundra", "-5"]) {
      expect(call("ops-cost-add", { ...cost, amount })).toMatchObject({
        fields: { amount: "invalid" },
      });
    }
    expect(call("ops-cost-add", { ...cost, given: "on" })).toMatchObject({
      invalid: "cost_given_work",
    });
    expect(call("ops-cost-add", { ...cost, month: "2027-13" })).toBeNull();
    expect(call("ops-cost-add", { ...cost, kind: "company" })).toBeNull();
  });
});

describe("a line", () => {
  it("is confirmed with one tap, in its month or on its own", () => {
    expect(
      call("ops-cost-confirm", {
        repeats: SERIES,
        entryId: ID,
        month: "2027-02",
        amountMinor: "500",
      }),
    ).toEqual({
      path: `/api/v1/ops/costs/entries/${SERIES}/months/2027-02`,
      method: "PUT",
      body: { amountMinor: 500, confirmed: true },
    });
    expect(call("ops-cost-confirm", { entryId: ID, month: "2027-02", amountMinor: "500" })).toEqual(
      {
        path: `/api/v1/ops/costs/entries/${ID}`,
        method: "PATCH",
        body: { amountMinor: 500, confirmed: true },
      },
    );
    expect(call("ops-cost-confirm", { month: "2027-02", amountMinor: "500" })).toBeNull();
  });

  it("is corrected, for its month or for the ones after too", () => {
    const month = { repeats: SERIES, month: "2027-02", amount: "0", note: "", changesLater: "on" };
    expect(call("ops-cost-save", month)).toMatchObject({
      method: "PUT",
      body: { amountMinor: 0, confirmed: false, note: "", changesLater: true },
    });
    const own = { entryId: ID, month: "2027-02", amount: "12", confirmed: "on", note: "B" };
    expect(call("ops-cost-save", own)).toEqual({
      path: `/api/v1/ops/costs/entries/${ID}`,
      method: "PATCH",
      body: { amountMinor: 12_00, confirmed: true, note: "B" },
    });
    expect(call("ops-cost-save", { ...own, amount: "0" })).toMatchObject({
      invalid: "invalid_input",
    });
  });

  it("ends, goes on and is removed", () => {
    expect(call("ops-cost-end", { entryId: ID, lastMonth: "2027-05" })).toMatchObject({
      body: { lastMonth: "2027-05" },
    });
    expect(call("ops-cost-end", { entryId: ID, lastMonth: "" })).toMatchObject({
      body: { lastMonth: null },
    });
    expect(call("ops-cost-end", { entryId: ID, lastMonth: "maj" })).toBeNull();
    expect(call("ops-cost-remove", { entryId: ID })).toEqual({
      path: `/api/v1/ops/costs/entries/${ID}`,
      method: "DELETE",
    });
    expect(call("ops-cost-remove", { entryId: "../1" })).toBeNull();
  });
});

describe("the settings", () => {
  const settings = {
    warnFirstMonths: "9",
    warnSecondMonths: "7",
    limitMonths: "6",
    currency: "sek",
  };
  it("go together, and say which one is out of order", () => {
    expect(call("ops-cost-settings", settings)).toMatchObject({
      method: "PUT",
      body: { warnFirstMonths: 9, warnSecondMonths: 7, limitMonths: 6, currency: "SEK" },
    });
    expect(call("ops-cost-settings", { ...settings, warnSecondMonths: "10" })).toMatchObject({
      fields: { warnSecondMonths: "cost_warnings_order" },
    });
    expect(call("ops-cost-settings", { ...settings, limitMonths: "0" })).toMatchObject({
      fields: { limitMonths: "invalid" },
    });
  });
});

it("goes back to the months that were shown", () => {
  expect(done("ops-cost-save", { back: "/ops/costs?to=2026-01" })).toBe(
    "/ops/costs?to=2026-01&saved=1",
  );
  expect(done("ops-cost-remove", { back: "https://example.org" })).toBe("/ops/costs?removed=1");
});
