// SPDX-License-Identifier: AGPL-3.0-only
// The ready-made patterns of a club's header (P3.32 part B, ADR 0092): small
// tiles, drawn by us, that meet at their edges. The web uses them as a mask
// and the app draws them with react-native-svg; the colour is computed.

import type { MotifShape } from "./drawings.ts";

export const HEADER_PATTERNS = ["stripes", "waves", "dots", "peaks", "checks", "diamonds"] as const;
export type HeaderPattern = (typeof HEADER_PATTERNS)[number];

export interface PatternDrawing {
  width: number;
  height: number;
  shape: Omit<MotifShape, "cut">;
}

export const PATTERN_DRAWINGS: Readonly<Record<HeaderPattern, PatternDrawing>> = {
  stripes: {
    width: 20,
    height: 20,
    shape: { d: "M-5 5L5 -5M-5 25L25 -5M15 25L25 15", line: 5 },
  },
  waves: {
    width: 40,
    height: 16,
    shape: { d: "M-4 10.6L0 8C10 1 10 1 20 8S30 15 40 8L44 5.4", line: 3 },
  },
  dots: { width: 18, height: 18, shape: { d: "M9 5.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0 -7z" } },
  peaks: { width: 36, height: 18, shape: { d: "M0 18L10 3L20 18zM18 18L27 8L36 18z" } },
  checks: { width: 24, height: 24, shape: { d: "M0 0h12v12H0zM12 12h12v12H12z" } },
  diamonds: { width: 22, height: 22, shape: { d: "M11 3L19 11L11 19L3 11z" } },
};

/** The drawing, or null for a pattern of a later version. */
export const patternDrawing = (pattern: string | null | undefined): PatternDrawing | null =>
  (PATTERN_DRAWINGS as Partial<Record<string, PatternDrawing>>)[pattern ?? ""] ?? null;

/** The tile as an SVG file: black where the pattern is, for a mask. */
export function patternSvg(pattern: HeaderPattern): string {
  const { width, height, shape } = PATTERN_DRAWINGS[pattern];
  const paint = shape.line ? `fill="none" stroke="#000" stroke-width="${shape.line}"` : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}"><path d="${shape.d}" ${paint}/></svg>`
  );
}
