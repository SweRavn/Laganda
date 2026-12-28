// SPDX-License-Identifier: AGPL-3.0-only
// The letters on the app's map (P3.30, ADR 0089): MapLibre Native draws Latin
// text only from "glyph files", so they are made here from Figtree, the app's
// typeface (OFL-1.1, apps/mobile/assets/fonts), and served by the API
// (apps/api/src/modules/maps). `pnpm dev:map-glyphs` writes them again; the
// result depends on the font file alone, and a test compares the two.
//
// The format is the one MapLibre reads: per 256 characters one protocol buffer
// with a small picture per letter, 24 pixels to the em, where each pixel says
// how far it is from the letter's outline (a signed distance field), 3 pixels
// of margin and 8 pixels of reach, the outline at 192 of 255.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { repoRoot } from "./paths.ts";

export const FONT_FILE = join(repoRoot, "apps/mobile/assets/fonts/Figtree-Regular.ttf");
export const GLYPHS_FILE = join(repoRoot, "apps/api/src/modules/maps/glyphs.data.ts");
/** The name the app's style asks for ({fontstack}). */
const FONT_NAME = "Figtree";

const EM = 24;
const MARGIN = 3;
const REACH = 8;
const OUTLINE = 192;
/**
 * MapLibre puts a line's middle 8 units over the base line of a font whose
 * ascender is 25; with Figtree's capitals (0.7 em) that is their middle too.
 */
const ASCENDER = 25;
/** A curve becomes this many lines: less than a hundredth of a pixel from it. */
const STEPS = 8;

/**
 * The Northern Sami letter that Figtree does not have, drawn without its bar:
 * the library would leave it out of the name altogether.
 */
const INSTEAD: [string, string][] = [
  ["Ŧ", "T"],
  ["ŧ", "t"],
];

type Point = readonly [number, number];
interface Outline {
  contours: Point[][];
  advance: number;
}

