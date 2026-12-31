// SPDX-License-Identifier: AGPL-3.0-only
// A QR code (ISO/IEC 18004) of an address, for a sign to print (P4.1): bytes,
// error correction M, versions 1 to 10 (213 bytes). Made here, so that no
// address is sent to a service that draws them: on the server, and in the
// browser for a friend's code, which nothing but the page may keep (P3.25).

const EC_PER_BLOCK = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const CODEWORDS = [26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
/** Error correction M in the format bits. */
const LEVEL_M = 0;

/** In the field GF(2^8) with the code's polynomial 0x11d. */
function multiply(a: number, b: number): number {
  let product = 0;
  for (let i = 7; i >= 0; i--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((b >>> i) & 1) * a;
  }
  return product;
}

/** The Reed-Solomon remainder of `data`, `degree` bytes. */
function errorCorrection(data: readonly number[], degree: number): number[] {
  const divisor = Array.from({ length: degree }, (_, i): number => (i === degree - 1 ? 1 : 0));
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      divisor[j] = multiply(divisor[j]!, root) ^ (divisor[j + 1] ?? 0);
    }
    root = multiply(root, 2);
  }
  const remainder = Array.from({ length: degree }, () => 0);
  for (const byte of data) {
    const factor = byte ^ remainder.shift()!;
    remainder.push(0);
    divisor.forEach((d, i) => (remainder[i]! ^= multiply(d, factor)));
  }
  return remainder;
}

/** The data with its error correction, the blocks' bytes taken in turn. */
function codewords(bytes: Uint8Array, version: number): number[] {
  const [total, blocks, ec] = [CODEWORDS, BLOCKS, EC_PER_BLOCK].map((t) => t[version - 1]!) as [
    number,
    number,
    number,
  ];
  const capacity = total - blocks * ec;
  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(4, 4);
  push(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) push(byte, 8);
  push(0, Math.min(4, capacity * 8 - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) data.push(pad);

  const short = blocks - (total % blocks);
  const size = Math.floor(total / blocks) - ec;
  const parts: number[][] = [];
  for (let i = 0, at = 0; i < blocks; i++) {
    const length = size + (i < short ? 0 : 1);
    parts.push(data.slice(at, at + length));
    at += length;
  }
  const corrections = parts.map((part) => errorCorrection(part, ec));
  const result: number[] = [];
  for (let i = 0; i <= size; i++) for (const p of parts) if (i < p.length) result.push(p[i]!);
  for (let i = 0; i < ec; i++) for (const c of corrections) result.push(c[i]!);
  return result;
}

type Grid = boolean[][];
const grid = (size: number): Grid =>
  Array.from({ length: size }, () => Array.from({ length: size }, () => false));

const MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** How hard a pattern is to read: runs, blocks, false finders, and too much of one colour. */
function penalty(dark: Grid): number {
  const size = dark.length;
  let sum = 0;
  const lines = [...dark, ...dark.map((_, x) => dark.map((row) => row[x]!))];
  for (const line of lines) {
    const text = line.map((d) => (d ? "1" : "0")).join("");
    for (const [run] of text.matchAll(/0{5,}|1{5,}/g)) sum += run.length - 2;
    for (const pattern of ["10111010000", "00001011101"]) {
      for (let at = text.indexOf(pattern); at >= 0; at = text.indexOf(pattern, at + 1)) sum += 40;
    }
  }
  let count = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = dark[y]![x]!;
      if (d) count++;
      if (x && y && d === dark[y - 1]![x] && d === dark[y]![x - 1] && d === dark[y - 1]![x - 1]) {
        sum += 3;
      }
    }
  }
  return sum + Math.floor(Math.abs((count * 20) / (size * size) - 10)) * 10;
}

/** The code's squares, row by row: true is dark. Without the white edge it needs. */
export function qrCode(text: string): Grid {
  const bytes = new TextEncoder().encode(text);
  const version =
    CODEWORDS.findIndex(
      (total, i) => total - BLOCKS[i]! * EC_PER_BLOCK[i]! >= bytes.length + (i < 9 ? 2 : 3),
    ) + 1;
  if (version === 0) throw new RangeError("too long for a QR code");
  const size = version * 4 + 17;
  const dark = grid(size);
  const fixed = grid(size);
  const set = (x: number, y: number, on: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    dark[y]![x] = on;
    fixed[y]![x] = true;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ] as const) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, ring !== 2 && ring !== 4);
      }
    }
  }
  const middles = version < 2 ? [] : version < 7 ? [6, size - 7] : [6, size / 2 - 0.5, size - 7];
  for (const cy of middles) {
    for (const cx of middles) {
      if ((cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6))
        continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }
  if (version >= 7) {
    let rest = version;
    for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
    const bits = (version << 12) | rest;
    for (let i = 0; i < 18; i++) {
      const [a, b] = [size - 11 + (i % 3), Math.floor(i / 3)];
      set(a, b, ((bits >>> i) & 1) === 1);
      set(b, a, ((bits >>> i) & 1) === 1);
    }
  }
  const format = (mask: number) => {
    const data = (LEVEL_M << 3) | mask;
    let rest = data;
    for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
    const bits = ((data << 10) | rest) ^ 0x5412;
    const bit = (i: number) => ((bits >>> i) & 1) === 1;
    for (let i = 0; i < 6; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  format(0);

  const data = codewords(bytes, version);
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const up = ((right + 1) & 2) === 0;
    for (let step = 0; step < size; step++) {
      const y = up ? size - 1 - step : step;
      for (const x of [right, right - 1]) {
        if (fixed[y]![x]) continue;
        dark[y]![x] = i < data.length * 8 && ((data[i >>> 3]! >>> (7 - (i & 7))) & 1) === 1;
        i++;
      }
    }
  }
  const apply = (mask: number) =>
    dark.forEach((row, y) =>
      row.forEach((d, x) => {
        if (!fixed[y]![x] && MASKS[mask]!(x, y)) row[x] = !d;
      }),
    );
  let best = { mask: 0, points: Infinity };
  for (let mask = 0; mask < 8; mask++) {
    apply(mask);
    format(mask);
    const points = penalty(dark);
    if (points < best.points) best = { mask, points };
    apply(mask);
  }
  apply(best.mask);
  format(best.mask);
  return dark;
}

/** The code as one SVG path, a unit per square, with its white edge of four. */
export function qrPath(text: string): { path: string; size: number } {
  const code = qrCode(text);
  const path = code
    .flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x + 4} ${y + 4}h1v1h-1z`] : [])))
    .join("");
  return { path, size: code.length + 8 };
}
