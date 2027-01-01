// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { namesAt } from "./mentions.tsx";

const NAMES = ["Elsa Lindqvist", "Anna Elm", "Östen Ek"];

describe("names after @", () => {
  it("are those with a part that begins as it was typed", () => {
    expect(namesAt("Mål av @el", NAMES)).toEqual({ typed: 2, names: NAMES.slice(0, 2) });
    expect(namesAt("@", NAMES)).toEqual({ typed: 0, names: NAMES });
    expect(namesAt("(@ÖS", NAMES)).toEqual({ typed: 2, names: ["Östen Ek"] });
  });
  it("are none in an address, after the name or for nobody", () => {
    for (const before of ["lag@el", "@Elsa Lindqvist", "@x", "el"])
      expect(namesAt(before, NAMES)).toBeNull();
  });
  it("are six at most", () => {
    const many = Array.from({ length: 9 }, (_, i) => `Elsa ${i}`);
    expect(namesAt("@e", many)?.names).toHaveLength(6);
  });
});
