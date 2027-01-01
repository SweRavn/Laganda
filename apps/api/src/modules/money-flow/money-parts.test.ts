// SPDX-License-Identifier: AGPL-3.0-only
// Where the money goes (D.2, ADR 0083 decision 5): the parts add up, and a
// group under five active members cannot be worked out from anything the page
// shows. The properties hold for a thousand made-up clubs (the same ones on
// every run).

import { describe, expect, it } from "vitest";

import {
  averageIsSmall,
  divideShared,
  type MoneyGroup,
  type MoneyPart,
  moneyParts,
  type OwnMoney,
  pictureRows,
} from "./money-parts.ts";

const MONTHS = 12;
let people = 0;
function group(
  id: string,
  size: number,
  parentId: string | null = null,
  kind: MoneyGroup["kind"] = "team",
): MoneyGroup {
  return {
    id,
    parentId,
    name: id,
    kind,
    members: Array.from({ length: MONTHS }, () => size),
    stays: Array.from({ length: size }, () => ({
      personId: `p${people++}`,
      from: 0,
      to: MONTHS - 1,
    })),
  };
}
const money = (
  groupId: string | null,
  incomeMinor: number,
  costMinor: number,
  personalMinor = 0,
): OwnMoney => ({ groupId, incomeMinor, costMinor, personalMinor });
const shown = (parts: MoneyPart[] | null) =>
  parts?.map((p) => [p.groupId, p.incomeMinor, p.costMinor, p.combined]);

describe("averageIsSmall", () => {
  it("is over the months with members", () => {
    expect(averageIsSmall([5, 5, 5])).toBe(false);
    expect(averageIsSmall([4, 4, 4])).toBe(true);
    // Ended in the summer, and started in the autumn.
    expect(averageIsSmall([12, 12, 0, 0])).toBe(false);
    expect(averageIsSmall([0, 2, 9])).toBe(false);
    // Large for a month only.
    expect(averageIsSmall([6, 2, 2, 2])).toBe(true);
    expect(averageIsSmall([])).toBe(true);
  });
});

describe("the parts of a year", () => {
  const section = group("section", 0, null, "section");

  it("shows a group of four with its section", () => {
    const groups = [section, group("a", 10, "section"), group("small", 4, "section")];
    const parts = moneyParts(
      groups,
      [money("section", 0, 100), money("a", 50, 20), money("small", 0, 7)],
      false,
    )!;
    expect(shown(parts)).toEqual([
      ["a", 50, 20, false],
      ["section", 0, 107, true],
      [null, 0, 0, false],
    ]);
    expect(pictureRows(groups, parts)).toMatchObject([
      { groupId: "section", parentId: null, rest: false, incomeMinor: 50, costMinor: 127 },
      { groupId: "a", parentId: "section" },
      { groupId: "section", parentId: "section", rest: true, combined: true, costMinor: 107 },
    ]);
  });

  it("takes the smallest group beside it when the section has no money of its own", () => {
    const groups = [
      section,
      group("a", 20, "section"),
      group("b", 10, "section"),
      group("small", 4, "section"),
    ];
    const parts = moneyParts(
      groups,
      [money("a", 50, 20), money("b", 30, 30), money("small", 0, 7)],
      false,
    );
    expect(shown(parts)).toEqual([
      ["a", 50, 20, false],
      ["section", 30, 37, true],
      [null, 0, 0, false],
    ]);
  });

  it("goes further up when what is taken together is too small", () => {
    const groups = [section, group("one", 2, "section"), group("two", 2, "section"), group("a", 9)];
    const parts = moneyParts(
      groups,
      [money("one", 5, 5), money("two", 6, 6), money("a", 1, 1), money(null, 100, 100)],
      false,
    );
    expect(shown(parts)).toEqual([
      ["a", 1, 1, false],
      [null, 111, 111, true],
    ]);
  });

  it("counts a person in two small groups once", () => {
    const one = group("one", 3);
    const two = { ...group("two", 3), stays: one.stays };
    const parts = moneyParts([one, two, group("a", 9)], [money("one", 5, 0), money("two", 5, 0), money("a", 9, 0)], false); // prettier-ignore
    expect(shown(parts)).toEqual([[null, 19, 0, true]]);
  });

  it("looks at income and costs apart", () => {
    // The section has costs of its own, but only the small group has income.
    const groups = [section, group("a", 10, "section"), group("small", 3, "section")];
    const parts = moneyParts(
      groups,
      [money("section", 0, 100), money("a", 50, 20), money("small", 8, 0)],
      false,
    );
    expect(shown(parts)).toEqual([
      ["section", 58, 120, true],
      [null, 0, 0, false],
    ]);
  });

  it("does not show costs that are only pay and reimbursements", () => {
    const groups = [group("a", 20), group("b", 20)];
    const parts = moneyParts(
      groups,
      [money("a", 10, 500, 500), money("b", 10, 40, 10), money(null, 0, 900)],
      false,
    );
    expect(shown(parts)).toEqual([
      ["b", 10, 40, false],
      [null, 10, 1400, true],
    ]);
    // Nothing else to put it with.
    expect(moneyParts([group("a", 20)], [money("a", 10, 500, 500)], false)).toBeNull();
  });

  it("shows nothing of a club that is too small itself", () => {
    expect(moneyParts([group("a", 3)], [money("a", 5, 5), money(null, 9, 9)], true)).toBeNull();
    expect(shown(moneyParts([], [], true))).toEqual([[null, 0, 0, false]]);
  });
});

