// SPDX-License-Identifier: AGPL-3.0-only
// How long the money lasts (D.1, ADR 0099), as a table of cases, and when the
// operators are warned.
import { describe, expect, it } from "vitest";

import {
  addCostMonths,
  costAccount,
  type CostEntryRow,
  CreateCostEntrySchema,
  nextCostWarning,
  OpenCostsQuerySchema,
  UpdateCostSettingsSchema,
} from "./open-costs.ts";

let ids = 0;
const row = (values: Partial<CostEntryRow>): CostEntryRow => ({
  id: `entry-${(ids += 1)}`,
  month: "2027-01",
  flow: "cost",
  kind: "servers",
  amountMinor: 100_00,
  state: "expected",
  given: false,
  note: null,
  repeatMinor: null,
  repeatsFrom: null,
  repeatsUntil: null,
  ...values,
});
const paidIn = (amountMinor: number, month = "2027-01") =>
  row({ flow: "contribution", kind: "company", state: "confirmed", month, amountMinor });
const monthly = (amountMinor: number, values: Partial<CostEntryRow> = {}) =>
  row({ amountMinor, repeatMinor: amountMinor, ...values });
const confirmed = (month: string, amountMinor: number) =>
  row({ month, amountMinor, state: "confirmed" });

const account = (
  rows: CostEntryRow[],
  current: string,
  income: Record<string, number> = {},
  limit = 6,
) => costAccount(rows, new Map(Object.entries(income)), current, limit);
const standing = (...args: Parameters<typeof account>) => account(...args).standing;

