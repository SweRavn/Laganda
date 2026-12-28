// SPDX-License-Identifier: AGPL-3.0-only
// Where the money goes in the club (D.2, ADR 0083): a finished year's
// income and costs per section, team and training group, from the same
// outcomes as the budget's follow-up, for every member unless the club has
// chosen to show them to its board only. What a member may see is decided
// before any figure is read, and small groups are taken together
// (money-parts.ts) for the board too: what it sees is what the members see.

import {
  audit,
  type Database,
  isForeignKeyViolation,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import {
  localDate,
  type MoneyFlow,
  type MoneyFlowPreviewQuery,
  type MoneyFlowQuery,
  type MoneyFlowSettings,
  type MoneyFlowSharing,
  type PutMoneyFlowSettingsInput,
  PutMoneyFlowSettingsSchema,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { parseInput } from "../../platform/domain/run.ts";
import type { AccountingService } from "../accounting/index.ts";
import type { BudgetsService } from "../budgets/index.ts";
import * as repo from "./money-flow.repository.ts";
import {
  averageIsSmall,
  divideShared,
  moneyParts,
  pictureRows,
  SMALLEST_SHOWN,
} from "./money-parts.ts";
import { type MoneyYear, moneyYears, monthsOfYear } from "./money-years.ts";

export interface MoneyFlowDeps {
  accounting: Pick<AccountingService, "fiscalYearsInTx">;
  budgets: Pick<BudgetsService, "outcomeByGroupInTx">;
}

/** Those who read the club's budget see the page before the members do, and when it is limited. */
export interface MoneyFlowViewer {
  readsBudget: boolean;
  canManage: boolean;
}

type Figures = Pick<
  MoneyFlow,
  | "tooSmall"
  | "currency"
  | "from"
  | "method"
  | "sources"
  | "sharing"
  | "divided"
  | "totals"
  | "parts"
>;

const NOTHING: Figures & Pick<MoneyFlow, "years" | "year" | "comment"> = {
  years: [],
  year: null,
  tooSmall: false,
  currency: null,
  from: null,
  method: null,
  sources: [],
  sharing: "none",
  divided: false,
  totals: { incomeMinor: 0, costMinor: 0 },
  parts: [],
  comment: null,
};

const publicYear = ({ startsOn, endsOn, name }: MoneyYear) => ({ startsOn, endsOn, name });

export class MoneyFlowService {
  private readonly db: Database;
  private readonly deps: MoneyFlowDeps;
  private readonly now: () => Date;

  constructor(db: Database, deps: MoneyFlowDeps, now: () => Date = () => new Date()) {
    this.db = db;
    this.deps = deps;
    this.now = now;
  }

  read(context: TenantContext, viewer: MoneyFlowViewer, query: MoneyFlowQuery): Promise<MoneyFlow> {
    return this.db.withTenant(context, async (tx) => {
      const club = await repo.club(tx);
      const today = localDate(this.now(), club.timeZone);
      if (!viewer.readsBudget) {
        const limited = club.audience === "board";
        const notYet = !limited && !(club.visibleFrom && club.visibleFrom <= today);
        if (limited || notYet) return { limited, notYet, board: null, ...NOTHING };
      }
      const board = viewer.readsBudget
        ? { audience: club.audience, visibleFrom: club.visibleFrom, canManage: viewer.canManage }
        : null;
      return {
        limited: false,
        notYet: false,
        board,
        ...(await this.picture(tx, club, today, {
          year: query.year,
          sharing: club.sharing,
          undivided: query.undivided === "true",
        })),
        comment: club.comment,
      };
    });
  }

  /** The figures with another way of dividing the shared costs, before it is chosen. */
  preview(context: TenantContext, query: MoneyFlowPreviewQuery): Promise<MoneyFlow> {
    return this.db.withTenant(context, async (tx) => {
      const club = await repo.club(tx);
      const today = localDate(this.now(), club.timeZone);
      const shares = query.shares === undefined ? undefined : sharesOf(query.shares);
      return {
        limited: false,
        notYet: false,
        board: { audience: club.audience, visibleFrom: club.visibleFrom, canManage: true },
        ...(await this.picture(tx, club, today, {
          year: query.year,
          sharing: query.sharing,
          undivided: false,
          ...(shares ? { shares } : {}),
        })),
        comment: club.comment,
      };
    });
  }

  settings(context: TenantContext): Promise<MoneyFlowSettings> {
    return this.db.withTenant(context, (tx) => this.settingsInTx(tx));
  }

  private async settingsInTx(tx: Tx): Promise<MoneyFlowSettings> {
    const { audience, sharing, comment, visibleFrom } = await repo.club(tx);
    const shares = await repo.shares(tx);
    const groups = await repo.activeGroups(tx);
    return {
      audience,
      sharing,
      comment,
      visibleFrom,
      groups: groups.map((g) => ({ ...g, share: shares.get(g.id) ?? null })),
    };
  }

  saveSettings(
    context: TenantContext,
    input: PutMoneyFlowSettingsInput,
  ): Promise<MoneyFlowSettings> {
    const data = parseInput(PutMoneyFlowSettingsSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const before = await repo.lockSettings(tx);
      const after = {
        audience: data.audience ?? before.audience,
        sharing: data.sharing ?? before.sharing,
        comment: data.comment === undefined ? before.comment : data.comment,
      };
      const changed = (["audience", "sharing", "comment"] as const).filter(
        (key) => before[key] !== after[key],
      );
      if (changed.length > 0) {
        await repo.saveSettings(tx, after);
        await audit.record(tx, {
          action: "money_flow.settings_changed",
          resourceType: "club",
          resourceId: context.clubId,
          changedFields: changed,
        });
      }
      if (data.shares) {
        const wanted = new Map(data.shares.map((s) => [s.groupId, s.share]));
        if (wanted.size !== data.shares.length) throw new DomainError("invalid_input");
        let written: boolean;
        try {
          written = await repo.saveShares(tx, data.shares);
        } catch (error) {
          // Another club's group, or none.
          if (isForeignKeyViolation(error)) throw new DomainError("not_found");
          throw error;
        }
        if (written) {
          await audit.record(tx, {
            action: "money_flow.shares_changed",
            resourceType: "club",
            resourceId: context.clubId,
          });
        }
      }
      return this.settingsInTx(tx);
    });
  }

  /** A year's figures; the latest year when none is asked for. */
  private async picture(
    tx: Tx,
    club: repo.ClubRow,
    today: string,
    ask: {
      year: string | undefined;
      sharing: MoneyFlowSharing;
      undivided: boolean;
      shares?: ReadonlyMap<string, number>;
    },
  ): Promise<Figures & Pick<MoneyFlow, "years" | "year">> {
    const years = moneyYears({
      fiscalYears: await this.deps.accounting.fiscalYearsInTx(tx),
      since: club.since,
      today,
      currency: club.currency,
    });
    const year = ask.year ? years.find((y) => y.startsOn === ask.year) : years[0];
    if (!year) {
      if (ask.year) throw new DomainError("not_found");
      return { ...NOTHING, sharing: ask.sharing };
    }
    const outcome = await this.deps.budgets.outcomeByGroupInTx(tx, year);
    const months = monthsOfYear(year);
    const ids = outcome.groups.map((g) => g.id);
    const counts = await repo.memberCounts(tx, ids, months, club.timeZone);
    const small = ids.filter((id) => {
      const members = counts.get(id)!;
      return averageIsSmall(members) && members.some((n) => n > 0);
    });
    const stays = await repo.memberStays(tx, small, months, club.timeZone);
    const groups = outcome.groups.map((g) => ({
      id: g.id,
      parentId: g.parentId,
      name: g.name,
      kind: g.kind,
      members: counts.get(g.id)!,
      stays: stays.get(g.id) ?? [],
    }));
    const clubIsSmall = !(await repo.clubHasMembers(tx, year, club.timeZone, SMALLEST_SHOWN));

    // The parts first, from the year alone; dividing starts from them as they are shown.
    const parts = moneyParts(groups, outcome.sums, clubIsSmall);
    const common = {
      years: years.map(publicYear),
      year: publicYear(year),
      currency: outcome.currency,
      from: outcome.outcomeFrom,
      method: outcome.outcomeFrom === "books" ? null : outcome.method,
      sources: outcome.sources,
      sharing: ask.sharing,
    };
    if (!parts) {
      return {
        ...common,
        tooSmall: true,
        divided: false,
        totals: { incomeMinor: 0, costMinor: 0 },
        parts: [],
      };
    }
    const weights = ask.undivided
      ? null
      : await this.weights(tx, ask.sharing, ask.shares, year, club.timeZone, counts);
    const divided = weights ? divideShared(parts, weights) : null;
    const shown = divided ?? parts;
    const names = new Map(groups.map((g) => [g.id, g.name]));
    return {
      ...common,
      tooSmall: false,
      divided: divided !== null,
      totals: {
        incomeMinor: shown.reduce((n, p) => n + p.incomeMinor, 0),
        costMinor: shown.reduce((n, p) => n + p.costMinor, 0),
      },
      parts: pictureRows(groups, shown).map((r) => ({
        ...r,
        rest: r.rest && r.groupId !== null,
        name: r.groupId ? (names.get(r.groupId) ?? "") : "",
      })),
    };
  }

  /** What each group counts for when shared costs are divided; null: not at all. */
  private async weights(
    tx: Tx,
    sharing: MoneyFlowSharing,
    shares: ReadonlyMap<string, number> | undefined,
    year: MoneyYear,
    timeZone: string,
    counts: ReadonlyMap<string, readonly number[]>,
  ): Promise<ReadonlyMap<string, number> | null> {
    switch (sharing) {
      case "none":
        return null;
      case "members":
        return new Map(
          [...counts].map(([id, members]) => [id, members.reduce((sum, n) => sum + n, 0)]),
        );
      case "hours":
        return repo.activityMinutes(tx, year, timeZone);
      case "shares":
        return shares ?? repo.shares(tx);
    }
  }
}

/** "groupId:share,…", checked by the query's schema. */
const sharesOf = (text: string): Map<string, number> =>
  new Map(
    text
      .split(",")
      .filter(Boolean)
      .map((one) => {
        const [id, share] = one.split(":");
        return [id!, Number(share)] as const;
      }),
  );