describe("dividing the shared costs", () => {
  it("divides in whole minor units, the rest to the largest", () => {
    const groups = [group("a", 5), group("b", 6), group("c", 5)];
    const parts = moneyParts(groups, [money("a", 1, 0), money("b", 1, 0), money(null, 9, 100)], false)!; // prettier-ignore
    const divided = divideShared(parts, new Map([["a", 1], ["b", 1], ["c", 1]]))!; // prettier-ignore
    expect(divided.map((p) => [p.groupId, p.incomeMinor, p.costMinor])).toEqual([
      ["a", 1, 34],
      ["b", 1, 33],
      ["c", 0, 33],
      [null, 9, 0],
    ]);
  });

  it("does not divide without anything to divide by", () => {
    const parts = moneyParts([group("a", 5)], [money("a", 1, 0), money(null, 0, 100)], false)!;
    expect(divideShared(parts, new Map())).toBeNull();
    expect(divideShared(parts, new Map([["gone", 3]]))).toBeNull();
  });

  it("is exact with large amounts", () => {
    const parts = moneyParts([group("a", 5), group("b", 5)], [money(null, 0, 99_999_999_999_999)], false)!; // prettier-ignore
    const divided = divideShared(parts, new Map([["a", 1_000_001], ["b", 1_000_000]]))!; // prettier-ignore
    expect(divided.reduce((n, p) => n + p.costMinor, 0)).toBe(99_999_999_999_999);
  });
});

/** Numbers that are the same on every run (mulberry32). */
function random(seed: number): (below: number) => number {
  let a = seed;
  return (below) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % below;
  };
}

interface World {
  groups: MoneyGroup[];
  money: OwnMoney[];
  weights: Map<string, number>[];
}

/** A club with sections in sections, many small groups, and people in several of them. */
function club(seed: number): World {
  const r = random(seed);
  const groups: MoneyGroup[] = [];
  const pool = Array.from({ length: 6 }, (_, i) => `shared${i}`);
  const count = 1 + r(9);
  for (let i = 0; i < count; i++) {
    const above = groups.filter((g) => g.kind === "section");
    const parent = above.length > 0 && r(4) > 0 ? above[r(above.length)]! : null;
    const kind = r(3) === 0 ? "section" : "team";
    const size = [0, 1, 2, 3, 4, 5, 12][r(7)]!;
    const g = group(`g${i}`, size, parent?.id ?? null, kind);
    // Some people are in several of the small groups; some groups end early.
    const until = r(4) === 0 ? r(MONTHS) : MONTHS - 1;
    const stays = g.stays.map((s, n) => ({
      ...s,
      personId: size < 5 && r(2) === 0 ? pool[n]! : s.personId,
      to: until,
    }));
    groups.push({ ...g, stays, members: g.members.map((n, m) => (m <= until ? n : 0)) });
  }
  const amount = () => (r(3) === 0 ? 0 : 2 + r(1000));
  const own = [null, ...groups.map((g) => g.id)].map((id) => {
    const cost = amount();
    return money(id, amount(), cost, r(4) === 0 ? cost : 0);
  });
  const weights = Array.from({ length: 3 }, () => new Map(groups.map((g) => [g.id, r(50)])));
  return { groups, money: own, weights };
}

/** Everything the page can show of a year: undivided, and divided in every way. */
function everything(w: World) {
  const parts = moneyParts(w.groups, w.money, false);
  if (!parts) return null;
  const views = [parts, ...w.weights.map((weights) => divideShared(parts, weights) ?? parts)];
  return {
    parts,
    views,
    page: views.map(
      (v) =>
      pictureRows(w.groups, v).map((row) => [row.groupId, row.rest, row.combined, row.incomeMinor, row.costMinor]), // prettier-ignore
    ),
  };
}

const SEEDS = Array.from({ length: 1000 }, (_, i) => i + 1);

