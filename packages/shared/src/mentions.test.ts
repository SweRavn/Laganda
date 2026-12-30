// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { textParts } from "./mention-parts.ts";
import {
  findNames,
  fromDraft,
  mentionLabels,
  mentionToken,
  placesFit,
  suggestNames,
  toDraft,
  toSend,
  withNamesIn,
  withTokensIn,
} from "./mentions.ts";

const id = (n: number) => `0198c8a4-0000-7000-8000-00000000000${n}`;
const PEOPLE = [
  { id: id(1), label: "Anna Berg" },
  { id: id(2), label: "Anna Berg" },
  { id: id(3), label: "Klas Ek" },
];
const labels = mentionLabels(PEOPLE);

describe("names in a text that goes both ways (P3.44)", () => {
  it("finds a full name, a genitive and a first name only one has, never an address", () => {
    const text = "@klas och @Klas Eks boll, klas@ek.se @Anna @Annas";
    expect(
      findNames(text, labels).map((f) => [f.id, text.slice(f.start, f.start + f.length)]),
    ).toEqual([
      [id(3), "@klas"],
      [id(3), "@Klas Ek"],
    ]);
  });

  it("writes two of the same name by their name, and keeps who is who", () => {
    const { body, names } = fromDraft(
      "  @Anna Berg 2 och @Anna Berg, hej 👋 @Klas Ek ",
      labels,
      PEOPLE,
    );
    expect(body).toBe("@Anna Berg och @Anna Berg, hej 👋 @Klas Ek");
    expect(names.map((n) => [n.id, body.slice(n.start, n.start + n.length)])).toEqual([
      [id(2), "@Anna Berg"],
      [id(1), "@Anna Berg"],
      [id(3), "@Klas Ek"],
    ]);
    expect(placesFit(body, names)).toBe(true);
    const kept = withTokensIn(body, names);
    expect(kept).toBe(
      `${mentionToken(id(2))} och ${mentionToken(id(1))}, hej 👋 ${mentionToken(id(3))}`,
    );
  });

  it("is read with the names of today; whoever may not be seen is 'någon'", () => {
    const { text, mentions } = withNamesIn(
      `${mentionToken(id(1))}s boll till ${mentionToken(id(3))}.`,
      (token) => (token === id(1) ? { personId: id(1), name: "Anna Dahl" } : null),
      "någon",
    );
    expect(text).toBe("@Anna Dahls boll till någon.");
    expect(mentions).toEqual([
      { id: id(1), personId: id(1), start: 0, length: 10 },
      { id: id(3), personId: null, start: 22, length: 5 },
    ]);
    expect(textParts(text, mentions).map((p) => p.text)).toEqual([
      "@Anna Dahl",
      "s boll till ",
      "någon",
      ".",
    ]);
    // To edit, and back: the one who is not seen is still named.
    const draft = toDraft(text, mentions, [], "någon");
    expect(draft.text).toBe("@Anna Dahls boll till @någon.");
    expect(toSend(draft.text, [], { body: text, mentions, someone: "någon" })).toEqual({
      body: "@Anna Dahls boll till @någon.",
      mentions: [
        { personId: id(1), start: 0, length: 10 },
        { id: id(3), start: 22, length: 6 },
      ],
    });
  });

  it("refuses places outside the text, over each other or not at an @", () => {
    expect(placesFit("@Klas", [{ start: 0, length: 6 }])).toBe(false);
    expect(placesFit("Klas", [{ start: 0, length: 4 }])).toBe(false);
    expect(
      placesFit("@Klas@Ek", [
        { start: 0, length: 6 },
        { start: 5, length: 3 },
      ]),
    ).toBe(false);
  });

  it("suggests by any part of a name, and goes on after a space", () => {
    const of = (text: string) => suggestNames(text, text.length, labels)?.people.map((p) => p.id);
    expect(of("Hej @")).toHaveLength(3);
    expect(of("Hej @e")).toEqual([id(3)]);
    expect(of("@anna b")).toEqual([id(1), id(2)]);
    expect(of("@anna tar")).toBeUndefined();
    expect(of("@Anna Berg ")).toBeUndefined();
    expect(of("klas@e")).toBeUndefined();
    expect(suggestNames("@a", 2, labels, 1)?.people).toHaveLength(1);
  });
});
