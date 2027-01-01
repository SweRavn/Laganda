// SPDX-License-Identifier: AGPL-3.0-only
// Loaded before the seed command by `pnpm db:ahead` (ahead.ts): this
// process's clock runs SEED_CLOCK_OFFSET_MS ahead. Only `Date` moves;
// PostgreSQL keeps its own clock, so the seed is run only some days ahead.

const offset = Number(process.env.SEED_CLOCK_OFFSET_MS);
if (!Number.isFinite(offset)) throw new Error("SEED_CLOCK_OFFSET_MS is not a number");

const RealDate = Date;

class ShiftedDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) super(RealDate.now() + offset);
    else super(...(args as [number]));
  }

  static override now(): number {
    return RealDate.now() + offset;
  }
}

globalThis.Date = ShiftedDate as DateConstructor;
