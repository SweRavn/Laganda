// SPDX-License-Identifier: AGPL-3.0-only
// What running the installation costs (D.1 part A): only an operator with
// `billing` and a second factor reaches it, with billing on or off; amounts
// and notes stay out of the audit log, the operators' record and the history;
// what repeats is confirmed, corrected and ended month by month.
import { isRlsViolation, openCosts, sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { addCostMonths, costMonth, type OpenCosts, type OpsOverview } from "@laganda/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { buildPerson, type BuiltPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

const NOTE = "Fakturan från exempelbolaget";
const NOW = costMonth(new Date());
const ago = (months: number) => addCostMonths(NOW, -months);
const SETTINGS = { warnFirstMonths: 9, warnSecondMonths: 7, limitMonths: 6, currency: "SEK" };

let t: TestDatabase;
/** With billing off, and on. */
let off: TestApp;
let on: TestApp;
let operator: BuiltPerson;
/** Every capability but `billing`. */
let other: BuiltPerson;

const start = (billing: boolean) =>
  createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    BILLING_ENABLED: String(billing),
    ...NO_RATE_LIMITS,
  });

beforeAll(async () => {
  t = await createTestDatabase();
  const s = createCoreServices(t.db);
  operator = await buildPerson(s);
  await addOperator(t, operator.id, { label: "Drift", capabilities: ["billing"] });
  other = await buildPerson(s);
  await addOperator(t, other.id, {
    label: "Annan",
    capabilities: ["support", "clubs", "messages", "maintenance", "operators"],
  });
  off = await start(false);
  on = await start(true);
});
beforeEach(async () => {
  await t.query(
    "admin",
    `DELETE FROM ops.cost_entries WHERE repeats_from IS NOT NULL;
     DELETE FROM ops.cost_entries;
     UPDATE ops.cost_settings SET warn_first_months = 9, warn_second_months = 7,
       limit_months = 6, currency = 'SEK';
     UPDATE ops.cost_status SET margin_tenths = NULL, limit_month = NULL`,
  );
});
afterAll(async () => {
  await off?.close();
  await on?.close();
  await t?.drop();
});