describe("the margin", () => {
  it("is not known with a buffer only: neither zero nor endless", () => {
    expect(standing([paidIn(1200_00)], "2027-01")).toEqual({
      balanceMinor: 1200_00,
      monthCost: null,
      marginTenths: null,
      limitReached: false,
      limitMonth: null,
    });
    expect(standing([], "2027-01").marginTenths).toBeNull();
    // Only work that is given: no cost is known.
    const given = monthly(500_00, { kind: "work", given: true });
    expect(standing([paidIn(1200_00), given], "2027-03").marginTenths).toBeNull();
  });

  it("counts by what is expected before three months are confirmed", () => {
    const rows = [paidIn(1200_00, "2026-12"), monthly(100_00)];
    // Before the first month has begun nothing is taken yet.
    expect(standing(rows, "2026-12")).toMatchObject({
      balanceMinor: 1200_00,
      monthCost: { amountMinor: 100_00, basis: "expected", months: ["2027-01"] },
      marginTenths: 120,
      limitMonth: "2027-06",
    });
    // Three months later each has taken its part, confirmed or not.
    expect(standing(rows, "2027-03")).toMatchObject({
      balanceMinor: 900_00,
      marginTenths: 90,
      limitReached: false,
      limitMonth: "2027-06",
    });
    expect(standing(rows, "2027-06")).toMatchObject({
      marginTenths: 60,
      limitReached: true,
      limitMonth: null,
    });
  });

  it("counts by the mean of the last three confirmed months, rounded up", () => {
    const rows = [
      paidIn(1000_00),
      confirmed("2027-01", 900_00),
      confirmed("2027-02", 10_00),
      confirmed("2027-03", 10_00),
      confirmed("2027-04", 10_01),
    ];
    expect(standing(rows, "2027-05").monthCost).toEqual({
      amountMinor: 1001,
      withGivenMinor: 1001,
      basis: "confirmed",
      months: ["2027-02", "2027-03", "2027-04"],
    });
    // 69,99 / 10,01 is 6,99: never shown as 7.
    expect(standing(rows, "2027-05")).toMatchObject({ balanceMinor: 69_99, marginTenths: 69 });
  });

  it("does not take the month that is not over for a confirmed one", () => {
    const rows = [
      paidIn(1000_00),
      ...["2027-01", "2027-02", "2027-03"].map((m) => confirmed(m, 50_00)),
    ];
    expect(standing(rows, "2027-03").monthCost).toMatchObject({ basis: "expected" });
    expect(standing(rows, "2027-04").monthCost).toMatchObject({ basis: "confirmed" });
  });

  it("follows a corrected month, for that month only or from then on", () => {
    const first = monthly(100_00, { state: "confirmed" });
    const february = (repeatMinor: number | null) =>
      row({
        month: "2027-02",
        amountMinor: 160_00,
        state: "confirmed",
        repeatsFrom: first.id,
        repeatMinor,
      });
    const only = account([paidIn(1200_00), first, february(null)], "2027-03");
    expect(only.standing.balanceMinor).toBe(1200_00 - 360_00);
    expect(only.standing.monthCost?.amountMinor).toBe(100_00);
    expect(only.months.find((m) => m.month === "2027-03")?.items).toMatchObject([
      { entryId: null, state: "expected", amountMinor: 100_00, repeats: { entryId: first.id } },
    ]);
    const on = standing([paidIn(1200_00), first, february(160_00)], "2027-03");
    expect(on.balanceMinor).toBe(1200_00 - 420_00);
    expect(on.monthCost?.amountMinor).toBe(160_00);
  });

  it("corrects the first month without changing what is expected", () => {
    const rows = [paidIn(1200_00), monthly(130_00, { repeatMinor: 100_00, state: "confirmed" })];
    expect(standing(rows, "2027-02").balanceMinor).toBe(1200_00 - 230_00);
  });

  it("shows work that is given, and takes nothing for it", () => {
    const rows = [
      paidIn(1200_00),
      monthly(100_00),
      monthly(400_00, { kind: "work", given: true }),
      row({ kind: "work", amountMinor: 50_00 }),
    ];
    const { months, standing: s } = account(rows, "2027-01");
    expect(months[0]).toMatchObject({ costMinor: 150_00, givenMinor: 400_00 });
    expect(s.balanceMinor).toBe(1050_00);
    expect(s.monthCost).toMatchObject({ amountMinor: 150_00, withGivenMinor: 550_00 });
  });

  it("is not made longer by a month without entries", () => {
    const rows = [
      paidIn(1000_00),
      confirmed("2027-01", 90_00),
      confirmed("2027-03", 90_00),
      confirmed("2027-04", 90_00),
    ];
    expect(standing(rows, "2027-06").monthCost).toMatchObject({
      amountMinor: 90_00,
      months: ["2027-01", "2027-03", "2027-04"],
    });
    // Nothing expected and fewer than three confirmed: what is known so far.
    expect(standing(rows.slice(0, 2), "2027-06").monthCost).toMatchObject({
      amountMinor: 90_00,
      basis: "earlier",
    });
  });

  it("goes by the dearer of this month and the next while only one bill has come", () => {
    const rows = [
      paidIn(1200_00),
      confirmed("2027-01", 1_00),
      monthly(100_00, { month: "2027-02" }),
    ];
    expect(standing(rows, "2027-01").monthCost).toMatchObject({
      amountMinor: 100_00,
      months: ["2027-02"],
    });
  });

  it("adds what clubs have paid, and does not count what lies ahead", () => {
    const rows = [paidIn(600_00), paidIn(9999_00, "2027-05"), monthly(100_00)];
    expect(standing(rows, "2027-02", { "2027-02": 50_00 }).balanceMinor).toBe(450_00);
    // More credited than paid.
    expect(standing(rows, "2027-02", { "2027-02": -50_00 }).balanceMinor).toBe(350_00);
  });

  it("is zero when the money has run out, never below", () => {
    expect(standing([paidIn(100_00), monthly(100_00)], "2027-04")).toMatchObject({
      balanceMinor: -300_00,
      marginTenths: 0,
      limitReached: true,
    });
  });

  it("names no month for a limit very far away", () => {
    const s = standing([paidIn(1_000_000_00), monthly(1)], "2027-01");
    expect(s).toMatchObject({ limitReached: false, limitMonth: null });
  });

  it("ends with the last month, and keeps what was written after it", () => {
    const first = monthly(100_00, { repeatsUntil: "2027-02" });
    const after = row({ month: "2027-04", amountMinor: 20_00, repeatsFrom: first.id });
    const { months } = account([first, after], "2027-04");
    expect(months.map((m) => [m.month, m.costMinor])).toEqual([
      ["2027-01", 100_00],
      ["2027-02", 100_00],
      ["2027-04", 20_00],
    ]);
  });

  it("carries the balance from month to month", () => {
    const { months } = account([paidIn(300_00), monthly(100_00)], "2027-02");
    expect(months.slice(0, 3).map((m) => m.balanceMinor)).toEqual([200_00, 100_00, 0]);
    expect(addCostMonths("2026-12", 1)).toBe("2027-01");
    expect(addCostMonths("2027-01", -13)).toBe("2025-12");
  });
});