/** The parts of a TrueType file that an outline needs. */
function readFont(font: Buffer) {
  const tables = new Map<string, number>();
  for (let i = 0; i < font.readUInt16BE(4); i++) {
    const at = 12 + i * 16;
    tables.set(font.toString("latin1", at, at + 4), font.readUInt32BE(at + 8));
  }
  const table = (name: string) => {
    const at = tables.get(name);
    if (at === undefined) throw new Error(`the font has no ${name} table`);
    return at;
  };
  const head = table("head");
  const scale = EM / font.readUInt16BE(head + 18);
  const longOffsets = font.readInt16BE(head + 50) === 1;
  const [loca, glyf, hmtx] = [table("loca"), table("glyf"), table("hmtx")];
  const metrics = font.readUInt16BE(table("hhea") + 34);
  const offsetOf = (glyph: number) =>
    longOffsets ? font.readUInt32BE(loca + glyph * 4) : font.readUInt16BE(loca + glyph * 2) * 2;

  function contoursOf(glyph: number): Point[][] {
    const start = offsetOf(glyph);
    if (start === offsetOf(glyph + 1)) return [];
    let at = glyf + start;
    const count = font.readInt16BE(at);
    at += 10;
    return count < 0 ? partsOf(at) : simple(at, count);
  }

  /** A letter with an accent: other glyphs, moved and sometimes scaled. */
  function partsOf(from: number): Point[][] {
    const contours: Point[][] = [];
    for (let at = from, flags = 0x20; flags & 0x20;) {
      flags = font.readUInt16BE(at);
      const part = font.readUInt16BE(at + 2);
      at += 4;
      if (!(flags & 0x2)) throw new Error("a part placed by point numbers: not supported");
      const wide = flags & 0x1;
      const dx = wide ? font.readInt16BE(at) : font.readInt8(at);
      const dy = wide ? font.readInt16BE(at + 2) : font.readInt8(at + 1);
      at += wide ? 4 : 2;
      const next = () => {
        at += 2;
        return font.readInt16BE(at - 2) / 16384;
      };
      let [a, b, c, d] = [1, 0, 0, 1];
      if (flags & 0x8) a = d = next();
      else if (flags & 0x40) [a, d] = [next(), next()];
      else if (flags & 0x80) [a, b, c, d] = [next(), next(), next(), next()];
      for (const contour of contoursOf(part))
        contours.push(contour.map(([x, y]) => [a * x + c * y + dx, b * x + d * y + dy]));
    }
    return contours;
  }

  function simple(from: number, count: number): Point[][] {
    let at = from;
    const ends = Array.from({ length: count }, (_, i) => font.readUInt16BE(at + i * 2));
    at += count * 2;
    at += 2 + font.readUInt16BE(at);
    const total = ends.at(-1)! + 1;
    const flags: number[] = [];
    while (flags.length < total) {
      const flag = font.readUInt8(at++);
      const times = flag & 0x8 ? font.readUInt8(at++) + 1 : 1;
      for (let i = 0; i < times; i++) flags.push(flag);
    }
    const coordinates = (short: number, same: number) => {
      let value = 0;
      return flags.map((flag) => {
        if (flag & short) value += font.readUInt8(at++) * (flag & same ? 1 : -1);
        else if (!(flag & same)) {
          value += font.readInt16BE(at);
          at += 2;
        }
        return value;
      });
    };
    const xs = coordinates(0x2, 0x10);
    const ys = coordinates(0x4, 0x20);
    return ends.map((end, i) => {
      const first = i === 0 ? 0 : ends[i - 1]! + 1;
      const points = flags.slice(first, end + 1).map((flag, j) => ({
        at: [xs[first + j]!, ys[first + j]!] as Point,
        on: (flag & 1) === 1,
      }));
      return flatten(points);
    });
  }

  function advanceOf(glyph: number): number {
    return font.readUInt16BE(hmtx + Math.min(glyph, metrics - 1) * 4);
  }

  /** Every character of the font up to U+FFFF: what a glyph file can name. */
  function characters(): Map<number, number> {
    const cmap = table("cmap");
    for (let i = 0; i < font.readUInt16BE(cmap + 2); i++) {
      const at = cmap + font.readUInt32BE(cmap + 4 + i * 8 + 4);
      if (font.readUInt16BE(at) !== 4) continue;
      const found = new Map<number, number>();
      const segments = font.readUInt16BE(at + 6);
      const [ends, starts] = [at + 14, at + 16 + segments];
      const [deltas, ranges] = [starts + segments, starts + segments * 2];
      for (let s = 0; s < segments; s += 2) {
        const range = font.readUInt16BE(ranges + s);
        const start = font.readUInt16BE(starts + s);
        for (let c = start; c <= font.readUInt16BE(ends + s) && c < 0xffff; c++) {
          let glyph = range ? font.readUInt16BE(ranges + s + range + (c - start) * 2) : c;
          if (glyph || !range) glyph = (glyph + font.readUInt16BE(deltas + s)) & 0xffff;
          if (glyph) found.set(c, glyph);
        }
      }
      return found;
    }
    throw new Error("the font has no character table of format 4");
  }

  return {
    characters,
    outline: (glyph: number): Outline => ({
      advance: advanceOf(glyph) * scale,
      contours: contoursOf(glyph).map((c) => c.map(([x, y]) => [x * scale, y * scale])),
    }),
  };
}

const middle = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** Quadratic curves as lines. Between two points off the outline lies one on it. */
function flatten(points: { at: Point; on: boolean }[]): Point[] {
  const all = points.flatMap((p, i) => {
    const next = points[(i + 1) % points.length]!;
    return p.on || next.on ? [p] : [p, { at: middle(p.at, next.at), on: true }];
  });
  const first = all.findIndex((p) => p.on);
  const ring = [...all.slice(first), ...all.slice(0, first), all[first]!];
  const line: Point[] = [];
  for (let i = 0; i < ring.length - 1; i++) {
    if (ring[i]!.on) {
      line.push(ring[i]!.at);
      continue;
    }
    const [from, over, to] = [ring[i - 1]!.at, ring[i]!.at, ring[i + 1]!.at];
    for (let step = 1; step < STEPS; step++) {
      const t = step / STEPS;
      line.push(middleAt(middleAt(from, over, t), middleAt(over, to, t), t));
    }
  }
  return line;
}
const middleAt = (a: Point, b: Point, t: number): Point => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
];

interface Glyph {
  id: number;
  bitmap: Buffer;
  width: number;
  height: number;
  left: number;
  top: number;
  advance: number;
}

