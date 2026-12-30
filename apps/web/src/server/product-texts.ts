// SPDX-License-Identifier: AGPL-3.0-only

/** Every text of a built help file with the product's name filled in. */
export function named<T>(value: T, product: string): T {
  if (typeof value === "string") return value.replaceAll("{product}", product) as T;
  if (Array.isArray(value)) return value.map((v: unknown) => named(v, product)) as T;
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, named(v, product)])) as T;
  }
  return value;
}
