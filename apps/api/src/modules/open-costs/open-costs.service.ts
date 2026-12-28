// SPDX-License-Identifier: AGPL-3.0-only
// What running the installation costs, and how long the money lasts (D.1,
// ADR 0099): the operators' own account. It holds no money: it describes the
// one the installation is paid from. Every change writes an audit event and
// the operators' record, which name what was changed, never an amount or the
// note, and counts the margin again.
import {
  type ActorContext,
  audit,
  type Database,
  openCosts,
  operatorActions,
  type Tx,
} from "@laganda/db";
import {
  addCostMonths,
  type AuditAction,
  COST_LIMITS,
  costAccount,
  costMonth,
  type CreateCostEntryInput,
  type OpenCosts,
  type OpenCostsQuery,
  type PutCostMonthInput,
  type UpdateCostEntryInput,
  type UpdateCostSettingsInput,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import * as repo from "./open-costs.repository.ts";

/** Months shown when none are asked for. */
const MONTHS_SHOWN = 12;

const later = (a: string, b: string) => (a > b ? a : b);
const stateOf = (confirmed: boolean) => (confirmed ? "confirmed" : "expected");
/** The fields of a change that were given. */
const given = (input: object) =>
  Object.entries(input)
    .filter(([, value]) => value !== undefined)
    .map(([name]) => name);

interface Change {
  action: AuditAction;
  resourceType: "cost_entry" | "cost_settings";
  resourceId?: string;
  changedFields?: string[];
}

export class OpenCostsService {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /** The months asked for, or a year with the next month and whatever is written after it. */
  read(operator: ActorContext, query: OpenCostsQuery, now = new Date()): Promise<OpenCosts> {
    return this.db.withActor(operator, async (tx) => {
      const { settings, entries, income, otherCurrencies } = await openCosts.read(tx);
      const current = costMonth(now);
      const written = entries.reduce((last, e) => later(last, e.month), addCostMonths(current, 1));
      const to = query.to ?? (query.from ? addCostMonths(query.from, MONTHS_SHOWN - 1) : written);
      const from = query.from ?? addCostMonths(query.to ?? current, 1 - MONTHS_SHOWN);
      const { months, standing } = costAccount(entries, income, current, settings.limitMonths, to);
      const shown = months.filter((m) => m.month >= from && m.month <= to);
      if (from <= current && current <= to && !shown.some((m) => m.month === current)) {
        shown.push({
          month: current,
          items: [],
          contributedMinor: 0,
          incomeMinor: 0,
          costMinor: 0,
          givenMinor: 0,
          confirmed: null,
          balanceMinor: standing.balanceMinor,
        });
      }
      return {
        settings,
        month: current,
        balanceMinor: standing.balanceMinor,
        monthCost: standing.monthCost,
        marginMonths: standing.marginTenths === null ? null : standing.marginTenths / 10,
        limitReached: standing.limitReached,
        limitMonth: standing.limitMonth,
        otherCurrencies,
        empty: entries.length === 0,
        firstMonth: months[0]?.month ?? null,
        months: shown
          .sort((a, b) => (a.month < b.month ? 1 : -1))
          .map((m) => ({ ...m, items: [...m.items] })),
      };
    });
  }

  create(operator: ActorContext, input: CreateCostEntryInput, now = new Date()): Promise<void> {
    const current = costMonth(now);
    const last = input.flow === "cost" ? addCostMonths(current, COST_LIMITS.aheadMonths) : current;
    if (input.month > last) throw new DomainError("cost_month_ahead");
    return this.change(operator, now, async (tx) => {
      const { flow, month, kind, amountMinor, note } = input;
      const cost = flow === "cost" ? input : null;
      const resourceId = await repo.insert(tx, {
        flow,
        month,
        kind,
        amountMinor,
        note,
        state: stateOf(cost ? cost.confirmed : true),
        given: cost?.given ?? false,
        repeats: cost?.repeats ?? false,
      });
      return { action: "open_costs.entry.added", resourceType: "cost_entry", resourceId };
    });
  }

  /** What does not repeat: its amount, state and note. What repeats: only its last month. */
  update(
    operator: ActorContext,
    entryId: string,
    input: UpdateCostEntryInput,
    now = new Date(),
  ): Promise<void> {
    return this.change(operator, now, async (tx) => {
      const entry = await repo.entry(tx, entryId);
      if (!entry || entry.repeatsFrom) throw new DomainError("not_found");
      const { amountMinor, confirmed, note, lastMonth } = input;
      const ofItself = amountMinor !== undefined || confirmed !== undefined || note !== undefined;
      const repeats = entry.repeatMinor !== null;
      if (repeats ? ofItself : lastMonth !== undefined) throw new DomainError("invalid_input");
      if (entry.flow === "contribution" && confirmed === false) {
        throw new DomainError("invalid_input");
      }
      if (lastMonth && lastMonth < entry.month) throw new DomainError("cost_month_outside");
      await repo.update(tx, entryId, {
        amountMinor,
        note,
        state: confirmed === undefined ? undefined : stateOf(confirmed),
        repeatsUntil: lastMonth,
      });
      return {
        action: "open_costs.entry.changed",
        resourceType: "cost_entry",
        resourceId: entryId,
        changedFields: given(input),
      };
    });
  }

  /**
   * One month of what repeats: confirmed as it was expected, or corrected; the
   * same twice changes nothing. Later months stay as they are unless the
   * amount is said to hold for them too.
   */
  putMonth(
    operator: ActorContext,
    entryId: string,
    month: string,
    input: PutCostMonthInput,
    now = new Date(),
  ): Promise<void> {
    if (month > addCostMonths(costMonth(now), COST_LIMITS.aheadMonths)) {
      throw new DomainError("cost_month_ahead");
    }
    return this.change(operator, now, async (tx) => {
      const first = await repo.entry(tx, entryId);
      if (!first || first.repeatMinor === null || first.repeatsFrom) {
        throw new DomainError("not_found");
      }
      if (month < first.month || (first.repeatsUntil && month > first.repeatsUntil)) {
        throw new DomainError("cost_month_outside");
      }
      const { amountMinor, note } = input;
      const state = stateOf(input.confirmed);
      let resourceId = entryId;
      if (month === first.month) {
        const repeatMinor = input.changesLater ? amountMinor : undefined;
        await repo.update(tx, entryId, { amountMinor, state, note, repeatMinor });
      } else {
        const repeatMinor = input.changesLater ? amountMinor : null;
        resourceId = await repo.putMonth(tx, first, month, {
          amountMinor,
          state,
          note,
          repeatMinor,
        });
      }
      return {
        action: "open_costs.entry.changed",
        resourceType: "cost_entry",
        resourceId,
        changedFields: given(input),
      };
    });
  }

  /** A month of what repeats is expected again; the first goes only while no later one is written. */
  remove(operator: ActorContext, entryId: string, now = new Date()): Promise<void> {
    return this.change(operator, now, async (tx) => {
      const entry = await repo.entry(tx, entryId);
      if (!entry) throw new DomainError("not_found");
      if (entry.laterMonths) throw new DomainError("cost_entry_has_months");
      await repo.remove(tx, entryId);
      return {
        action: "open_costs.entry.removed",
        resourceType: "cost_entry",
        resourceId: entryId,
      };
    });
  }

  updateSettings(
    operator: ActorContext,
    input: UpdateCostSettingsInput,
    now = new Date(),
  ): Promise<void> {
    return this.change(operator, now, async (tx) => {
      if (!(await repo.updateSettings(tx, input))) throw new DomainError("cost_currency_used");
      return {
        action: "open_costs.settings.changed",
        resourceType: "cost_settings",
        changedFields: given(input),
      };
    });
  }

  private async change(
    operator: ActorContext,
    now: Date,
    fn: (tx: Tx) => Promise<Change>,
  ): Promise<void> {
    await this.db.withActor(operator, async (tx) => {
      await openCosts.lock(tx);
      const { changedFields, ...change } = await fn(tx);
      await audit.record(tx, { ...change, ...(changedFields ? { changedFields } : {}) });
      // No typed reason: writing down a bill is its own.
      await operatorActions.record(tx, { ...change, reason: null });
      await openCosts.recount(tx, now);
    });
  }
}