describe("for any club", () => {
  /** A small group, or a section with nobody but its own few. */
  const isSmall = (g: MoneyGroup, _i: number, all: MoneyGroup[]) =>
    averageIsSmall(g.members) &&
    (g.kind !== "section" || !all.some((other) => other.parentId === g.id));

  it("the parts and the rows add up to the club, divided or not", () => {
    for (const seed of SEEDS) {
      const w = club(seed);
      const all = everything(w);
      if (!all) continue;
      const total = [
        w.money.reduce((n, m) => n + m.incomeMinor, 0),
        w.money.reduce((n, m) => n + m.costMinor, 0),
      ];
      const sum = (rows: { incomeMinor: number; costMinor: number }[]) => [
        rows.reduce((n, p) => n + p.incomeMinor, 0),
        rows.reduce((n, p) => n + p.costMinor, 0),
      ];
      for (const view of all.views) {
        expect(sum(view), `club ${seed}`).toEqual(total);
        const rows = pictureRows(w.groups, view);
        expect(sum(rows.filter((r) => r.parentId === null)), `club ${seed}`).toEqual(total);
        // A section is what stands under it, nothing more and nothing less.
        for (const row of rows) {
          const below = rows.filter((r) => r.parentId === row.groupId && r.groupId !== null);
          if (row.rest || row.groupId === null || below.length === 0) continue;
          expect(sum(below), `club ${seed}`).toEqual([row.incomeMinor, row.costMinor]);
        }
      }
    }
  });

  it("no part is about fewer than five people, or only about pay and reimbursements", () => {
    let small = 0;
    for (const seed of SEEDS) {
      const w = club(seed);
      const all = everything(w);
      if (!all) continue;
      const placed = all.parts.flatMap((p) => p.groupIds);
      expect(new Set(placed).size).toBe(placed.length);
      const own = new Map(w.money.map((m) => [m.groupId, m]));
      for (const p of all.parts) {
        const inside = p.groupIds.map((id) => w.groups.find((g) => g.id === id)!);
        const mine = [...inside.map((g) => own.get(g.id)!), ...(p.groupId ? [] : [own.get(null)!])];
        for (const side of ["incomeMinor", "costMinor"] as const) {
          const from = mine.filter((m) => m[side] !== 0);
          if (from.length === 0) continue;
          const alone = from.length === 1 ? w.groups.find((g) => g.id === from[0]!.groupId) : null;
          if (alone && alone.kind !== "section") {
            expect(averageIsSmall(alone.members), `club ${seed}`).toBe(false);
          }
          if (from.some((m) => m.groupId && averageIsSmall(w.groups.find((g) => g.id === m.groupId)!.members))) small++; // prettier-ignore
        }
        const cost = mine.reduce((n, m) => n + m.costMinor, 0);
        const personal = mine.reduce((n, m) => n + m.personalMinor, 0);
        if (personal > 0) expect(cost, `club ${seed}`).toBeGreaterThan(personal);
      }
    }
    expect(small).toBeGreaterThan(500);
  });

  it("a small group's money cannot be worked out: other amounts give the very same page", () => {
    // For each small group with money there is another club where it has
    // another amount and where everything that can be shown is the same.
    // So no sum, difference or comparison of the figures gives the amount.
    let tried = 0;
    for (const seed of SEEDS) {
      const w = club(seed);
      const all = everything(w);
      if (!all) continue;
      for (const g of w.groups.filter(isSmall)) {
        for (const side of ["incomeMinor", "costMinor"] as const) {
          const mine = w.money.find((m) => m.groupId === g.id)!;
          if (mine[side] === 0) continue;
          const part = all.parts.find((p) => p.groupIds.includes(g.id))!;
          const other = w.money.find(
            (m) =>
              m !== mine &&
              m[side] !== 0 &&
              (m.groupId ? part.groupIds.includes(m.groupId) : part.groupId === null),
          );
          expect(other, `club ${seed}, ${g.id}`).toBeDefined();
          // Costs that are only pay and reimbursements stay so.
          const by = (m: OwnMoney, n: number) => ({
            ...m,
            [side]: m[side] + n,
            personalMinor:
              side === "costMinor" && m.personalMinor === m.costMinor
                ? m.personalMinor + n
                : m.personalMinor,
          });
          const moved = (m: OwnMoney) => (m === mine ? by(m, 1) : m === other ? by(m, -1) : m);
          const world = { ...w, money: w.money.map(moved) };
          expect(everything(world)?.page, `club ${seed}, ${g.id}`).toEqual(all.page);
          tried++;
        }
      }
    }
    expect(tried).toBeGreaterThan(1000);
    // A thousand clubs: 0.6 s here, 5 s on CI's machine with everything else.
  }, 30_000);

  it("the parts are the same however the costs are divided and whatever is asked for", () => {
    for (const seed of SEEDS.slice(0, 200)) {
      const w = club(seed);
      const all = everything(w);
      if (!all) continue;
      for (const view of all.views) {
        expect(view.map((p) => [p.groupId, p.groupIds])).toEqual(
          all.parts.map((p) => [p.groupId, p.groupIds]),
        );
        // The groups' income is never touched, and only the club's costs move.
        expect(view.map((p) => p.incomeMinor)).toEqual(all.parts.map((p) => p.incomeMinor));
      }
    }
  });
});
