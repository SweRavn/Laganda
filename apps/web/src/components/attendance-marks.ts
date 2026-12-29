// SPDX-License-Identifier: AGPL-3.0-only
// The signs of the attendance grid (P3.40). Different shapes, so that nobody
// needs the colours.

import type { AttendanceGridMark } from "@laganda/shared";

export const SIGNS: Record<AttendanceGridMark, string> = {
  present: "✓",
  absent: "×",
  excused: "–",
  unmarked: "?",
};

/** A letter for each mark in the page's data; anything else is an empty cell. */
export const CODES: Record<AttendanceGridMark, string> = {
  present: "p",
  absent: "a",
  excused: "e",
  unmarked: "u",
};