async function api(
  method: "GET" | "PUT" | "POST" | "PATCH" | "DELETE",
  url: string,
  body?: unknown,
  { person = operator, app = off, mfa = true } = {},
) {
  const res = await app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(person.id, { mfa })}` },
      ...(body === undefined ? {} : { payload: body as Record<string, unknown> }),
    });
  return { status: res.statusCode, json: res.json<{ detail?: string } & Partial<OpenCosts>>() };
}
const read = async (query = "", options = {}) => {
  const res = await api("GET", `/ops/costs${query}`, undefined, options);
  expect(res.status).toBe(200);
  return res.json as OpenCosts;
};
const add = async (values: Record<string, unknown>) => {
  const body = { flow: "cost", month: NOW, kind: "servers", amountMinor: 100_00, ...values };
  const res = await api("POST", "/ops/costs/entries", body);
  expect(res, JSON.stringify(res.json)).toMatchObject({ status: 201 });
};
const buffer = (amountMinor: number, month = NOW) =>
  add({ flow: "contribution", kind: "company", amountMinor, month });
const itemsOf = (costs: OpenCosts, month: string) =>
  costs.months.find((m) => m.month === month)?.items ?? [];

describe("who reaches the account", () => {
  const ID = "0199a000-0000-7000-8002-000000000001";
  const calls = [
    ["GET", "/ops/costs", undefined],
    ["POST", "/ops/costs/entries", { flow: "cost", month: NOW, kind: "maps", amountMinor: 1 }],
    ["PATCH", `/ops/costs/entries/${ID}`, { confirmed: true }],
    ["PUT", `/ops/costs/entries/${ID}/months/${NOW}`, { amountMinor: 1, confirmed: true }],
    ["DELETE", `/ops/costs/entries/${ID}`, undefined],
    ["PUT", "/ops/costs/settings", SETTINGS],
  ] as const;

  it.each(calls)(
    "%s %s: nobody without `billing` or a second factor",
    async (method, url, body) => {
      expect((await api(method, url, body, { person: other })).status).toBe(403);
      expect((await api(method, url, body, { mfa: false })).status).toBe(403);
      expect((await api(method, url, body, { person: other, app: on })).status).toBe(403);
    },
  );

  it("nor in the database", async () => {
    await buffer(100_00);
    const as = (personId: string) => ({ personId, actorKind: "operator" as const });
    const count = (personId: string) =>
      t.db.withActor(as(personId), async (tx) => {
        const { rows } = await tx.execute<{ n: number }>(sql`
          SELECT ((SELECT count(*) FROM ops.cost_entries) + (SELECT count(*) FROM ops.cost_settings)
            + (SELECT count(*) FROM ops.cost_status))::int AS n`);
        return rows[0]?.n;
      });
    expect(await count(operator.id)).toBe(3);
    expect(await count(other.id)).toBe(0);
    await expect(
      t.db.withActor(as(other.id), (tx) =>
        tx.execute(sql`INSERT INTO ops.cost_entries (month, flow, kind, amount_minor, currency, state)
          VALUES ('2027-01-01', 'cost', 'maps', 1, 'SEK', 'expected')`),
      ),
    ).rejects.toSatisfy(isRlsViolation);
  });

  it("shows it with billing on too", async () => {
    await buffer(100_00);
    expect((await read("", { app: on })).balanceMinor).toBe(100_00);
  });
});

describe("the account", () => {
  it("knows no margin before a cost is known", async () => {
    expect(await read()).toMatchObject({
      settings: SETTINGS,
      month: NOW,
      balanceMinor: 0,
      monthCost: null,
      marginMonths: null,
      limitReached: false,
      limitMonth: null,
      empty: true,
      firstMonth: null,
      otherCurrencies: [],
      months: [{ month: NOW, items: [], confirmed: null }],
    });
    await buffer(1200_00);
    expect(await read()).toMatchObject({ balanceMinor: 1200_00, marginMonths: null, empty: false });
  });

  it("counts what repeats, and follows it when it is confirmed, corrected and ended", async () => {
    await buffer(1300_00, ago(2));
    await add({ month: ago(2), repeats: true, note: NOTE });
    let costs = await read();
    expect(costs).toMatchObject({
      balanceMinor: 1000_00,
      monthCost: { amountMinor: 100_00, basis: "expected" },
      marginMonths: 10,
      limitMonth: addCostMonths(NOW, 4),
    });
    expect(costs.months.map((m) => m.month)).toEqual([addCostMonths(NOW, 1), NOW, ago(1), ago(2)]);
    const first = itemsOf(costs, ago(2)).find((i) => i.flow === "cost")!.entryId!;
    expect(itemsOf(costs, NOW)).toMatchObject([
      { entryId: null, state: "expected", repeats: { entryId: first, nextMinor: 100_00 } },
    ]);

    const month = (m: string) => `/ops/costs/entries/${first}/months/${m}`;
    // The same twice changes nothing; the first month keeps its note.
    for (let i = 0; i < 2; i += 1) {
      await api("PUT", month(ago(2)), { amountMinor: 100_00, confirmed: true });
      await api("PUT", month(ago(1)), { amountMinor: 150_00, confirmed: true });
    }
    costs = await read();
    expect(costs.balanceMinor).toBe(950_00);
    expect(costs.months.map((m) => m.confirmed)).toEqual([false, false, true, true]);
    expect(itemsOf(costs, ago(2))).toContainEqual(expect.objectContaining({ note: NOTE }));
    expect(itemsOf(costs, NOW)).toMatchObject([{ amountMinor: 100_00 }]);

    // From now on it costs more.
    await api("PUT", month(ago(1)), { amountMinor: 150_00, confirmed: true, changesLater: true });
    costs = await read();
    expect(costs.balanceMinor).toBe(900_00);
    expect(costs.marginMonths).toBe(6);
    expect(costs).toMatchObject({ limitReached: true, limitMonth: null });

    // The first cannot go while later months are written; a later one is expected again.
    expect((await api("DELETE", `/ops/costs/entries/${first}`)).json.detail).toBe(
      "cost_entry_has_months",
    );
    const later = itemsOf(costs, ago(1))[0]!.entryId!;
    expect((await api("DELETE", `/ops/costs/entries/${later}`)).status).toBe(200);
    expect((await read()).balanceMinor).toBe(1000_00);

    const end = { lastMonth: ago(1) };
    expect((await api("PATCH", `/ops/costs/entries/${first}`, end)).status).toBe(200);
    costs = await read();
    expect(costs.balanceMinor).toBe(1100_00);
    expect(itemsOf(costs, NOW)).toEqual([]);
    expect((await api("PUT", month(NOW), { amountMinor: 1, confirmed: true })).json.detail).toBe(
      "cost_month_outside",
    );
    expect((await api("DELETE", `/ops/costs/entries/${first}`)).status).toBe(200);
    expect((await read()).balanceMinor).toBe(1300_00);
  });

  it("shows work that is given and takes nothing for it", async () => {
    await buffer(1000_00);
    await add({ repeats: true });
    await add({ kind: "work", amountMinor: 900_00, given: true, repeats: true });
    expect(await read()).toMatchObject({
      balanceMinor: 900_00,
      monthCost: { amountMinor: 100_00, withGivenMinor: 1000_00 },
      marginMonths: 9,
    });
  });

  it("changes and removes what does not repeat", async () => {
    await buffer(1000_00);
    await add({ kind: "maps", note: NOTE });
    const entry = async () => itemsOf(await read(), NOW).find((i) => i.kind === "maps");
    const { entryId } = (await entry())!;
    const url = `/ops/costs/entries/${entryId}`;
    expect((await api("PATCH", url, { confirmed: true })).status).toBe(200);
    expect(await entry()).toMatchObject({ state: "confirmed", note: NOTE, amountMinor: 100_00 });
    await api("PATCH", url, { amountMinor: 50_00, note: "" });
    expect(await entry()).toMatchObject({ note: null, amountMinor: 50_00 });
    expect((await api("PATCH", url, { lastMonth: NOW })).json.detail).toBe("invalid_input");
    expect((await api("DELETE", url)).status).toBe(200);
    expect(await entry()).toBeUndefined();
    expect((await api("DELETE", url)).status).toBe(404);
  });

  it("refuses money that is not paid in yet, and a cost more than a year ahead", async () => {
    const post = (values: object) =>
      api("POST", "/ops/costs/entries", { month: NOW, amountMinor: 1, ...values });
    const paid = { flow: "contribution", kind: "gift", month: addCostMonths(NOW, 1) };
    expect((await post(paid)).json.detail).toBe("cost_month_ahead");
    const cost = { flow: "cost", kind: "maps", month: addCostMonths(NOW, 13) };
    expect((await post(cost)).json.detail).toBe("cost_month_ahead");
    expect((await post({ flow: "cost", kind: "maps", given: true })).status).toBe(400);
  });

  it("shows older months when they are asked for, with their balance", async () => {
    await buffer(1000_00, ago(20));
    await add({ month: ago(20), confirmed: true });
    expect((await read()).firstMonth).toBe(ago(20));
    expect((await read()).months.map((m) => m.month)).toEqual([NOW]);
    const older = await read(`?to=${ago(12)}`);
    expect(older.months).toMatchObject([{ month: ago(20), balanceMinor: 900_00 }]);
    expect(older.balanceMinor).toBe(900_00);
  });

  it("adds what clubs have paid in its currency, with billing off as well", async () => {
    await buffer(100_00);
    await t.query(
      "admin",
      `INSERT INTO ops.cost_income (month, currency, amount_minor)
       VALUES ($1, 'SEK', 5000), ($1, 'NOK', 700)`,
      [`${NOW}-01`],
    );
    const costs = await read();
    await t.query("admin", "DELETE FROM ops.cost_income");
    expect(costs).toMatchObject({ balanceMinor: 150_00, otherCurrencies: ["NOK"] });
    expect(costs.months[0]?.incomeMinor).toBe(50_00);
  });
});

describe("the settings", () => {
  it("change the limits, and the currency only while nothing is written", async () => {
    const put = (values: object) => api("PUT", "/ops/costs/settings", { ...SETTINGS, ...values });
    expect((await put({ warnSecondMonths: 9 })).status).toBe(400);
    expect((await put({ currency: "NOK", warnFirstMonths: 10 })).status).toBe(200);
    expect((await read()).settings).toEqual({ ...SETTINGS, currency: "NOK", warnFirstMonths: 10 });
    await buffer(100_00);
    expect((await put({})).json.detail).toBe("cost_currency_used");
    expect((await put({ currency: "NOK", limitMonths: 5 })).status).toBe(200);
  });
});

describe("what is recorded", () => {
  it("names what was changed, never an amount or the note", async () => {
    await buffer(123_45);
    await add({ note: NOTE, repeats: true });
    const entry = itemsOf(await read(), NOW).find((i) => i.kind === "servers")!.entryId!;
    await api("PUT", `/ops/costs/entries/${entry}/months/${NOW}`, {
      amountMinor: 987_65,
      confirmed: true,
      note: `${NOTE} igen`,
    });
    await api("DELETE", `/ops/costs/entries/${entry}`);
    await api("PUT", "/ops/costs/settings", SETTINGS);

    const { rows: actions } = await t.query<{ action: string; reason: string | null }>(
      "admin",
      `SELECT action, reason FROM ops.operator_actions WHERE resource_id = $1
       ORDER BY created_at, id`,
      [entry],
    );
    expect(actions).toEqual(
      ["added", "changed", "removed"].map((what) => ({
        action: `open_costs.entry.${what}`,
        reason: null,
      })),
    );
    const { rows: events } = await t.query<{ action: string; changed_fields: string[] }>(
      "admin",
      `SELECT action, changed_fields FROM audit.events WHERE resource_id = $1 ORDER BY id`,
      [entry],
    );
    expect(events.map((e) => e.action)).toEqual(actions.map((a) => a.action));
    expect(events[1]?.changed_fields).toEqual(
      expect.arrayContaining(["amountMinor", "confirmed", "note"]),
    );
    const { rows } = await t.query<{ text: string }>(
      "admin",
      `SELECT coalesce((SELECT string_agg(to_jsonb(h)::text, ' ') FROM history.record_changes h), '')
         || coalesce((SELECT string_agg(to_jsonb(e)::text, ' ') FROM audit.events e), '')
         || coalesce((SELECT string_agg(to_jsonb(a)::text, ' ') FROM ops.operator_actions a), '')
         AS text`,
    );
    expect(rows[0]?.text).toContain("cost_entries");
    expect(rows[0]?.text).not.toContain("exempelbolaget");
  });
});

describe("the console's first page", () => {
  const overview = async (person: BuiltPerson, app = off) => {
    const res = await api("GET", "/ops/overview", undefined, { person, app });
    expect(res.status).toBe(200);
    const { issues, fine } = res.json as unknown as OpsOverview;
    return { low: issues.find((i) => i.issue === "costs_margin"), fine };
  };

  it("says when the money is low, only to those with `billing`", async () => {
    expect(await overview(operator)).toEqual({ low: undefined, fine: [] });
    await buffer(1100_00);
    await add({ repeats: true });
    // Ten months left: nothing to do.
    expect((await overview(operator)).fine).toEqual(["costs_margin"]);
    await add({ kind: "maps", amountMinor: 20_00, confirmed: true, repeats: true });
    expect((await read()).marginMonths).toBe(8.1);
    const low = { issue: "costs_margin", kind: "problem", count: 8 };
    expect((await overview(operator)).low).toEqual(low);
    expect((await overview(operator, on)).low).toEqual(low);
    const nobody = await overview(other);
    expect(nobody.low).toBeUndefined();
    expect(nobody.fine).not.toContain("costs_margin");
  });

  it("follows the nightly count when nobody has changed anything", async () => {
    await buffer(1300_00);
    await add({ repeats: true });
    expect((await overview(operator)).fine).toEqual(["costs_margin"]);
    const later = new Date(`${addCostMonths(NOW, 4)}-10T03:00:00Z`);
    await openCosts.nightly(t.db, later);
    expect((await overview(operator)).low).toMatchObject({ count: 8 });
  });
});
