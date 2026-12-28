// SPDX-License-Identifier: AGPL-3.0-only
// What running the installation costs, and how long the money lasts (D.1 part
// A, ADR 0099). The operator writes what is paid in and what it costs; costs
// that repeat are expected each month until they are changed, and confirmed or
// corrected when the bill has come. Everything is counted here, in one place:
// the API shows it, the worker warns by it. Amounts are whole minor units and
// are rounded so that the money never seems to last longer than it does.
import { z } from "../zod.ts";

export const COST_FLOWS = ["contribution", "cost"] as const;
export type CostFlow = (typeof COST_FLOWS)[number];

/** Who paid in: the company that runs the service, or a gift. Never a name. */
export const CONTRIBUTION_KINDS = ["company", "gift"] as const;
/** Closed kinds of cost (ADR 0099 decision 2): never a supplier. */
export const COST_KINDS = [
  "servers",
  "storage",
  "messages",
  "maps",
  "film",
  "domains",
  "fees",
  "work",
  "other",
] as const;
const ENTRY_KINDS = [...CONTRIBUTION_KINDS, ...COST_KINDS] as const;
export type CostEntryKind = (typeof ENTRY_KINDS)[number];

export const COST_STATES = ["expected", "confirmed"] as const;
export type CostState = (typeof COST_STATES)[number];

export const COST_LIMITS = {
  /** A billion in the currency's whole units. */
  amountMinor: 100_000_000_000,
  note: 500,
  /** Months in one answer. */
  months: 36,
  marginMonths: 60,
  /** How far ahead a cost is written, and looked for when nothing costs anything yet. */
  aheadMonths: 12,
} as const;

/** With so many confirmed months, a month costs their mean; before that, what is expected. */
export const COST_MEAN_MONTHS = 3;
/** A limit further off than this is not a month worth naming. */
const LIMIT_FAR_MONTHS = 600;

// --- Months ("2027-01") -------------------------------------------------------------------

const monthIndex = (month: string) =>
  Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
