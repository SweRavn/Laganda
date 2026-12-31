// SPDX-License-Identifier: AGPL-3.0-only
// The same picture as the one that another reader reads in the web's tests
// (apps/web, qr.test.ts, every size).
import { createHash } from "node:crypto";

import { expect, it } from "vitest";

import { qrPath } from "./qr.ts";

it("draws a friend's link (P3.25 part E)", () => {
  const code = "abcDEF_0123456789-abcdefghijklmnopqrstuvwxy";
  const { path, size } = qrPath(`https://club.example.org/me/training/friends/code#${code}`);
  expect(size).toBe(49);
  expect(createHash("sha256").update(path).digest("hex")).toBe(
    "b83fe5286988177f67f74b03ffb582ca658881462b6d64bde9cdf170b9c05a70",
  );
});
