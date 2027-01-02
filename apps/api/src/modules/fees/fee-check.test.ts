// SPDX-License-Identifier: AGPL-3.0-only
// How far back the check before invoicing looks (P3.40 B, ADR 0102 decision
// 3), and what the family rules make of somebody left out.
import { describe, expect, it } from "vitest";

import { attendanceAsks } from "./fee-check.service.ts";
import { computeRun, type DraftLine } from "./fee-engine.ts";
import { digestOf } from "./fee-runs.service.ts";
import type { PlanRow } from "./fees.repository.ts";

const TODAY = "2026-12-29";
const line = (periodStart: string, periodEnd: string, personId = "elsa") =>
  ({ personId, planId: "plan", periodStart, periodEnd }) as DraftLine;
const asks = (
  lines: DraftLine[],
  more: { joined?: string; plan?: Partial<PlanRow>; leftOut?: DraftLine[]; today?: string } = {},
) =>
  attendanceAsks(
    {
      result: {
        invoices: [{ payerPersonId: "anna", dueDate: TODAY, totalMinor: 0, lines }],
        withoutPayer: [],
        alreadyInvoiced: 0,
        exempted: 0,
        leftOut: more.leftOut ?? [],
      },
      plans: new Map([
        [
          "plan",
          {
            id: "plan",
            groupIds: ["f2017"],
            membershipTypes: [],
            ...more.plan,
          } as unknown as PlanRow,
        ],
      ]),
      joined: new Map(more.joined ? [["elsa|plan", more.joined]] : []),
    },
    more.today ?? TODAY,
  );

describe("attendanceAsks", () => {
  it("looks as far back as the period invoiced is long", () => {
    expect(asks([line("2027-01-01", "2027-03-31")])).toEqual([
      { personId: "elsa", groupIds: ["f2017"], since: "2026-09-30" },
    ]);
  });

  it("takes several instalments as one period, and those left out too", () => {
    const quarters = [line("2027-04-01", "2027-06-30"), line("2027-01-01", "2027-03-31")];
    expect(asks(quarters)[0]!.since).toBe("2026-07-01");
    expect(asks([], { leftOut: quarters })[0]!.since).toBe("2026-07-01");
  });

  it("looks twelve months back at most, and never before they joined", () => {
    expect(asks([line("2026-01-01", "2028-12-31")])[0]!.since).toBe("2025-12-29");
    const year = [line("2026-01-01", "2026-12-31")];
    expect(asks(year, { joined: "2026-08-17" })[0]!.since).toBe("2026-08-17");
    expect(asks(year, { joined: "2019-08-17" })[0]!.since).toBe("2025-12-29");
  });

  it("looks back to 28 February from 29 February, which the year before does not have", () => {
    const years = [line("2026-01-01", "2028-12-31")];
    expect(asks(years, { today: "2028-02-29" })[0]!.since).toBe("2027-02-28");
    expect(asks(years, { today: "2028-02-28" })[0]!.since).toBe("2027-02-28");
    expect(asks(years, { today: "2028-03-01" })[0]!.since).toBe("2027-03-01");
    expect(asks(years, { today: "2027-01-01" })[0]!.since).toBe("2026-01-01");
  });

  it("takes all the person's groups for a membership fee", () => {
    const plan = { membershipTypes: ["active" as const], groupIds: [] };
    expect(asks([line("2026-01-01", "2026-12-31")], { plan })[0]!.groupIds).toBeNull();
  });
});

describe("a run with somebody left out", () => {
  const compute = (leftOut: string[]) =>
    computeRun({
      plans: new Map([
        [
          "plan",
          {
            id: "plan",
            name: "Avgift",
            kind: "training",
            instalments: 1,
            amountMinor: 1000,
            dueRule: { kind: "days", days: 30 },
            partYear: { kind: "full" },
            siblingDiscountPercent: 50,
            familyCapMinor: null,
          },
        ],
      ]),
      candidates: ["elsa", "olle"].map((personId) => ({
        personId,
        planId: "plan",
        periodStart: "2026-01-01",
        periodEnd: "2026-12-31",
        joinedOn: null,
        payerPersonId: "anna",
      })),
      exemptions: new Set(),
      invoiced: new Set(),
      leftOut: new Set(leftOut),
      grouping: "per_payer",
      issueDate: TODAY,
    });

  it("gives the sibling no discount for them, as with an exemption", () => {
    expect(compute([]).invoices[0]!.totalMinor).toBe(1500);
    const without = compute(["elsa"]);
    expect(without.invoices).toMatchObject([{ totalMinor: 1000, lines: [{ personId: "olle" }] }]);
    expect(without.leftOut).toMatchObject([{ personId: "elsa", periodStart: "2026-01-01" }]);
  });

  it("has them in the checksum", () => {
    const { leftOut } = compute(["elsa"]);
    expect(digestOf([], leftOut)).not.toBe(digestOf([]));
    expect(digestOf([], leftOut)).not.toBe(digestOf([], compute(["olle"]).leftOut));
  });
});
