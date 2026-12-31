// SPDX-License-Identifier: AGPL-3.0-only
// Takes out of a JPEG what is not the picture: where and when it was taken,
// the phone, a small copy of the picture before it was cropped, comments.

/** The JPEG without its extras, or null when it is not a whole JPEG. */
export function cleanJpeg(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const kept = [bytes.subarray(0, 2)];
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    if (marker === 0xff) {
      at++; // filling
      continue;
    }
    const end = at + 2 + bytes.readUInt16BE(at + 2);
    if (end > bytes.length || end < at + 4) return null;
    // APP1 to APP15 and comments; APP14 says how the colours are written.
    const extra = (marker >= 0xe1 && marker <= 0xef && marker !== 0xee) || marker === 0xfe;
    if (!extra) kept.push(bytes.subarray(at, end));
    at = end;
    if (marker !== 0xda) continue;
    // The picture itself, up to its end; what a phone puts after that goes too.
    const last = bytes.indexOf(Buffer.from([0xff, 0xd9]), at);
    if (last < 0) return null;
    // A picture in several scans has more segments between them, with the same
    // rules, but the browser's own (the only ones the page sends) have one.
    kept.push(bytes.subarray(at, last + 2));
    return Buffer.concat(kept);
  }
  return null;
}
