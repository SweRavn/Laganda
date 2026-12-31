// SPDX-License-Identifier: AGPL-3.0-only
// An exercise in a pass has `rows`, one per set: { amount, weight, done }.
// Before that it had one number of sets, one amount, one weight (or `weights`)
// and one `done`. Such passes are on the server's disk, and in phones that
// have not been online since.
export function withRows(item) {
  if (Array.isArray(item.rows)) return item;
  const { sets, amount, weight = null, weights, done, ...rest } = item;
  const count = Number.isInteger(sets) && sets >= 1 && sets <= 20 ? sets : 0;
  return {
    ...rest,
    rows: Array.from({ length: count }, (_, i) => ({
      amount,
      weight: weights ? (weights[i] ?? null) : weight,
      done: done === true,
    })),
  };
}
