// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { FONT_FILE, GLYPHS_FILE, glyphsModule, makeGlyphs } from "./map-glyphs.ts";

interface Letter {
  bitmap: Buffer;
  width: number;
  height: number;
  left: number;
  top: number;
  advance: number;
}

/** Reads a glyph file as MapLibre does. */
function read(file: Buffer): Map<string, Letter> {
  const fields = (bytes: Buffer) => {
    const found: [number, number | Buffer][] = [];
    let at = 0;
    const varint = () => {
      let [value, factor] = [0, 1];
      for (; bytes[at]! > 127; factor *= 128) value += (bytes[at++]! - 128) * factor;
      return value + bytes[at++]! * factor;
    };
    while (at < bytes.length) {
      const tag = varint();
      if (tag % 8 === 0) found.push([tag / 8, varint()]);
      else {
        const length = varint();
        found.push([(tag - 2) / 8, bytes.subarray(at, (at += length))]);
      }
    }
    return found;
  };
  const signed = (value: number) => (value % 2 ? -(value + 1) / 2 : value / 2);
  const [[, stack]] = fields(file) as [[number, Buffer]];
  const letters = new Map<string, Letter>();
  for (const [field, message] of fields(stack)) {
    if (field !== 3) continue;
    const g = new Map(fields(message as Buffer));
    letters.set(String.fromCodePoint(g.get(1) as number), {
      bitmap: (g.get(2) as Buffer | undefined) ?? Buffer.alloc(0),
      width: g.get(3) as number,
      height: g.get(4) as number,
      left: signed(g.get(5) as number),
      top: signed(g.get(6) as number),
      advance: g.get(7) as number,
    });
  }
  return letters;
}

describe("the letters of the app's map", () => {
  const files = makeGlyphs(readFileSync(FONT_FILE));
  const latin = read(files.get("0-255")!);

  it("are what the typeface gives (`pnpm dev:map-glyphs` writes them again)", () => {
    expect(readFileSync(GLYPHS_FILE, "utf8") === glyphsModule(files)).toBe(true);
  });

  it("have those of Swedish, Norwegian and Sami names", () => {
    for (const letter of "ABCabc0189åäöæøéü -.") expect(latin.has(letter), letter).toBe(true);
    const extended = read(files.get("256-511")!);
    for (const letter of "čđŋšŧž") expect(extended.has(letter), letter).toBe(true);
  });

  it("have a picture of the size they say, with the margin", () => {
    for (const { bitmap, width, height } of latin.values())
      expect(bitmap.length).toBe(width && (width + 6) * (height + 6));
    expect(latin.get(" ")).toMatchObject({ width: 0, height: 0 });
    expect(latin.get(" ")!.advance).toBeGreaterThan(3);
  });

  it("are inside where the ink is and outside in the holes", () => {
    const at = ({ bitmap, width }: Letter, x: number, y: number) =>
      bitmap[(y + 3) * (width + 6) + x + 3]!;
    const [l, o] = [latin.get("l")!, latin.get("O")!];
    expect(at(l, Math.floor(l.width / 2), Math.floor(l.height / 2))).toBeGreaterThan(192);
    expect(at(o, Math.floor(o.width / 2), Math.floor(o.height / 2))).toBeLessThan(100);
    expect(at(o, 1, Math.floor(o.height / 2))).toBeGreaterThan(192);
    // A letter with an accent is made of two parts, and is higher.
    expect(latin.get("Å")!.top).toBeGreaterThan(latin.get("A")!.top);
    expect(latin.get("Å")!.advance).toBe(latin.get("A")!.advance);
  });
});
