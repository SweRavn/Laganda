// SPDX-License-Identifier: AGPL-3.0-only
// Where the money goes (D.2, ADR 0083 decision 5), as pure functions: a
// year's own money of each group becomes parts that say nothing about a
// person, and the parts become the picture.
//
// Why a part cannot be taken apart (ADR 0083, "How a small group is kept
// out"): every amount of a year is in exactly one part, a part is shown only
// when it is safe, and everything else that is shown (a section's total, the
// club's total, a difference) is a sum of whole parts. So whatever is added
// or subtracted, the result is a sum of whole parts too. Dividing the shared
// costs starts from the parts as they are shown, never from the groups'
// amounts, so it adds nothing that was not there. The parts depend on their
// year alone, not on how costs are divided or on what the club does later.

import type { GroupKind } from "@laganda/shared";

/** Fewer active members than this: never shown by itself (ADR 0083 decision 5). */
export const SMALLEST_SHOWN = 5;

/** Someone's months as an active member of a group: the first and the last, as indexes of the year's. */
export interface Stay {
  personId: string;
  from: number;
  to: number;
}

export interface MoneyGroup {
  id: string;
  parentId: string | null;
  name: string;
  kind: GroupKind;
  /** Active members at the end of each month of the year. */
  members: readonly number[];
  /** Who they were, for a group that may be small (never leaves the server). */
  stays: readonly Stay[];
}

/** A group's own money in the year, without the groups below it; null: the club's own. */
export interface OwnMoney {
  groupId: string | null;
  incomeMinor: number;
  costMinor: number;
  /** How much of the cost is pay and reimbursements to people. */
  personalMinor: number;
}

/** Money that is shown together. Null: the club's own, with what is too small to be anywhere else. */
export interface MoneyPart {
  groupId: string | null;
  /** What is left of a section whose groups are shown beside it. */
  rest: boolean;
  /** Holds more than one group's money: a group in it is not shown by itself. */
  combined: boolean;
  incomeMinor: number;
  costMinor: number;
  /** The groups in it, for dividing shared costs (never leaves the server). */
  groupIds: string[];
}

/** A group on average, over the months when it had any members. */
export function averageIsSmall(members: readonly number[]): boolean {
  const months = members.filter((n) => n > 0).length;
  return members.reduce((sum, n) => sum + n, 0) < SMALLEST_SHOWN * Math.max(months, 1);
}

/** Different people per month in several small groups together. */
function together(groups: readonly MoneyGroup[], months: number): number[] {
  return Array.from({ length: months }, (_, m) => {
    const people = new Set<string>();
    for (const g of groups) {
      for (const s of g.stays) if (s.from <= m && m <= s.to) people.add(s.personId);
    }
    return people.size;
  });
}

interface Item extends OwnMoney {
  /** The groups whose people the money is about; none for the club itself. */
  about: MoneyGroup[];
}

interface Branch {
  /** The parts of the branch, its own rest last. */
  parts: MoneyPart[];
  /** Everything in them, to take them together again. */
  items: Item[];
  /** Member months, to take the smallest first. */
  size: number;
  order: number;
}

/**
 * The parts of a year, in the order of the groups; null when not even the
 * whole club may be shown. `clubIsSmall`: the club itself has fewer active
 * members than SMALLEST_SHOWN.
 */
