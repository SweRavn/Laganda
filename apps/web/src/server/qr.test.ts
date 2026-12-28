// SPDX-License-Identifier: AGPL-3.0-only
// A QR code of ours is read by a reader that is not ours, in every size.

import jsQr from "jsqr";
import { describe, expect, it } from "vitest";

import { qrCode, qrPath } from "./qr.ts";

function read(code: boolean[][]): string | null {
  const scale = 4;
  const size = (code.length + 8) * scale;
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const on = code[Math.floor(y / scale) - 4]?.[Math.floor(x / scale) - 4];
      if (on) pixels.fill(0, (y * size + x) * 4, (y * size + x) * 4 + 3);
    }
  }
  return jsQr(pixels, size, size)?.data ?? null;
}

describe("qrCode", () => {
  it.each([1, 14, 15, 26, 42, 62, 84, 106, 122, 152, 180, 213])("%i bytes", (length) => {
    const text = "https://example.org/filming/strandvikens-vk?".repeat(5).slice(0, length);
    expect(read(qrCode(text))).toBe(text);
  });

  it("other letters than English", () => {
    expect(read(qrCode("Får vi filma på Å-vallen?"))).toBe("Får vi filma på Å-vallen?");
  });

  it("says so when the text is too long, and is a path for the page", () => {
    expect(() => qrCode("x".repeat(214))).toThrow(RangeError);
    const { path, size } = qrPath("https://example.org");
    expect(size).toBe(33);
    expect(path).toMatch(/^M4 4h1v1h-1z/);
  });
});
