// SPDX-License-Identifier: AGPL-3.0-only
// The editor's document and the stored text (P3.28, ADR 0088). What needs a
// browser (typing, pasting, the toolbar) is in e2e/text-editor.spec.ts.
import { readdirSync, readFileSync } from "node:fs";

import { parseMarkdown } from "@laganda/shared/markdown";
import { sameMarkdown } from "@laganda/shared/markdown-write";
import { Fragment } from "prosemirror-model";
import { describe, expect, it } from "vitest";

import {
  documentOf,
  nodesOf,
  schemaFor,
  shownAddress,
  unitOf,
  variableAddress,
} from "./document.ts";

const ALL = { pictures: true, settings: true };
const schema = schemaFor(ALL);
const PICTURE = "0199a000-0000-7000-8000-000000000001";
const same = (a: string, b: string) => sameMarkdown(parseMarkdown(a, ALL), parseMarkdown(b, ALL));

/** Numbers that are the same every time (mulberry32). */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const PIECES = [
  "Passa bollen",
  "**två och två**",
  "*lugnt*",
  "[regler](https://example.org/a)",
  "- en punkt",
  "1. först",
  "2) sen",
  "# Rubrik",
  "### Mindre",
  `![Två lag](picture:${PICTURE})`,
  "{{fee.due|30 dagar}}",
  "Avgiften förfaller {{setting fee.due = 30 dagar}}.",
  "{{setting age_limit=7}} år och **{{setting board_size = 5–9}}**",
  "{{setting fee.due = halv",
  "5 * 3 * 2",
  "a_b_c",
  "<b>inte html</b>",
  "  indraget",
  "\t",
  "",
  "",
  "\n",
];

describe("a text in the editor", () => {
  it("is written as it was, to the byte, when nobody has changed it", () => {
    const next = random(1);
    for (let n = 0; n < 5000; n++) {
      const lines = Array.from(
        { length: Math.floor(next() * 7) },
        () => PIECES[Math.floor(next() * PIECES.length)]!,
      );
      const source = lines.join(next() < 0.5 ? "\n" : "\r\n");
      const { doc, write } = documentOf(schema, source);
      expect(() => doc.check()).not.toThrow();
      expect(write(doc)).toBe(source);
    }
  });

  it("keeps the blocks around a changed one to the byte, and what it reads as", () => {
    const next = random(2);
    const extra = nodesOf(schema, "Ny **rad**");
    for (let n = 0; n < 5000; n++) {
      const source = Array.from(
        { length: 1 + Math.floor(next() * 6) },
        () => PIECES[Math.floor(next() * PIECES.length)]!,
      ).join("\n\n");
      const { doc, write } = documentOf(schema, source);
      const changed = doc.copy(doc.content.append(extra));
      const text = write(changed);
      const blocks = parseMarkdown(source, ALL);
      const read = parseMarkdown(text, ALL);
      expect(sameMarkdown(read.slice(0, -1), blocks), JSON.stringify([source, text])).toBe(true);
      expect(same(text.slice(text.lastIndexOf("Ny ")), "Ny **rad**")).toBe(true);
    }
  });

  it("has a place to write around a picture, which is not stored", () => {
    const source = `![Två lag](picture:${PICTURE})`;
    const { doc, write } = documentOf(schema, source);
    expect(doc.childCount).toBe(3);
    expect(write(doc.copy(Fragment.from([doc.child(1), schema.nodes.paragraph!.create()])))).toBe(
      source,
    );
  });

  it("without pictures has none: the line is text, as where it is read", () => {
    const plain = schemaFor({ pictures: false, settings: false });
    const { doc } = documentOf(plain, `![x](picture:${PICTURE})`);
    expect(doc.firstChild!.type.name).toBe("paragraph");
    expect(plain.nodes.picture).toBeUndefined();
  });
});

describe("a settings marker", () => {
  const source = "Den är {{setting fee_due =  30 dagar }} efter **{{setting age_limit = 7}}** år.";

  it("is one unit that holds no text, and is kept to the byte around a change", () => {
    const { doc, write } = documentOf(schema, `${source}\n\nSlut`);
    const units: string[] = [];
    doc.descendants((node) => {
      if (node.type.name === "setting") {
        expect(node.isAtom && node.isLeaf).toBe(true);
        units.push(String(node.attrs.key));
      }
      if (node.isText) expect(node.text).not.toContain("{{");
    });
    expect(units).toEqual(["fee_due", "age_limit"]);
    const changed = doc.copy(doc.content.replaceChild(1, schema.nodes.paragraph!.create()));
    expect(write(changed)).toBe(source);
  });

  it("is a unit when it is written by hand, and only when it is whole", () => {
    expect(unitOf(schema, "{{setting fee_due = 30}}")?.attrs).toMatchObject({
      key: "fee_due",
      value: "30",
    });
    expect(unitOf(schema, "{{setting Fel nyckel = 30}}")).toBeNull();
    expect(unitOf(schema, "{{setting fee_due = 30")).toBeNull();
    expect(unitOf(schema, "**fet**")).toBeNull();
  });
});

