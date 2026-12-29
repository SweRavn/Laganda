// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { usedPercent } from "./storage-use.ts";

const GB = 1024 ** 3;
const of = (usedBytes: number, trainingTotalGb = 50) => usedPercent({ usedBytes, trainingTotalGb });

describe("usedPercent", () => {
  it("is full when it is, and not before", () => {
    expect(of(0)).toBe(0);
    expect(of(40 * GB)).toBe(80);
    expect(of(40 * GB - 1)).toBe(79);
    expect(of(50 * GB - 1)).toBe(99);
    expect(of(50 * GB)).toBe(100);
  });

  it("goes past a hundred when the total was lowered below what there is", () => {
    expect(of(30 * GB, 20)).toBe(150);
  });
});
