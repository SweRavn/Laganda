// SPDX-License-Identifier: AGPL-3.0-only
// Where the money goes in the club (D.2, ADR 0083): what each section, team
// and training group brought in and cost in a year, for every member. Totals
// only: no people, no lines, no pay or reimbursements by themselves, and no
// group with fewer than five active members by itself.

import { z } from "../zod.ts";
import { BUDGET_METHODS, BUDGET_OUTCOMES, BUDGET_SOURCES } from "./budgets.ts";

/** Who sees the figures: every member, or those who read the club's budget. */
export const MONEY_FLOW_AUDIENCES = ["members", "board"] as const;
export type MoneyFlowAudience = (typeof MONEY_FLOW_AUDIENCES)[number];

/** How the club's shared costs are divided. The enum may grow (ADR 0029). */
export const MONEY_FLOW_SHARINGS = ["none", "members", "hours", "shares"] as const;
export type MoneyFlowSharing = (typeof MONEY_FLOW_SHARINGS)[number];

/** The board sees the page this many days before the members first do (ADR 0083 decision 2). */
export const MONEY_FLOW_NOTICE_DAYS = 30;
/** Finished years to choose from. */
export const MONEY_FLOW_YEARS = 5;
/** A year without books is shown this many months after it ended: late receipts are in by then. */
export const MONEY_FLOW_WAIT_MONTHS = 1;
/** Groups with a share of their own. */
export const MONEY_FLOW_SHARES_MAX = 500;

const isoDate = z.iso.date();
const minor = z.number().int();

export const MoneyFlowYearSchema = z.object({
  startsOn: isoDate,
  endsOn: isoDate,
  /** "2025", or "2025/26" when it crosses a new year. */
  name: z.string(),
});
export type MoneyFlowYear = z.infer<typeof MoneyFlowYearSchema>;

export const MoneyFlowPartSchema = z
  .object({
    /** The group; none: the club itself. */
    groupId: z.uuid().nullable(),
    /** The section it stands under; none: directly under the club. */
    parentId: z.uuid().nullable(),
    /** The group's name; empty for the club itself. */
    name: z.string(),
    /** What is the section's own, beside the groups that are listed under it. */
    rest: z.boolean(),
    /** Holds the money of several groups that are not shown one by one. */
    combined: z.boolean(),
    /** With everything below it. */
    incomeMinor: minor,
    costMinor: minor,
  })
  .openapi("MoneyFlowPart");
export type MoneyFlowPart = z.infer<typeof MoneyFlowPartSchema>;

export const MoneyFlowSchema = z
  .object({
    /** The club has chosen not to show the caller the figures: nothing else is said. */
    limited: z.boolean(),
    /** The members do not see the figures yet; the board does. */
    notYet: z.boolean(),
    /** For those who read the club's budget; null for others. */
    board: z
      .object({
        audience: z.enum(MONEY_FLOW_AUDIENCES),
        /** The first day the members see it; null: the board has not been told yet. */
        visibleFrom: isoDate.nullable(),
        canManage: z.boolean(),
      })
      .nullable(),
    /** The finished years to choose from, the latest first. */
    years: z.array(MoneyFlowYearSchema),
    year: MoneyFlowYearSchema.nullable(),
    /** The club is so small that its figures would say something about a person. */
    tooSmall: z.boolean(),
    currency: z.string().nullable(),
    /** Where the figures come from, and when fees are counted. */
    from: z.enum(BUDGET_OUTCOMES).nullable(),
    method: z.enum(BUDGET_METHODS).nullable(),
    /** Without books: what the figures cover. */
    sources: z.array(z.enum(BUDGET_SOURCES)),
    /** The way the club has chosen, and whether these figures are divided so. */
    sharing: z.enum(MONEY_FLOW_SHARINGS),
    divided: z.boolean(),
    totals: z.object({ incomeMinor: minor, costMinor: minor }),
    /** In the club's order of groups, a section before what is under it, the club itself last. */
    parts: z.array(MoneyFlowPartSchema),
    /** The board's own words. */
    comment: z.string().nullable(),
  })
  .openapi("MoneyFlow");
export type MoneyFlow = z.infer<typeof MoneyFlowSchema>;

export const MoneyFlowQuerySchema = z
  .object({
    /** The first day of one of the years; the latest when left out. */
    year: isoDate.optional(),
    /** The figures with the shared costs undivided, whatever the club has chosen. */
    undivided: z.enum(["true", "false"]).optional(),
  })
  .strict();
export type MoneyFlowQuery = z.infer<typeof MoneyFlowQuerySchema>;

const share = z.number().int().min(1).max(1000);
const SHARE = /^[0-9a-f-]{36}:[0-9]{1,4}$/;

export const MoneyFlowPreviewQuerySchema = z
  .object({
    year: isoDate.optional(),
    sharing: z.enum(MONEY_FLOW_SHARINGS),
    /** Shares to try, "groupId:share" with commas between; the saved ones when left out. */
    shares: z
      .string()
      .max(MONEY_FLOW_SHARES_MAX * 42)
      .refine((s) => s === "" || s.split(",").every((x) => SHARE.test(x)), "groupId:share,…")
      .optional(),
  })
  .strict();
export type MoneyFlowPreviewQuery = z.infer<typeof MoneyFlowPreviewQuerySchema>;

export const MoneyFlowSettingsSchema = z
  .object({
    audience: z.enum(MONEY_FLOW_AUDIENCES),
    sharing: z.enum(MONEY_FLOW_SHARINGS),
    comment: z.string().nullable(),
    visibleFrom: isoDate.nullable(),
    /** The club's groups in their order, with the share the club has written. */
    groups: z.array(
      z.object({
        id: z.uuid(),
        parentId: z.uuid().nullable(),
        name: z.string(),
        share: z.number().int().nullable(),
      }),
    ),
  })
  .openapi("MoneyFlowSettings");
export type MoneyFlowSettings = z.infer<typeof MoneyFlowSettingsSchema>;

/** What is left out stays as it is. */
export const PutMoneyFlowSettingsSchema = z
  .object({
    audience: z.enum(MONEY_FLOW_AUDIENCES).optional(),
    sharing: z.enum(MONEY_FLOW_SHARINGS).optional(),
    comment: z.string().trim().min(1).max(2000).nullable().optional(),
    /** All of them: a group that is not here has no share. */
    shares: z
      .array(z.object({ groupId: z.uuid(), share }).strict())
      .max(MONEY_FLOW_SHARES_MAX)
      .optional(),
  })
  .strict()
  .openapi("PutMoneyFlowSettings");
export type PutMoneyFlowSettingsInput = z.input<typeof PutMoneyFlowSettingsSchema>;

/**
 * The parts with nothing listed under them, without the club's own: every
 * amount of the groups is in exactly one of them.
 */
export const moneyFlowSmallest = (parts: readonly MoneyFlowPart[]): MoneyFlowPart[] =>
  parts.filter((p) => p.groupId && (p.rest || !parts.some((c) => c.parentId === p.groupId)));
