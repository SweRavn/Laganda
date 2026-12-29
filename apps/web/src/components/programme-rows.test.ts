// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { moved, rowsOf } from "./programme-rows.ts";

describe("moved", () => {
  const rows = rowsOf(["a", "b", "c"]);
  const said = (key: number, by: -1 | 1) => moved(rows, key, by).map((r) => r.value);

  it("moves a row a step, and leaves the rows as they were", () => {
    expect(said(2, -1)).toEqual(["a", "c", "b"]);
    expect(said(0, 1)).toEqual(["b", "a", "c"]);
    expect(rows.map((r) => r.value)).toEqual(["a", "b", "c"]);
  });

  it("does nothing at the ends, or for a row that is gone", () => {
    expect(moved(rows, 0, -1)).toBe(rows);
    expect(moved(rows, 2, 1)).toBe(rows);
    expect(moved(rows, 9, 1)).toBe(rows);
  });
});
