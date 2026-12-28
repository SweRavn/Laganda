// SPDX-License-Identifier: AGPL-3.0-only
// The fast check of the screenshots on every push (P3.14 part D): every
// picture that a page uses is declared and there in all languages, small
// enough, and none is left over. Whether they still look like the product is
// for the weekly run (.github/workflows/help-screenshots.yml).

import { SUPPORTED_LOCALES } from "@laganda/i18n";
import { describe, expect, it } from "vitest";

import { readHelp } from "./build.ts";
import { moveDates } from "./picture-dates.ts";
import { MAX_PICTURE_BYTES, pictureSize, picturesOnDisk, webpSize } from "./pictures.ts";
import { forLocale, HELP_SCREENSHOTS } from "./screenshots.ts";

const declared = Object.keys(HELP_SCREENSHOTS).sort();
const sources = readHelp();
const used = [
  ...new Set(
    SUPPORTED_LOCALES.flatMap((locale) =>
      sources[locale].flatMap((s) => s.blocks.flatMap((b) => (b.type === "picture" ? [b.id] : []))),
    ),
  ),
].sort();
const files = picturesOnDisk();

describe("the screenshots", () => {
  it("are declared when a page uses them, and used when declared", () => {
    expect(used).toEqual(declared);
  });

  it.each(SUPPORTED_LOCALES)("%s: are all there, and none is left over", (locale) => {
    expect(files.filter((f) => f.locale === locale).map((f) => f.id)).toEqual(declared);
    for (const id of declared) {
      const size = pictureSize(locale, id);
      expect(size, `${locale}/${id}`).toBeDefined();
      expect(size!.width, `${locale}/${id}`).toBeLessThanOrEqual(480);
    }
  });

  it("are small: 60 KB each, and 300 KB with their page", () => {
    expect(files.filter((f) => f.bytes > MAX_PICTURE_BYTES)).toEqual([]);
    for (const locale of SUPPORTED_LOCALES) {
      for (const page of sources[locale]) {
        const bytes = page.blocks.map((b) =>
          b.type === "picture" ? files.find((f) => f.locale === locale && f.id === b.id)!.bytes : 0,
        );
        expect(
          bytes.reduce((a, b) => a + b, 0),
          page.id,
        ).toBeLessThan(300 * 1024);
      }
    }
  });

  it("never show the kinds of page in decision 11", () => {
    const never =
      /protect|safeguarding|dietary|background-check|access-log|profile-views|health|data-protection/;
    for (const [id, shot] of Object.entries(HELP_SCREENSHOTS)) {
      for (const locale of SUPPORTED_LOCALES) {
        expect(forLocale(shot.path, locale), id).not.toMatch(never);
      }
      expect([shot.show, shot.mark ?? ""].join(" "), id).not.toMatch(never);
    }
  });
});

describe("a WebP's size", () => {
  const file = (kind: string, write: (b: Buffer) => void) => {
    const bytes = Buffer.alloc(40);
    bytes.write("RIFF", 0, "latin1");
    bytes.write(`WEBP${kind}`, 8, "latin1");
    write(bytes);
    return bytes;
  };
  it("is read from each kind of file", () => {
    const size = { width: 960, height: 700 };
    const lossy = file("VP8 ", (b) => {
      b.writeUInt16LE(960, 26);
      b.writeUInt16LE(700, 28);
    });
    const lossless = file("VP8L", (b) => b.writeUInt32LE(959 | (699 << 14), 21));
    const extended = file("VP8X", (b) => {
      b.writeUIntLE(959, 24, 3);
      b.writeUIntLE(699, 27, 3);
    });
    expect([lossy, lossless, extended].map(webpSize)).toEqual([size, size, size]);
    expect(webpSize(Buffer.from("not a picture, but long enough to look at"))).toBeUndefined();
  });
});

describe("the dates in a picture", () => {
  // A Monday, eight weeks before the reference week.
  const now = new Date("2027-01-04T12:00:00Z");
  it.each([
    ["sv", "lör 9 jan. 09:00", "lör 6 mars 09:00"],
    ["sv", "Lördag 9 januari 2027", "Lördag 6 mars 2027"],
    ["sv", "2027-01-09", "2027-03-06"],
    ["en", "Sat 9 Jan 2027, 09:00", "Sat 6 Mar 2027, 09:00"],
    ["nb", "lør. 9. januar", "lør. 6. mars"],
    ["nb", "Lørdag 26. Desember 2026", "Lørdag 20. Februar 2027"],
    ["sv", "Född 2017-05-04, 25 minuter, F2017", "Född 2017-05-04, 25 minuter, F2017"],
    ["en", "9 January 1980 and 12 maybe", "9 January 1980 and 12 maybe"],
  ] as const)("%s: %s", (locale, text, moved) => {
    expect(moveDates(text, locale, now)).toBe(moved);
  });

  it("are the same whichever week the picture is taken", () => {
    const later = new Date("2027-02-08T12:00:00Z");
    expect(moveDates("lör 13 feb.", "sv", later)).toBe(moveDates("lör 9 jan.", "sv", now));
  });
});