describe("the warnings", () => {
  const levels = { warnFirstMonths: 9, warnSecondMonths: 7, limitMonths: 6 };
  /** What is sent, margin by margin (in tenths). */
  const sent = (...margins: (number | null)[]) => {
    let state = { first: false, second: false };
    return margins.map((margin) => {
      const { send, ...next } = nextCostWarning(margin, levels, state);
      state = next;
      return send;
    });
  };

  it("are each sent once, at the level", () => {
    expect(sent(120, 91, 90, 85, 71, 70, 61, 40, 0)).toEqual([
      null,
      null,
      "first",
      null,
      null,
      "second",
      null,
      null,
      null,
    ]);
  });

  it("are sent again only when the margin has been above the level", () => {
    expect(sent(90, 89, 91, 90)).toEqual(["first", null, null, "first"]);
    // Above the second but not the first: only the second comes again.
    expect(sent(90, 70, 80, 70)).toEqual(["first", "second", null, "second"]);
  });

  it("are one when both levels are passed at once", () => {
    expect(sent(120, 50, 49)).toEqual([null, "second", null]);
  });

  it("wait while no cost is known", () => {
    expect(sent(null, 90, null, 89)).toEqual([null, "first", null, null]);
  });
});

describe("what is written", () => {
  const cost = { flow: "cost", month: "2027-01", kind: "servers", amountMinor: 100 };

  it("has closed kinds, and only work is given", () => {
    expect(CreateCostEntrySchema.safeParse(cost).success).toBe(true);
    expect(CreateCostEntrySchema.safeParse({ ...cost, kind: "company" }).success).toBe(false);
    expect(CreateCostEntrySchema.safeParse({ ...cost, given: true }).success).toBe(false);
    expect(CreateCostEntrySchema.safeParse({ ...cost, kind: "work", given: true }).success).toBe(
      true,
    );
    expect(CreateCostEntrySchema.safeParse({ ...cost, amountMinor: 1.5 }).success).toBe(false);
    expect(CreateCostEntrySchema.safeParse({ ...cost, month: "2027-13" }).success).toBe(false);
    expect(
      CreateCostEntrySchema.safeParse({ ...cost, flow: "contribution", repeats: true }).success,
    ).toBe(false);
  });

  it("warns before the limit, the first time first", () => {
    const settings = { warnFirstMonths: 9, warnSecondMonths: 7, limitMonths: 6, currency: "SEK" };
    const ok = (change: object) =>
      UpdateCostSettingsSchema.safeParse({ ...settings, ...change }).success;
    expect(ok({})).toBe(true);
    expect(ok({ warnSecondMonths: 9 })).toBe(false);
    expect(ok({ limitMonths: 7 })).toBe(false);
    expect(ok({ limitMonths: 0 })).toBe(false);
  });

  it("asks for three years at most", () => {
    const ok = (from: string, to: string) => OpenCostsQuerySchema.safeParse({ from, to }).success;
    expect(ok("2025-01", "2027-12")).toBe(true);
    expect(ok("2025-01", "2028-01")).toBe(false);
    expect(ok("2027-02", "2027-01")).toBe(false);
  });
});
