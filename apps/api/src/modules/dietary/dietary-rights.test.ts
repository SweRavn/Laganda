// SPDX-License-Identifier: AGPL-3.0-only
import { localDate } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { dietaryRights } from "./dietary.service.ts";

const rulesAt = (now: string) => ({
  consentAge: 13,
  adultAge: 18,
  today: localDate(new Date(now), "Europe/Stockholm"),
});

describe("what a child and the guardian may do with the child's food needs", () => {
  const child = { self: true, acts: false, birthDate: "2013-03-14" };
  const guardian = { self: false, acts: true, birthDate: "2013-03-14" };

  it("changes hands at midnight on the thirteenth birthday where the club is", () => {
    // 23:30 the evening before and 00:30 on the day, Swedish time.
    const before = rulesAt("2026-03-13T22:30:00Z");
    const after = rulesAt("2026-03-13T23:30:00Z");
    expect(dietaryRights(child, before).canEdit).toBe(false);
    expect(dietaryRights(guardian, before).canEdit).toBe(true);
    expect(dietaryRights(child, after).canEdit).toBe(true);
    expect(dietaryRights(guardian, after).canEdit).toBe(false);
  });
});
