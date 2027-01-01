// SPDX-License-Identifier: AGPL-3.0-only
// Where the money goes (D.2, ADR 0083) through the HTTP API: the figures
// equal the budget's follow-up for the same period, with and without books,
// and the parts add up to the club also when shared costs are divided; a
// team of four is never shown by itself, nor to be worked out from the
// undivided figures, another way of dividing or its section; a member gets
// no figure before the day or when the club has limited the page; a child's
// own account sees what the other members see; no person and no kind of cost
// is in an answer; another club gets 404.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import {
  type Budget,
  type BudgetFollowUp,
  type FiscalYearList,
  localDate,
  type MoneyFlow,
  type MoneyFlowSettings,
  uuidv7,
  type Voucher,
  type VoucherSeriesList,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import {
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
import { auditActionsOf } from "../../testing/core.ts";
import { THIS_YEAR } from "../../testing/money.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;

type Method = "GET" | "PUT" | "POST" | "PATCH";
const api = async (personId: string, method: Method, url: string, body?: unknown) =>
  app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(personId, { mfa: true })}` },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
async function ok<T>(personId: string, method: Method, url: string, body?: unknown): Promise<T> {
  const res = await api(personId, method, url, body);
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.json<T>();
}
const admin = async <R extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await t.query<R>("admin", text, values)).rows;

const YEAR = THIS_YEAR;
/** The latest year a club without books shows: a month after it ended, so in January the one before. */
const LAST = localDate(new Date(), "Europe/Stockholm").slice(5, 7) === "01" ? YEAR - 2 : YEAR - 1;

interface Club {
  club: BuiltClub;
  url: string;
  treasurer: BuiltPerson;
  chair: BuiltPerson;
  member: BuiltPerson;
  child: BuiltPerson;
  section: string;
  youth: string;
  women: string;
  tiny: string;
  /** Beside the section. */
  exercise: string;
}

/** A section with teams of six, five and four, and a group of five beside it, since two years. */
async function build(features: string[]): Promise<Club> {
  const club = await buildClub(s);
  await subscribeToFeatures(t, [club.id], features);
  const section = (await s.groups.createGroup(club.ctx, { name: "Fotboll", kind: "section" })).id;
  const team = async (name: string, size: number, parentGroupId: string | null = section) => {
    const { id } = await s.groups.createGroup(club.ctx, {
      name,
      kind: "team",
      ...(parentGroupId ? { parentGroupId } : {}),
    });
    for (let i = 0; i < size; i++) {
      const person = await buildPerson(s, { email: null });
      await s.memberships.addMember(club.ctx, person.id);
      await s.memberships.addToGroup(club.ctx, id, person.id);
    }
    return id;
  };
  const youth = await team("Barn", 5);
  const women = await team("Damer", 5);
  const tiny = await team("Herrar", 4);
  const exercise = await team("Motion", 5, null);
  const join = async (role: "treasurer" | "chair" | null, birthDate?: string) => {
    const person = await buildPerson(s, birthDate ? { birthDate } : {});
    await s.memberships.addMember(club.ctx, person.id);
    if (role) await s.roles.assignRole(club.ctx, person.id, role);
    return person;
  };
  const treasurer = await join("treasurer");
  const chair = await join("chair");
  const member = await join(null);
  // Fourteen, with an account of their own.
  const child = await join(null, `${YEAR - 14}-01-10`);
  await s.memberships.addToGroup(club.ctx, youth, child.id);
  for (const table of ["group_memberships", "club_memberships"]) {
    await admin(`UPDATE ${table} SET valid_from = '${LAST - 1}-01-01' WHERE club_id = $1`, [
      club.id,
    ]);
  }
  await admin(`UPDATE clubs SET created_at = '${LAST - 1}-01-01' WHERE id = $1`, [club.id]);
  return {
    club,
    url: `/clubs/${club.id}`,
    treasurer,
    chair,
    member,
    child,
    section,
    youth,
    women,
    tiny,
    exercise,
  };
}
const openTo = (x: Club, date: string | null) =>
  admin(
    `INSERT INTO money_flow_settings (club_id, visible_from) VALUES ($1, $2::date)
     ON CONFLICT (club_id) DO UPDATE SET visible_from = EXCLUDED.visible_from`,
    [x.club.id, date],
  );
const read = (x: Club, person: BuiltPerson, query = "") =>
  ok<MoneyFlow>(person.id, "GET", `${x.url}/money-flow${query}`);
const followUp = async (x: Club, period: { startsOn: string; endsOn: string }) => {
  const budget = await ok<Budget>(x.treasurer.id, "POST", `${x.url}/budgets`, period);
  const { totals } = await ok<BudgetFollowUp>(
    x.treasurer.id,
    "GET",
    `${x.url}/budget-versions/${budget.versions[0]!.id}/follow-up`,
  );
  return { incomeMinor: totals.income.outcomeMinor, costMinor: totals.cost.outcomeMinor };
};
/** The rows that add up to the club: those directly under it. */
const top = (flow: MoneyFlow) =>
  flow.parts
    .filter((p) => p.parentId === null)
    .reduce(
      (n, p) => ({
        incomeMinor: n.incomeMinor + p.incomeMinor,
        costMinor: n.costMinor + p.costMinor,
      }),
      { incomeMinor: 0, costMinor: 0 },
    );
const rowOf = (flow: MoneyFlow, groupId: string | null, rest = false) =>
  flow.parts.find((p) => p.groupId === groupId && p.rest === rest);

/** A desk's sale (positive) or cost (negative) in a year. */
let numbers = 0;
async function desk(x: Club, groupId: string, amounts: number[], year = LAST) {
  const id = uuidv7();
  await admin(
    `INSERT INTO cash_desks (id, club_id, group_id, name, holding, currency)
     VALUES ($1, $2, $3, 'Kassa', 'own_account', 'SEK')`,
    [id, x.club.id, groupId],
  );
  for (const amount of amounts) {
    await admin(
      `INSERT INTO cash_desk_entries (club_id, desk_id, number, entry_date, kind, amount_minor,
         currency, text, receipt_status)
       VALUES ($1, $2, $3, $4, $5, $6, 'SEK', 'Hemlig rad', 'not_needed')`,
      [x.club.id, id, ++numbers, `${year}-04-05`, amount < 0 ? "cost" : "deposit", amount],
    );
  }
}
const claim = (x: Club, groupId: string | null, amount: number) =>
  admin(
    `INSERT INTO expense_claims (club_id, kind, claimant_person_id, group_id, amount_minor,
       currency, status, decided_at, decided_by_person_id, paid_on, explanation)
     VALUES ($1, 'purchase', $2, $3, $4, 'SEK', 'paid', '${LAST}-08-15T10:00:00Z', $5, '${LAST}-09-01', 'x')`,
    [x.club.id, x.member.id, groupId, amount, x.treasurer.id],
  );

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
  });
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

describe("a club without books", () => {
  let x: Club;
  let y: Club;

  beforeAll(async () => {
    x = await build(["finance"]);
    y = await build(["finance"]);
    await desk(x, x.youth, [80_000, -20_000]);
    await desk(x, x.women, [10_000, -30_001]);
    // Herrar are four: 7 777 kr and 1 111 kr must not be found.
    await desk(x, x.tiny, [777_700, -111_100]);
    // The board's own claims are the club's: only money paid back to
    // people, so they are shown with the smallest group beside them.
    await claim(x, null, 99_000);
    await desk(x, x.exercise, [5_013, -1_000]);
    await openTo(x, `${LAST}-12-01`);
  });

  it("shows each member last year, with the small team together with another", async () => {
    const flow = await read(x, x.member);
    expect(flow).toMatchObject({
      limited: false,
      notYet: false,
      board: null,
      tooSmall: false,
      year: { startsOn: `${LAST}-01-01`, endsOn: `${LAST}-12-31`, name: String(LAST) },
      currency: "SEK",
      from: "modules",
      method: "cash",
      sharing: "none",
      divided: false,
      comment: null,
    });
    expect(flow.years.map((v) => v.name)).toEqual([String(LAST), String(LAST - 1)]);
    expect(flow.sources).toContain("cash_desk_income");
    expect(rowOf(flow, x.tiny)).toBeUndefined();
    expect(flow.totals).toEqual({ incomeMinor: 872_713, costMinor: 261_101 });
    expect(top(flow)).toEqual(flow.totals);
    expect(rowOf(flow, x.section)).toMatchObject({
      name: "Fotboll",
      parentId: null,
      incomeMinor: 867_700,
      costMinor: 161_101,
    });
    // The section has no money of its own, so the small team goes with a team beside it.
    expect(rowOf(flow, x.section, true)).toMatchObject({ combined: true });
    expect(rowOf(flow, x.exercise)).toBeUndefined();
    expect(rowOf(flow, null)).toMatchObject({
      name: "",
      combined: true,
      incomeMinor: 5_013,
      costMinor: 100_000,
    });
  });

  it("equals the follow-up of a budget for the same year", async () => {
    const totals = await followUp(x, { startsOn: `${LAST}-01-01`, endsOn: `${LAST}-12-31` });
    expect((await read(x, x.member)).totals).toEqual(totals);
    // Nothing for the year before: no figures, and no rows.
    const before = await read(x, x.member, `?year=${LAST - 1}-01-01`);
    expect(before.parts).toEqual([]);
    expect(before.year!.name).toBe(String(LAST - 1));
    expect(
      (await api(x.member.id, "GET", `${x.url}/money-flow?year=${YEAR}-01-01`)).statusCode,
    ).toBe(404);
  });

  it("divides shared costs in whole minor units, as the club chooses, seen before it is saved", async () => {
    const url = `${x.url}/money-flow`;
    const undivided = await read(x, x.treasurer);
    for (const query of [
      "sharing=members",
      `sharing=shares&shares=${x.youth}:1,${x.women}:2,${x.tiny}:4`,
    ]) {
      const flow = await ok<MoneyFlow>(x.treasurer.id, "GET", `${url}/preview?${query}`);
      expect(flow.divided, query).toBe(true);
      expect(flow.totals).toEqual(undivided.totals);
      expect(top(flow)).toEqual(flow.totals);
      expect(rowOf(flow, null)).toMatchObject({ costMinor: 0, incomeMinor: 5_013 });
      expect(rowOf(flow, x.tiny)).toBeUndefined();
      // The same parts, and income is never moved.
      expect(flow.parts.map((p) => [p.groupId, p.rest, p.incomeMinor])).toEqual(
        undivided.parts.map((p) => [p.groupId, p.rest, p.incomeMinor]),
      );
    }
    // No activity all year: nothing to divide by.
    const hours = await ok<MoneyFlow>(x.treasurer.id, "GET", `${url}/preview?sharing=hours`);
    expect(hours).toMatchObject({ sharing: "hours", divided: false, parts: undivided.parts });
    // Nothing was saved by looking.
    expect((await read(x, x.member)).sharing).toBe("none");

    const hour = async (groupId: string, hoursLong: number, status = "scheduled") => {
      const [activity] = await admin<{ id: string }>(
        `INSERT INTO activities (club_id, title, kind, created_by_person_id, starts_at, ends_at, status)
         VALUES ($1, 'x', 'training', $4, '${LAST}-05-04T16:00Z',
           '${LAST}-05-04T16:00Z'::timestamptz + make_interval(hours => $2), $3) RETURNING id`,
        [x.club.id, hoursLong, status, x.treasurer.id],
      );
      await admin(
        "INSERT INTO activity_groups (club_id, activity_id, group_id) VALUES ($1, $2, $3)",
        [x.club.id, activity!.id, groupId],
      );
      // As the activities module keeps it.
      await admin(
        `INSERT INTO schedule_entries (club_id, activity_id, group_id, kind, title, status, starts_at,
           ends_at, all_day, changed_at)
         SELECT club_id, id, $2, kind, title, status, starts_at, ends_at, false, now()
         FROM activities WHERE id = $1`,
        [activity!.id, groupId],
      );
    };
    await hour(x.youth, 1);
    await hour(x.women, 1);
    await hour(x.women, 2, "cancelled");
    await hour(x.tiny, 1);
    const saved = await ok<MoneyFlowSettings>(x.treasurer.id, "PUT", `${url}/settings`, {
      sharing: "hours",
      comment: "Vi vill ha ett herrlag.",
    });
    expect(saved).toMatchObject({ sharing: "hours", comment: "Vi vill ha ett herrlag." });
    expect(saved.groups.map((g) => g.name)).toEqual([
      "Barn",
      "Damer",
      "Fotboll",
      "Herrar",
      "Motion",
    ]);
    const flow = await read(x, x.member);
    expect(flow).toMatchObject({
      sharing: "hours",
      divided: true,
      comment: "Vi vill ha ett herrlag.",
    });
    expect(top(flow)).toEqual(undivided.totals);
    const link = await read(x, x.member, "?undivided=true");
    expect(link).toMatchObject({ sharing: "hours", divided: false, parts: undivided.parts });
    expect(await auditActionsOf(t, x.club.id)).toContain("money_flow.settings_changed");
  });

  it("no answer lets the small team be worked out, in any view", async () => {
    const views = [await read(x, x.member), await read(x, x.member, "?undivided=true")];
    for (const sharing of ["none", "members", "hours", `shares&shares=${x.tiny}:9,${x.youth}:1`]) {
      views.push(
        await ok<MoneyFlow>(
          x.treasurer.id,
          "GET",
          `${x.url}/money-flow/preview?sharing=${sharing}`,
        ),
      );
    }
    const amounts = views.flatMap((v) => [
      v.totals,
      ...v.parts.map(({ incomeMinor, costMinor }) => ({ incomeMinor, costMinor })),
    ]);
    for (const key of ["incomeMinor", "costMinor"] as const) {
      const secret = key === "incomeMinor" ? 777_700 : 111_100;
      const seen = [0, ...new Set(amounts.map((a) => a[key]))];
      for (const a of seen) {
        for (const b of seen) {
          expect(Math.abs(a - b), `${a} - ${b}`).not.toBe(secret);
          for (const c of seen) expect(a - b - c).not.toBe(secret);
        }
      }
    }
  });

  it("a part whose costs only paid people back is not shown by itself", async () => {
    // Barn: nothing but one member's purchase; Motion has costs of its own.
    await claim(y, y.youth, 4_321);
    await desk(y, y.exercise, [1_000, -50_000]);
    await openTo(y, `${LAST}-12-01`);
    const flow = await read(y, y.member);
    expect(flow.totals).toEqual({ incomeMinor: 1_000, costMinor: 54_321 });
    expect(flow.parts).toEqual([
      expect.objectContaining({ groupId: null, combined: true, costMinor: 54_321 }),
    ]);
  });

  it("has no person, line or number of members in it, and is the same for a child's own account", async () => {
    const res = await api(x.member.id, "GET", `${x.url}/money-flow`);
    expect(res.body).not.toContain("Hemlig rad");
    expect(res.body).not.toContain(x.member.familyName);
    expect(Object.keys(res.json<MoneyFlow>().parts[0]!).sort()).toEqual(
      ["combined", "costMinor", "groupId", "incomeMinor", "name", "parentId", "rest"].sort(),
    );
    const own = await api(x.child.id, "GET", `${x.url}/money-flow`);
    expect(own.statusCode).toBe(200);
    expect(own.json()).toEqual(res.json());
  });

  it("gives a member no figure when the club has limited it, or before the day", async () => {
    const nothing = {
      board: null,
      years: [],
      year: null,
      currency: null,
      totals: { incomeMinor: 0, costMinor: 0 },
      parts: [],
      comment: null,
    };
    await ok(x.treasurer.id, "PUT", `${x.url}/money-flow/settings`, { audience: "board" });
    for (const person of [x.member, x.child]) {
      expect(await read(x, person)).toMatchObject({ limited: true, notYet: false, ...nothing });
      expect(await read(x, person, "?undivided=true")).toMatchObject({ limited: true, ...nothing });
    }
    const chair = await read(x, x.chair);
    expect(chair).toMatchObject({ limited: false, board: { audience: "board", canManage: false } });
    expect(chair.parts.length).toBeGreaterThan(0);
    await ok(x.treasurer.id, "PUT", `${x.url}/money-flow/settings`, { audience: "members" });

    for (const date of [null, `${YEAR + 1}-02-01`]) {
      await openTo(x, date);
      expect(await read(x, x.member)).toMatchObject({ limited: false, notYet: true, ...nothing });
      expect(await read(x, x.chair)).toMatchObject({ notYet: false, board: { visibleFrom: date } });
    }
    await openTo(x, `${LAST}-12-01`);
  });

  it("the choices are for those who keep the budget, in their own club", async () => {
    const url = `${x.url}/money-flow`;
    for (const [method, path, body] of [
      ["GET", "settings", undefined],
      ["PUT", "settings", { audience: "board" }],
      ["GET", "preview?sharing=members", undefined],
    ] as const) {
      expect((await api(x.member.id, method, `${url}/${path}`, body)).statusCode).toBe(403);
      expect((await api(y.treasurer.id, method, `${url}/${path}`, body)).statusCode).toBe(404);
    }
    expect((await api(x.chair.id, "GET", `${url}/settings`)).statusCode).toBe(200);
    expect((await api(x.chair.id, "PUT", `${url}/settings`, {})).statusCode).toBe(403);
    expect((await api(y.member.id, "GET", url)).statusCode).toBe(404);

    const put = (shares: object[]) =>
      api(x.treasurer.id, "PUT", `${url}/settings`, { sharing: "shares", shares });
    expect((await put([{ groupId: y.youth, share: 1 }])).statusCode).toBe(404);
    expect((await put([{ groupId: x.youth, share: 0 }])).statusCode).toBe(400);
    const { groups } = (
      await put([
        { groupId: x.youth, share: 2 },
        { groupId: x.women, share: 1 },
      ])
    ).json<MoneyFlowSettings>();
    expect(Object.fromEntries(groups.map((g) => [g.name, g.share]))).toEqual({
      Barn: 2,
      Damer: 1,
      Fotboll: null,
      Herrar: null,
      Motion: null,
    });
    const actions = async () =>
      (await auditActionsOf(t, x.club.id)).filter((a) => a === "money_flow.shares_changed").length;
    expect(await actions()).toBe(1);
    // The same again changes nothing.
    await put(groups.flatMap((g) => (g.share ? [{ groupId: g.id, share: g.share }] : [])));
    expect(await actions()).toBe(1);
  });
});

describe("a club with books", () => {
  let x: Club;
  let base: string;
  let yearId: string;
  const accounts = new Map<string, string>();
  const centres = new Map<string | null, string>();

  const post = async (lines: [string, number, (string | null)?][]) => {
    const series = await ok<VoucherSeriesList>(
      x.treasurer.id,
      "GET",
      `${base}/fiscal-years/${yearId}/series`,
    );
    const draft = await ok<Voucher>(x.treasurer.id, "POST", `${base}/vouchers`, {
      seriesId: series.items[0]!.id,
      date: `${LAST}-05-05`,
      text: "x",
      lines: lines.map(([number, amount, group]) => ({
        accountId: accounts.get(number)!,
        ...(amount >= 0 ? { debitMinor: amount } : { creditMinor: -amount }),
        ...(group ? { costCentreId: centres.get(group)! } : {}),
      })),
    });
    await ok(x.treasurer.id, "POST", `${base}/vouchers/${draft.id}/post`);
  };

  beforeAll(async () => {
    x = await build(["finance", "accounting"]);
    base = `${x.url}/accounting`;
    await ok(x.treasurer.id, "POST", `${base}/enable`, {
      template: "se.sports_club",
      fiscalYear: {
        startsOn: `${LAST}-01-01`,
        endsOn: `${LAST}-12-31`,
        currency: "SEK",
        method: "accrual",
      },
    });
    yearId = (await ok<FiscalYearList>(x.treasurer.id, "GET", `${base}/fiscal-years`)).items[0]!.id;
    for (const a of await admin<{ id: string; number: string }>(
      "SELECT id, number FROM accounting_accounts WHERE club_id = $1",
      [x.club.id],
    )) {
      accounts.set(a.number, a.id);
    }
    for (const [group, code] of [
      [x.youth, "B"],
      [x.women, "D"],
      [x.tiny, "H"],
    ] as const) {
      const made = await ok<{ id: string }>(x.treasurer.id, "POST", `${base}/objects`, {
        dimension: "cost_centre",
        code,
        name: code,
        groupId: group,
      });
      centres.set(group, made.id);
    }
    await post([
      ["1930", 90_000],
      ["3020", -90_000, x.youth],
    ]);
    await post([
      ["5420", 25_000, x.youth],
      ["1930", -25_000],
    ]);
    // Damer: only their coach's pay. Herrar: four of them.
    await post([
      ["7010", 60_000, x.women],
      ["1930", -60_000],
    ]);
    await post([
      ["5420", 7_777, x.tiny],
      ["1930", -7_777],
    ]);
    await post([
      ["5010", 200_000],
      ["1930", -200_000],
    ]);
    await openTo(x, `${LAST}-12-01`);
  });

  it("shows a year when it is closed, and equals the follow-up then", async () => {
    // The open year is not shown, nor the calendar year in its place.
    expect((await read(x, x.member)).years.map((v) => v.name)).toEqual([String(LAST - 1)]);
    await ok(x.treasurer.id, "POST", `${base}/fiscal-years`, {
      startsOn: `${LAST + 1}-01-01`,
      endsOn: `${LAST + 1}-12-31`,
      currency: "SEK",
      method: "accrual",
    });
    await ok(x.treasurer.id, "POST", `${base}/fiscal-years/${yearId}/close`);

    const flow = await read(x, x.member);
    expect(flow).toMatchObject({
      from: "books",
      method: null,
      sources: [],
      year: { name: String(LAST) },
    });
    expect(flow.totals).toEqual({ incomeMinor: 90_000, costMinor: 292_777 });
    expect(top(flow)).toEqual(flow.totals);
    expect(flow.totals).toEqual(
      await followUp(x, { startsOn: `${LAST}-01-01`, endsOn: `${LAST}-12-31` }),
    );
    // The pay is with other costs, whoever they are shown with.
    expect(flow.parts.map((p) => p.costMinor)).not.toContain(60_000);
    expect(rowOf(flow, x.women)).toBeUndefined();
    expect(rowOf(flow, x.tiny)).toBeUndefined();
  });
});

describe("without the club's money functions", () => {
  it.runIf(process.env.BILLING_ENABLED === "true")("the page is not part of the plan", async () => {
    const club = await buildClub(s);
    const res = await api(club.manager.id, "GET", `/clubs/${club.id}/money-flow`);
    expect(res.statusCode).not.toBe(200);
  });
});