describe("a letter's placeholders", () => {
  const letter = schemaFor({
    pictures: false,
    settings: false,
    variables: { club_name: "Föreningens namn", person_givenName: "Förnamn", link: "Länken" },
  });
  const LETTER = [
    "Hej {person_givenName}!",
    "Välkommen till **{club_name}**.",
    "- {club_name}",
    "1. {person_givenName}{club_name}",
    "[Läs mer]({link})",
    "Se {link}.",
    "{unknown_name} och {toString}",
    "{person_givenName",
    "[x]({unknown_name})",
    "'{club_name}'",
    `![x](picture:${PICTURE})`,
    "",
    "",
  ];

  it("are units, and the letter is as it was, to the byte, when nobody has changed it", () => {
    const next = random(3);
    for (let n = 0; n < 5000; n++) {
      const source = Array.from(
        { length: Math.floor(next() * 7) },
        () => LETTER[Math.floor(next() * LETTER.length)]!,
      ).join("\n");
      const { doc, write } = documentOf(letter, source);
      expect(() => doc.check()).not.toThrow();
      expect(write(doc)).toBe(source);
      doc.descendants((node) => {
        if (node.isText) expect(node.text).not.toMatch(/\{(club_name|person_givenName|link)\}/);
        expect(node.type.name).not.toBe("picture");
      });
    }
  });

  it("leave every official letter as it is, so that its email is too", () => {
    const applets = new URL("../../../../../applets/", import.meta.url);
    let letters = 0;
    for (const folder of readdirSync(applets, { withFileTypes: true })) {
      if (!folder.isDirectory()) continue;
      const json = JSON.parse(
        readFileSync(new URL(`${folder.name}/applet.json`, applets), "utf8"),
      ) as unknown;
      const texts: string[] = [];
      const walk = (value: unknown): void => {
        if (typeof value === "string") texts.push(value);
        else if (value && typeof value === "object") Object.values(value).forEach(walk);
      };
      walk(json);
      for (const text of texts) {
        const variables = Object.fromEntries(
          [...text.matchAll(/\{([a-z]\w*)\}/gi)].map((m) => [m[1]!, m[1]!]),
        );
        const { doc, write } = documentOf(
          schemaFor({ pictures: false, settings: false, variables }),
          text,
        );
        expect(write(doc)).toBe(text);
        if (Object.keys(variables).length > 0) letters++;
      }
    }
    expect(letters).toBeGreaterThan(5);
  });

  it("are kept in the paragraph that is written anew, and where they are a link's address", () => {
    const next = random(4);
    for (let n = 0; n < 2000; n++) {
      const source = Array.from(
        { length: 1 + Math.floor(next() * 5) },
        () => LETTER[Math.floor(next() * LETTER.length)]!,
      ).join("\n\n");
      // Every block is new: nothing of the text as it was is used.
      const text = documentOf(letter, "").write(
        letter.nodes.doc!.create(null, nodesOf(letter, source)),
      );
      const names = (t: string) => t.match(/\{\w+\}/g) ?? [];
      const expected = source.replace(/\[x\]\(\{unknown_name\}\)/g, "x");
      expect(names(text), JSON.stringify([source, text])).toEqual(
        // A link to an unknown one is no link here either: only its words are read.
        text.includes("({unknown_name})") ? names(source) : names(expected),
      );
      expect(text).not.toContain("variable.invalid");
    }
  });

  it("can be a link's address, shown as it is written", () => {
    const labels = { link: "Länken" };
    const href = variableAddress(" {link} ", labels);
    expect(shownAddress(href!)).toBe("{link}");
    expect(variableAddress("{other}", labels)).toBeNull();
    expect(variableAddress("{link}", undefined)).toBeNull();
  });

  it("are text where the text has none", () => {
    expect(unitOf(schema, "{club_name}")).toBeNull();
    expect(unitOf(letter, "{club_name}")?.attrs.name).toBe("club_name");
    expect(unitOf(letter, "{unknown_name}")).toBeNull();
  });
});
