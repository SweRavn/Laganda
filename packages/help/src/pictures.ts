// SPDX-License-Identifier: AGPL-3.0-only
// The screenshots on disk (P3.14 part D): packages/help/screenshots, WebP,
// taken at two pixels per point. Node only.

import { readdirSync, readFileSync } from "node:fs";

import { type Locale, SUPPORTED_LOCALES } from "@laganda/i18n";

/** At most 60 KB each (P3.14 decision 9). */
export const MAX_PICTURE_BYTES = 60 * 1024;
/** Pixels per point: a picture is shown at half its size, and is sharp on a phone. */
export const PICTURE_SCALE = 2;

const FOLDER = new URL("../screenshots/", import.meta.url);
export const pictureFile = (locale: Locale, id: string): URL =>
  new URL(`${locale}/${id}.webp`, FOLDER);

export interface PictureSize {
  width: number;
  height: number;
}

/** The size in a WebP file's header, in pixels; undefined when it is not a WebP. */
export function webpSize(file: Uint8Array): PictureSize | undefined {
  const bytes = Buffer.from(file.buffer, file.byteOffset, file.byteLength);
  if (bytes.length < 30 || bytes.toString("latin1", 0, 4) !== "RIFF") return undefined;
  if (bytes.toString("latin1", 8, 12) !== "WEBP") return undefined;
  switch (bytes.toString("latin1", 12, 16)) {
    case "VP8 ":
      return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
    case "VP8L": {
      const bits = bytes.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    case "VP8X":
      return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
    default:
      return undefined;
  }
}

/** The size a picture is shown at, or undefined when there is none. */
export function pictureSize(locale: Locale, id: string): PictureSize | undefined {
  let file: Buffer;
  try {
    file = readFileSync(pictureFile(locale, id));
  } catch {
    return undefined;
  }
  const size = webpSize(file);
  return (
    size && {
      width: Math.round(size.width / PICTURE_SCALE),
      height: Math.round(size.height / PICTURE_SCALE),
    }
  );
}

/** Every picture on disk. */
export const picturesOnDisk = (): { locale: Locale; id: string; bytes: number }[] =>
  SUPPORTED_LOCALES.flatMap((locale) =>
    readdirSync(new URL(`${locale}/`, FOLDER))
      .sort()
      .map((name) => {
        if (!name.endsWith(".webp")) throw new Error(`not a WebP: ${locale}/${name}`);
        const id = name.slice(0, -".webp".length);
        return { locale, id, bytes: readFileSync(pictureFile(locale, id)).length };
      }),
  );
