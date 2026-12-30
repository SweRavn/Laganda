// SPDX-License-Identifier: AGPL-3.0-only
/** The UUIDv7 timestamp (ms) of an ID, or null for another version. */
export function uuidv7Time(id: string): number | null {
  const hex = id.replace(/-/g, "");
  if (hex.length !== 32 || hex[12] !== "7") return null;
  return Number.parseInt(hex.slice(0, 12), 16);
}