export function moneyParts(
  groups: readonly MoneyGroup[],
  money: readonly OwnMoney[],
  clubIsSmall: boolean,
): MoneyPart[] | null {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const children = new Map<string | null, MoneyGroup[]>();
  for (const g of groups) {
    const parent = g.parentId && byId.has(g.parentId) ? g.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), g]);
  }
  const own = new Map<string | null, OwnMoney>();
  for (const m of money) {
    // A group that is gone: the club's own.
    const groupId = m.groupId && byId.has(m.groupId) ? m.groupId : null;
    const at = own.get(groupId) ?? { groupId, incomeMinor: 0, costMinor: 0, personalMinor: 0 };
    at.incomeMinor += m.incomeMinor;
    at.costMinor += m.costMinor;
    at.personalMinor += m.personalMinor;
    own.set(groupId, at);
  }

  const enough = (about: readonly MoneyGroup[]) =>
    about.some((g) => !averageIsSmall(g.members)) ||
    !averageIsSmall(together(about, Math.max(0, ...about.map((g) => g.members.length))));

  /**
   * Whether items may be shown as one: whoever's money makes up its income
   * is enough people, and the same for its costs, which must not be only pay
   * and reimbursements.
   */
  const safe = (items: readonly Item[]): boolean => {
    for (const side of ["incomeMinor", "costMinor"] as const) {
      const from = items.filter((i) => i[side] !== 0);
      if (from.length === 0) continue;
      const club = from.some((i) => i.groupId === null);
      if (!(club && !clubIsSmall) && !enough(from.flatMap((i) => i.about))) return false;
    }
    const sum = (key: "costMinor" | "personalMinor") => items.reduce((n, i) => n + i[key], 0);
    return sum("personalMinor") === 0 || sum("costMinor") !== sum("personalMinor");
  };
  const empty = (items: readonly Item[]) =>
    items.every((i) => i.incomeMinor === 0 && i.costMinor === 0 && i.personalMinor === 0);

  const part = (groupId: string | null, items: readonly Item[], rest: boolean): MoneyPart => ({
    groupId,
    rest,
    combined: items.filter((i) => i.incomeMinor !== 0 || i.costMinor !== 0).length > 1,
    incomeMinor: items.reduce((n, i) => n + i.incomeMinor, 0),
    costMinor: items.reduce((n, i) => n + i.costMinor, 0),
    groupIds: items.flatMap((i) => (i.groupId ? [i.groupId] : [])),
  });

  const isSmall = (g: MoneyGroup) => averageIsSmall(g.members);

  /** A group with everything below it: its branch, or what goes on to its parent. */
  const close = (
    groupId: string | null,
    mine: Item,
    below: readonly MoneyGroup[],
  ): { branch: Branch | null; onward: Item[] } => {
    const branches: Branch[] = [];
    let items = [mine];
    below.forEach((g, order) => {
      const closed = visit(g);
      if (closed.branch) branches.push({ ...closed.branch, order });
      items = [...closed.onward, ...items];
    });
    // Too little to be shown by itself: together with the smallest group
    // beside it, and the next, until it is enough.
    while (!safe(items) && branches.length > 0) {
      const smallest = branches.reduce((a, b) =>
        b.size < a.size || (b.size === a.size && b.order > a.order) ? b : a,
      );
      branches.splice(branches.indexOf(smallest), 1);
      items = [...smallest.items, ...items];
    }
    if (!safe(items)) return { branch: null, onward: items };
    const shown = branches.flatMap((b) => b.parts);
    // Without money but with members of its own: there for its share of the shared costs.
    const nothing = empty(items) && (branches.length > 0 || mine.about.every(isSmall));
    if (nothing && branches.length === 0 && groupId !== null) {
      return { branch: null, onward: items };
    }
    if (!nothing || groupId === null) shown.push(part(groupId, items, branches.length > 0));
    const all = [...branches.flatMap((b) => b.items), ...items];
    const size = all.reduce(
      (n, i) => n + (i.groupId ? byId.get(i.groupId)!.members.reduce((a, b) => a + b, 0) : 0),
      0,
    );
    return { branch: { parts: shown, items: all, size, order: 0 }, onward: [] };
  };
  const visit = (g: MoneyGroup): { branch: Branch | null; onward: Item[] } => {
    const below = children.get(g.id) ?? [];
    const mine = own.get(g.id) ?? { incomeMinor: 0, costMinor: 0, personalMinor: 0 };
    // A section's own money is about everyone it reaches (ADR 0069), another group's about its members.
    const about = g.kind === "section" ? [g, ...reached(g.id)] : [g];
    return close(g.id, { ...mine, groupId: g.id, about }, below);
  };
  const reached = (id: string): MoneyGroup[] =>
    (children.get(id) ?? []).flatMap((g) => [g, ...reached(g.id)]);

  const root = close(
    null,
    {
      ...(own.get(null) ?? { incomeMinor: 0, costMinor: 0, personalMinor: 0 }),
      groupId: null,
      about: [],
    },
    children.get(null) ?? [],
  );
  if (!root.branch) return null;
  return root.branch.parts;
}