function draw(id: number, { contours, advance }: Outline): Glyph {
  const lines = contours.flatMap((c) => c.map((p, i) => [p, c[(i + 1) % c.length]!] as const));
  const size = { id, advance: Math.round(advance) };
  if (lines.length === 0)
    return { ...size, bitmap: Buffer.alloc(0), width: 0, height: 0, left: 0, top: 0 };
  const xs = contours.flat().map((p) => p[0]);
  const ys = contours.flat().map((p) => p[1]);
  const [left, right] = [Math.floor(Math.min(...xs)), Math.ceil(Math.max(...xs))];
  const [bottom, top] = [Math.floor(Math.min(...ys)), Math.ceil(Math.max(...ys))];
  const [width, height] = [right - left, top - bottom];
  const across = width + 2 * MARGIN;
  const bitmap = Buffer.alloc(across * (height + 2 * MARGIN));
  for (let i = 0; i < bitmap.length; i++) {
    const x = left - MARGIN + (i % across) + 0.5;
    const y = top + MARGIN - Math.floor(i / across) - 0.5;
    let [nearest, winding] = [Infinity, 0];
    for (const [[ax, ay], [bx, by]] of lines) {
      const [dx, dy] = [bx - ax, by - ay];
      const along = ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1);
      const t = Math.min(1, Math.max(0, along));
      nearest = Math.min(nearest, (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2);
      if (ay <= y !== by <= y && x < ax + ((y - ay) / dy) * dx) winding += dy > 0 ? 1 : -1;
    }
    const distance = Math.sqrt(nearest) * (winding === 0 ? -1 : 1);
    bitmap[i] = Math.min(255, Math.max(0, Math.round(OUTLINE + (distance * 256) / REACH)));
  }
  return { ...size, bitmap, width, height, left, top: top - ASCENDER };
}

/** A protocol buffer's number, and a field with one or with bytes. */
function varint(value: number): Buffer {
  const bytes: number[] = [];
  let rest = value;
  for (; rest > 127; rest = Math.floor(rest / 128)) bytes.push((rest % 128) + 128);
  return Buffer.from([...bytes, rest]);
}
const number = (field: number, value: number) => Buffer.concat([varint(field * 8), varint(value)]);
const signed = (field: number, value: number) =>
  number(field, value < 0 ? -2 * value - 1 : 2 * value);
const bytes = (field: number, value: Buffer | string) => {
  const content = Buffer.from(value);
  return Buffer.concat([varint(field * 8 + 2), varint(content.length), content]);
};

const glyphMessage = (g: Glyph) =>
  Buffer.concat([
    number(1, g.id),
    ...(g.bitmap.length > 0 ? [bytes(2, g.bitmap)] : []),
    number(3, g.width),
    number(4, g.height),
    signed(5, g.left),
    signed(6, g.top),
    number(7, g.advance),
  ]);

/** One file per 256 characters that the font has any of, by its name ("0-255"). */
export function makeGlyphs(font: Buffer): Map<string, Buffer> {
  const { characters, outline } = readFont(font);
  const ranges = new Map<string, Buffer[]>();
  const found = characters();
  for (const [missing, other] of INSTEAD)
    found.set(missing.codePointAt(0)!, found.get(other.codePointAt(0)!)!);
  for (const [character, glyph] of [...found].sort((a, b) => a[0] - b[0])) {
    const first = character - (character % 256);
    const name = `${first}-${first + 255}`;
    const range = ranges.get(name) ?? [];
    range.push(bytes(3, glyphMessage(draw(character, outline(glyph)))));
    ranges.set(name, range);
  }
  return new Map(
    [...ranges].map(([name, glyphs]) => [
      name,
      bytes(1, Buffer.concat([bytes(1, FONT_NAME), bytes(2, name), ...glyphs])),
    ]),
  );
}

/** The module the API serves them from. */
export function glyphsModule(files: Map<string, Buffer>): string {
  const hash = createHash("sha256");
  for (const [name, file] of files) hash.update(name).update(file);
  const lines = [...files].map(([name, file]) => `  "${name}":\n    "${file.toString("base64")}",`);
  return `// SPDX-License-Identifier: AGPL-3.0-only
// Written by \`pnpm dev:map-glyphs\` (packages/devtools/src/map-glyphs.ts) from
// Figtree (OFL-1.1, apps/mobile/assets/fonts/OFL.txt). Do not change by hand.
/** Another version has another address, so a phone may keep the files for long. */
export const GLYPHS_VERSION = "${hash.digest("hex").slice(0, 12)}";
export const GLYPHS: Readonly<Record<string, string>> = {
${lines.join("\n")}
};
`;
}

/** `pnpm dev:map-glyphs` */
export function writeMapGlyphs(): void {
  const files = makeGlyphs(readFileSync(FONT_FILE));
  writeFileSync(GLYPHS_FILE, glyphsModule(files));
  const size = [...files.values()].reduce((sum, file) => sum + file.length, 0);
  console.log(`${files.size} glyph files, ${Math.round(size / 1024)} KB: ${GLYPHS_FILE}`);
}
