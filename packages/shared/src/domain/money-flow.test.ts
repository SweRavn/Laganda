// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import {
  type MoneyFlowPart,
  MoneyFlowPreviewQuerySchema,
  moneyFlowSmallest,
  PutMoneyFlowSettingsSchema,
} from "./money-flow.ts";

const id = (n: number) => `0199a000-0000-7000-8002-${String(n).padStart(12, "0")}`;
const part = (groupId: string | null, parentId: string | null, rest = false): MoneyFlowPart => ({
  groupId,
  parentId,
  name: "",
  rest,
  combined: false,
  incomeMinor: 1,
  costMinor: 1,
});

describe("where the money goes", () => {
  it("names the parts nothing is listed under, not the club's own", () => {
    const [section, team, rest, alone, club] = [
      part(id(1), null),
      part(id(2), id(1)),
      part(id(1), id(1), true),
      part(id(3), null),
      part(null, null),
    ];
    expect(moneyFlowSmallest([section, team, rest, alone, club])).toEqual([team, rest, alone]);
  });

  it("takes shares only as groupId:share", () => {
    const parse = (shares: string) =>
      MoneyFlowPreviewQuerySchema.safeParse({ sharing: "shares", shares }).success;
    expect(parse("")).toBe(true);
    expect(parse(`${id(1)}:2,${id(2)}:1000`)).toBe(true);
    for (const wrong of [id(1), `${id(1)}:-2`, `${id(1)}:2;${id(2)}:1`, "x:1"]) {
      expect(parse(wrong), wrong).toBe(false);
    }
  });

  it("changes only what is sent, and no comment is null, not empty", () => {
    expect(PutMoneyFlowSettingsSchema.parse({})).toEqual({});
    expect(PutMoneyFlowSettingsSchema.parse({ comment: null })).toEqual({ comment: null });
    expect(PutMoneyFlowSettingsSchema.safeParse({ comment: " " }).success).toBe(false);
    expect(PutMoneyFlowSettingsSchema.safeParse({ visibleFrom: "2027-01-01" }).success).toBe(false);
  });
});