const monthOf = (index: number) =>
  `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;
export const addCostMonths = (month: string, months: number): string =>
  monthOf(monthIndex(month) + months);
/** The month a time is in, in UTC. */
export const costMonth = (at: Date): string => at.toISOString().slice(0, 7);

// --- Counting -----------------------------------------------------------------------------

/** A row of `ops.cost_entries`. */
export interface CostEntryRow {
  id: string;
  month: string;
  flow: CostFlow;
  kind: CostEntryKind;
  amountMinor: number;
  state: CostState;
  given: boolean;
  note: string | null;
  /** What later months are expected to cost from this one on; null: this month says nothing of them. */
  repeatMinor: number | null;
  /** The first month of what repeats; null: this is it, or it does not repeat. */
  repeatsFrom: string | null;
  /** On the first: the last month it is expected. */
  repeatsUntil: string | null;
}

/** One line of a month: a written row, or what a repeating cost is expected to be. */
export interface CostItem {
  /** Null: nobody has written anything for this month. */
  entryId: string | null;
  flow: CostFlow;
  kind: CostEntryKind;
  amountMinor: number;
  state: CostState;
  given: boolean;
  note: string | null;
  /** The first entry of what repeats, what the next month is expected to cost, and the last month. */
  repeats: { entryId: string; nextMinor: number; until: string | null } | null;
}

export interface CostWarningLevels {
  warnFirstMonths: number;
  warnSecondMonths: number;
  limitMonths: number;
}

const itemOf = (row: CostEntryRow, repeats: CostItem["repeats"]): CostItem => ({
  entryId: row.id,
  flow: row.flow,
  kind: row.kind,
  amountMinor: row.amountMinor,
  state: row.state,
  given: row.given,
  note: row.note,
  repeats,
});

/** Every month's lines up to `to`: what is written, and what repeats. */
export function costItems(rows: readonly CostEntryRow[], to: string): Map<string, CostItem[]> {
  const months = new Map<string, CostItem[]>();
  const put = (month: string, item: CostItem) => {
    if (month > to) return;
    const items = months.get(month);
    if (items) items.push(item);
    else months.set(month, [item]);
  };
  const later = new Map<string, Map<string, CostEntryRow>>();
  for (const row of rows) {
    if (row.repeatsFrom === null) continue;
    const series = later.get(row.repeatsFrom) ?? new Map<string, CostEntryRow>();
    later.set(row.repeatsFrom, series.set(row.month, row));
  }
  for (const first of rows) {
    if (first.repeatsFrom !== null) continue;
    if (first.repeatMinor === null) {
      put(first.month, itemOf(first, null));
      continue;
    }
    const written = later.get(first.id) ?? new Map<string, CostEntryRow>();
    const until = first.repeatsUntil;
    // A month written before the cost was ended is still a cost.
    const last = [until ?? to, ...written.keys()].reduce((a, b) => (a > b ? a : b));
    let rate = first.repeatMinor;
    for (let month = first.month; month <= to && month <= last; month = addCostMonths(month, 1)) {
      const row = month === first.month ? first : written.get(month);
      rate = row?.repeatMinor ?? rate;
      const repeats = { entryId: first.id, nextMinor: rate, until };
      if (row) put(month, itemOf(row, repeats));
      else if (until === null || month <= until) {
        put(month, {
          ...itemOf(first, repeats),
          entryId: null,
          amountMinor: rate,
          state: "expected",
          note: null,
        });
      }
    }
  }
  return months;
}

/** What a month cost, was given, and got in. */
export interface CostMonthSums {
  contributedMinor: number;
  /** What clubs paid, without VAT; below zero when more was credited than paid. */
  incomeMinor: number;
  /** Paid costs: these are taken from the balance. */
  costMinor: number;
  /** Work that was given: shown, never taken from the balance. */
  givenMinor: number;
  /** Every paid cost is confirmed; null in a month without one. */
  confirmed: boolean | null;
}

export function costMonthSums(items: readonly CostItem[], incomeMinor: number): CostMonthSums {
  const paid = items.filter((i) => i.flow === "cost" && !i.given);
  const sum = (some: readonly CostItem[]) => some.reduce((n, i) => n + i.amountMinor, 0);
  return {
    contributedMinor: sum(items.filter((i) => i.flow === "contribution")),
    incomeMinor,
    costMinor: sum(paid),
    givenMinor: sum(items.filter((i) => i.flow === "cost" && i.given)),
    confirmed: paid.length > 0 ? paid.every((i) => i.state === "confirmed") : null,
  };
}

/** What "a month costs now" was counted from. */
export const COST_BASES = ["confirmed", "expected", "earlier"] as const;
export type CostBasis = (typeof COST_BASES)[number];

export interface CostStanding {
  /** Paid in and paid by clubs, minus paid costs, to the end of this month. */
  balanceMinor: number;
  /** What a month costs now; null when no cost is known. */
  monthCost: {
    amountMinor: number;
    /** With the work that is given, if it were paid. */
    withGivenMinor: number;
    basis: CostBasis;
    months: string[];
  } | null;
  /** How many months the balance lasts after this one, in tenths; null when no cost is known. */
  marginTenths: number | null;
  limitReached: boolean;
  /** When the limit is reached at the present rate; null when it is, is far off, or is not known. */
  limitMonth: string | null;
}

/** A month with its lines, its sums and what is left at its end. */
export interface CostMonth extends CostMonthSums {
  month: string;
  items: readonly CostItem[];
  balanceMinor: number;
}

/**
 * The whole account: every month that has anything, in order, and the
 * balance, the margin and the limit as of the month `current`. `to`: months
 * further ahead that are wanted too.
 */
export function costAccount(
  rows: readonly CostEntryRow[],
  income: ReadonlyMap<string, number>,
  current: string,
  limitMonths: number,
  to: string = current,
): { months: CostMonth[]; standing: CostStanding } {
  const ahead = addCostMonths(current, COST_LIMITS.aheadMonths);
  const items = costItems(rows, to > ahead ? to : ahead);
  let balanceMinor = 0;
  const months = [...new Set([...items.keys(), ...income.keys()])].sort().map((month) => {
    const own = items.get(month) ?? [];
    const sums = costMonthSums(own, income.get(month) ?? 0);
    balanceMinor += sums.contributedMinor + sums.incomeMinor - sums.costMinor;
    return { month, items: own, ...sums, balanceMinor };
  });
  return { months, standing: standingOf(months, current, limitMonths) };
}

function standingOf(
  months: readonly CostMonth[],
  current: string,
  limitMonths: number,
): CostStanding {
  const balanceMinor = months.filter((m) => m.month <= current).at(-1)?.balanceMinor ?? 0;
  const monthCost = monthCostOf(months, current);
  if (!monthCost) {
    return { balanceMinor, monthCost, marginTenths: null, limitReached: false, limitMonth: null };
  }
  const cost = monthCost.amountMinor;
  const marginTenths = Math.max(0, Math.floor((balanceMinor * 10) / cost));
  const limitReached = marginTenths <= limitMonths * 10;
  const ahead = Math.ceil((balanceMinor - limitMonths * cost) / cost);
  return {
    balanceMinor,
    monthCost,
    marginTenths,
    limitReached,
    limitMonth: limitReached || ahead > LIMIT_FAR_MONTHS ? null : addCostMonths(current, ahead),
  };
}

/**
 * The mean of the last three confirmed months, rounded up. Before there are
 * three: the dearer of this month and the next, as they are written or
 * expected, or the first month ahead that costs anything; when nothing is
 * expected, the latest months that did. The month that is not over is never
 * counted as confirmed: a bill may be missing.
 */
function monthCostOf(months: readonly CostMonth[], current: string): CostStanding["monthCost"] {
  const mean = (of: readonly CostMonth[], basis: CostBasis) => {
    const up = (value: (m: CostMonth) => number) =>
      Math.ceil(of.reduce((n, m) => n + value(m), 0) / of.length);
    const amountMinor = of.length > 0 ? up((m) => m.costMinor) : 0;
    if (amountMinor <= 0) return null;
    return {
      amountMinor,
      withGivenMinor: up((m) => m.costMinor + m.givenMinor),
      basis,
      months: of.map((m) => m.month),
    };
  };
  const past = months.filter((m) => m.month < current && m.confirmed !== null);
  const confirmed = past.filter((m) => m.confirmed);
  if (confirmed.length >= COST_MEAN_MONTHS) {
    return mean(confirmed.slice(-COST_MEAN_MONTHS), "confirmed");
  }
  const [first, second] = months.filter((m) => m.month >= current && m.costMinor > 0);
  if (!first) return mean(past.slice(-COST_MEAN_MONTHS), "earlier");
  const next = addCostMonths(current, 1);
  const dearer = second?.month === next && second.costMinor > first.costMinor ? second : first;
  return mean([dearer], "expected");
}

export type CostWarning = "first" | "second";

/**
 * Which warning to send, and what is sent since the margin was last above each
 * level. When both levels are passed at once only the second is sent: it says
 * the same, and more. An unknown margin changes nothing.
 */
export function nextCostWarning(
  marginTenths: number | null,
  levels: CostWarningLevels,
  sent: { first: boolean; second: boolean },
): { send: CostWarning | null; first: boolean; second: boolean } {
  if (marginTenths === null) return { send: null, ...sent };
  const first = marginTenths <= levels.warnFirstMonths * 10;
  const second = marginTenths <= levels.warnSecondMonths * 10;
  const send = second && !sent.second ? "second" : first && !sent.first ? "first" : null;
  return { send, first, second };
}

// --- The API ------------------------------------------------------------------------------

export const CostMonthSchema = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
const amount = z.number().int().min(0).max(COST_LIMITS.amountMinor);
const paid = amount.min(1);
const note = z
  .string()
  .trim()
  .max(COST_LIMITS.note)
  .transform((s) => s || null)
  .nullable()
  .default(null);

export const OpenCostsQuerySchema = z
  .object({ from: CostMonthSchema.optional(), to: CostMonthSchema.optional() })
  .refine(
    ({ from, to }) => !from || !to || (from <= to && addCostMonths(from, COST_LIMITS.months) > to),
    { path: ["to"], message: `at most ${COST_LIMITS.months} months, the first one first` },
  );
export type OpenCostsQuery = z.infer<typeof OpenCostsQuerySchema>;

export const CostSettingsSchema = z
  .object({
    /** The operators are told when the money lasts this many months, and again at the second. */
    warnFirstMonths: z.number().int(),
    warnSecondMonths: z.number().int(),
    limitMonths: z.number().int(),
    /** One currency for the whole account. */
    currency: z.string(),
  })
  .openapi("CostSettings");
export type CostSettings = z.infer<typeof CostSettingsSchema>;

const months = z.number().int().min(1).max(COST_LIMITS.marginMonths);
export const UpdateCostSettingsSchema = z
  .object({
    warnFirstMonths: months,
    warnSecondMonths: months,
    limitMonths: months,
    /** Only while nothing is written. */
    currency: z.string().regex(/^[A-Z]{3}$/),
  })
  .strict()
  .refine((s) => s.warnFirstMonths > s.warnSecondMonths, {
    path: ["warnSecondMonths"],
    message: "the second warning comes after the first",
  })
  .refine((s) => s.warnSecondMonths > s.limitMonths, {
    path: ["limitMonths"],
    message: "the warnings come before the limit",
  })
  .openapi("UpdateCostSettings");
export type UpdateCostSettingsInput = z.infer<typeof UpdateCostSettingsSchema>;

export const CostItemSchema = z
  .object({
    entryId: z.uuid().nullable(),
    flow: z.enum(COST_FLOWS),
    kind: z.enum(ENTRY_KINDS),
    amountMinor: z.number().int(),
    state: z.enum(COST_STATES),
    /** Work that nobody was paid for: it takes nothing from the balance. */
    given: z.boolean(),
    /** For the operators only. */
    note: z.string().nullable(),
    repeats: z
      .object({
        entryId: z.uuid(),
        /** What the month after is expected to cost. */
        nextMinor: z.number().int(),
        until: z.string().nullable(),
      })
      .nullable(),
  })
  .openapi("CostItem");

export const OpenCostsSchema = z
  .object({
    settings: CostSettingsSchema,
    /** This month; the balance is counted to its end. */
    month: z.string(),
    balanceMinor: z.number().int(),
    monthCost: z
      .object({
        amountMinor: z.number().int(),
        withGivenMinor: z.number().int(),
        basis: z.enum(COST_BASES),
        months: z.array(z.string()),
      })
      .nullable(),
    /** One decimal, rounded down; null when no cost is known. */
    marginMonths: z.number().nullable(),
    limitReached: z.boolean(),
    limitMonth: z.string().nullable(),
    /** Clubs have also paid in these, which the account does not count. */
    otherCurrencies: z.array(z.string()),
    /** Whether anything is written: the currency is then fixed. */
    empty: z.boolean(),
    /** The first month that has anything; null when none has. */
    firstMonth: z.string().nullable(),
    /** The months asked for that have anything, and this one; newest first. */
    months: z.array(
      z.object({
        month: z.string(),
        items: z.array(CostItemSchema),
        contributedMinor: z.number().int(),
        incomeMinor: z.number().int(),
        costMinor: z.number().int(),
        givenMinor: z.number().int(),
        /** Whether every paid cost is confirmed; null without one. */
        confirmed: z.boolean().nullable(),
        /** What is left at the end of the month; ahead, what is expected to be. */
        balanceMinor: z.number().int(),
      }),
    ),
  })
  .openapi("OpenCosts");
export type OpenCosts = z.infer<typeof OpenCostsSchema>;

export const CreateCostEntrySchema = z
  .discriminatedUnion("flow", [
    z
      .object({
        flow: z.literal("contribution"),
        month: CostMonthSchema,
        kind: z.enum(CONTRIBUTION_KINDS),
        amountMinor: paid,
        note,
      })
      .strict(),
    z
      .object({
        flow: z.literal("cost"),
        month: CostMonthSchema,
        kind: z.enum(COST_KINDS),
        amountMinor: paid,
        note,
        /** The same amount is expected each month from this one. */
        repeats: z.boolean().default(false),
        /** The bill has come; else it is expected. */
        confirmed: z.boolean().default(false),
        /** Only work. */
        given: z.boolean().default(false),
      })
      .strict()
      .refine((c) => !c.given || c.kind === "work", {
        path: ["given"],
        message: "only work can be given",
      }),
  ])
  .openapi("CreateCostEntry");
export type CreateCostEntryInput = z.infer<typeof CreateCostEntrySchema>;

/** What does not repeat, or when what repeats ends; what is left out stays as it is. */
export const UpdateCostEntrySchema = z
  .object({
    amountMinor: paid.optional(),
    confirmed: z.boolean().optional(),
    note: note.unwrap().optional(),
    /** Of what repeats: the last month it is expected; null: until further notice. */
    lastMonth: CostMonthSchema.nullable().optional(),
  })
  .strict()
  .openapi("UpdateCostEntry");
export type UpdateCostEntryInput = z.infer<typeof UpdateCostEntrySchema>;

/** One month of what repeats: confirmed as expected, or corrected. */
export const PutCostMonthSchema = z
  .object({
    amountMinor: amount,
    confirmed: z.boolean(),
    /** Left out: the note stays. */
    note: note.unwrap().optional(),
    /** The amount is expected in the months after, too. */
    changesLater: z.boolean().default(false),
  })
  .strict()
  .openapi("PutCostMonth");
export type PutCostMonthInput = z.infer<typeof PutCostMonthSchema>;

export const CostEntryParamsSchema = z.object({ entryId: z.uuid() });
export const CostEntryMonthParamsSchema = z.object({
  entryId: z.uuid(),
  month: CostMonthSchema,
});