/**
 * The club's shared costs divided over the other parts in proportion to
 * their weights (whole numbers): the costs of the club's part as it is shown, so that the
 * result says nothing more than the parts do. In whole minor units, the rest
 * to the largest part (the first of them); null when there is nothing to
 * divide by.
 */
export function divideShared(
  parts: readonly MoneyPart[],
  weightOf: ReadonlyMap<string, number>,
): MoneyPart[] | null {
  const club = parts.find((p) => p.groupId === null);
  const weights = parts.map((p) =>
    p.groupId === null ? 0 : p.groupIds.reduce((n, id) => n + (weightOf.get(id) ?? 0), 0),
  );
  const total = weights.reduce((n, w) => n + w, 0);
  if (!club || total <= 0) return null;
  const shared = club.costMinor;
  // Exactly: the products are larger than a number holds.
  const shares = weights.map((w) => Number((BigInt(shared) * BigInt(w)) / BigInt(total)));
  const largest = weights.indexOf(Math.max(...weights));
  shares[largest]! += shared - shares.reduce((n, s) => n + s, 0);
  return parts.map((p, i) =>
    p === club ? { ...p, costMinor: 0 } : { ...p, costMinor: p.costMinor + shares[i]! },
  );
}

export interface PictureRow {
  /** The group (a part or a section with parts below it); null: the club's own. */
  groupId: string | null;
  /** The section it stands under. */
  parentId: string | null;
  rest: boolean;
  combined: boolean;
  incomeMinor: number;
  costMinor: number;
}

/**
 * The rows of the picture, in the order of the groups: each group with what
 * is below it, its parts under it, and the club's own last. A row's amounts
 * are always a sum of whole parts.
 */
export function pictureRows(
  groups: readonly Pick<MoneyGroup, "id" | "parentId">[],
  parts: readonly MoneyPart[],
): PictureRow[] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const row = (p: MoneyPart, parentId: string | null): PictureRow => ({
    groupId: p.groupId,
    parentId,
    rest: p.rest,
    combined: p.combined,
    incomeMinor: p.incomeMinor,
    costMinor: p.costMinor,
  });
  const parentOf = (id: string) => {
    const parent = byId.get(id)?.parentId;
    return parent && byId.has(parent) ? parent : null;
  };
  const within = new Map<string | null, MoneyPart[]>();
  for (const p of parts) {
    if (p.groupId === null) continue;
    // A part belongs to its own group's row and every one above it.
    for (
      let id: string | null = p.groupId, n = 0;
      id && n <= groups.length;
      id = parentOf(id), n++
    ) {
      within.set(id, [...(within.get(id) ?? []), p]);
    }
  }
  const rows: PictureRow[] = [];
  const add = (parentId: string | null) => {
    for (const g of groups) {
      const inside = parentOf(g.id) === parentId ? within.get(g.id) : undefined;
      if (!inside || inside.every((p) => p.incomeMinor === 0 && p.costMinor === 0)) continue;
      const whole = inside.length === 1 && inside[0]!.groupId === g.id && !inside[0]!.rest;
      if (whole) {
        rows.push(row(inside[0]!, parentId));
        continue;
      }
      rows.push({
        groupId: g.id,
        parentId,
        rest: false,
        combined: false,
        incomeMinor: inside.reduce((n, p) => n + p.incomeMinor, 0),
        costMinor: inside.reduce((n, p) => n + p.costMinor, 0),
      });
      add(g.id);
      const rest = inside.find((p) => p.groupId === g.id);
      if (rest) rows.push(row(rest, g.id));
    }
  };
  add(null);
  const club = parts.find((p) => p.groupId === null);
  if (club && (club.incomeMinor !== 0 || club.costMinor !== 0)) rows.push(row(club, null));
  return rows;
}
