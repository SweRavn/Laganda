// SPDX-License-Identifier: AGPL-3.0-only
// Notes in HEVC's head are written over in place, whatever their length.

import { describe, expect, it } from "vitest";

import { blankHevcNotes, FilmRefusedError } from "./media.ts";

/** An `hvcC` box with one unit of each type and size. */
function head(units: [type: number, size: number][]): Buffer {
  const body = Buffer.concat([
    ...[Buffer.from("hvcC"), Buffer.alloc(22), Buffer.from([units.length])],
    ...units.map(([type, size]) => {
      const start = Buffer.from([0x80 | type, 0, 1, size >> 8, size & 0xff]);
      return Buffer.concat([start, Buffer.alloc(size, "x")]);
    }),
  ]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length + 4);
  return Buffer.concat([Buffer.from("before"), length, body]);
}

describe("blankHevcNotes", () => {
  it.each([6, 20, 256, 257, 258, 259, 260, 261, 600, 1300])("a note of %i bytes", (size) => {
    const [change, ...others] = blankHevcNotes(
      head([
        [33, 40],
        [39, size],
      ]),
    );
    expect(others).toEqual([]);
    const note = change!.bytes;
    expect(note).toHaveLength(size - 2);
    expect(note.includes("x")).toBe(false);
    // Type 3 (filler), its length, that many bytes, the stop bit.
    expect(note[0]).toBe(3);
    let [length, at] = [0, 1];
    for (; note[at] === 255; at++) length += 255;
    length += note[at]!;
    const stop = at + 1 + length;
    expect(note[stop]).toBe(0x80);
    expect([...note.subarray(stop + 1)].every((byte) => byte === 0)).toBe(true);
    expect(note.length - stop).toBeLessThanOrEqual(2);
  });

  it("leaves what is needed to play it, and refuses a head that does not add up", () => {
    expect(
      blankHevcNotes(
        head([
          [32, 24],
          [33, 40],
          [34, 9],
        ]),
      ),
    ).toEqual([]);
    const broken = head([[33, 40]]);
    broken.writeUInt16BE(4000, broken.length - 42);
    expect(() => blankHevcNotes(broken)).toThrow(FilmRefusedError);
  });
});
