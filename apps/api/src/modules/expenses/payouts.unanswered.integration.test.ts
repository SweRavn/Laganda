// SPDX-License-Identifier: AGPL-3.0-only
// Payouts whose provider gives no answer (issue 60, ADR 0064 "Unanswered
// calls"), by fault injection: the fake provider behind a network that can
// carry a request and lose the answer, drop it, or not be reached. Whatever
// happens, a payout is sent once, under its own ID, ends only by a certain
// answer or a payer's word, and its claims are paid and booked once.

import type { TenantContext } from "@laganda/db";
import type {
  PayoutState,
  Plugin,
  PluginContext,
  PluginHttpResponse,
  StartPayoutInput,
} from "@laganda/plugin-api";
import { testContext } from "@laganda/plugin-api/testing";
import { fakePayments } from "@laganda/plugin-fake-payments";
import { PAYMENT_ATTENTION_MINUTES, type PayoutBatchPreview } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { detailOf, useConcurrencyTest } from "../../testing/concurrency.ts";
import {
  accountsOf,
  approve,
  claimPurchase,
  clubAuditOf,
  identify,
  moneyClub,
  THIS_YEAR,
} from "../../testing/money.ts";
import {
  type HostHttpRequest,
  PluginRegistry,
  PluginsService,
  RequestNotSentError,
} from "../plugins/index.ts";
import { PayoutsService } from "./index.ts";

const c = useConcurrencyTest();
const MINUTE = 60_000;
const HOST = "payouts.example.test";

/** `lost`: carried out, but the answer never comes; `dropped`: neither; `unsent`: never left. */
type Fault = "lost" | "dropped" | "unsent" | number;

/** The fake provider with its own memory, on the other side of a network. */
class Bank {
  private readonly ctx = testContext();
  /** The payouts it was asked to start, each time. */
  starts: string[] = [];
  faults: Partial<Record<"POST" | "GET", Fault[]>> = {};
  /** For every request without a fault of its own. */
  always: Fault | null = null;
  /** What it answers instead of its own state. */
  says: Partial<PayoutState> | null = null;

  send = async (url: string, init: HostHttpRequest): Promise<PluginHttpResponse> => {
    const method = init.method === "POST" ? "POST" : "GET";
    const fault = this.faults[method]?.shift() ?? this.always;
    if (fault === "unsent") throw new RequestNotSentError("not connected");
    if (fault === "dropped") throw new Error("socket hang up");
    if (typeof fault === "number") return { status: fault, headers: {}, body: "" };
    const payouts = fakePayments.payouts!;
    let state: PayoutState;
    if (method === "POST") {
      const input = JSON.parse(init.body!) as StartPayoutInput;
      this.starts.push(input.payoutId);
      state = await payouts.start(this.ctx, input);
    } else {
      state = await payouts.status(this.ctx, new URL(url).pathname.slice(1));
    }
    if (fault === "lost") throw new Error("socket hang up");
    return { status: 200, headers: {}, body: JSON.stringify({ ...state, ...this.says }) };
  };
}

async function ask(
  ctx: PluginContext,
  method: "POST" | "GET",
  path: string,
  body?: StartPayoutInput,
): Promise<PayoutState> {
  const res = await ctx.http.request(`https://${HOST}/${path}`, {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (res.status !== 200) throw new Error(`status ${res.status}`);
  return JSON.parse(res.body) as PayoutState;
}
const remote: Plugin = {
  ...fakePayments,
  manifest: { ...fakePayments.manifest, network: [HOST] },
  payouts: {
    ...fakePayments.payouts!,
    start: (ctx, input) => ask(ctx, "POST", "", input),
    status: (ctx, reference) => ask(ctx, "GET", reference),
  },
};

/** A batch of two claims, of two people, not yet started. */
async function setup() {
  const x = await moneyClub(c);
  const bank = new Bank();
  const clock = { offset: 0 };
  const now = () => new Date(Date.now() + clock.offset);
  const registry = new PluginRegistry([remote]);
  const plugins = new PluginsService(c.t.db, {
    registry,
    clubs: c.s.clubs,
    encryption: c.s.encryption,
    send: (url, init) => bank.send(url, init),
    timeoutMs: 2_000,
  });
  const payouts = new PayoutsService(
    c.t.db,
    {
      accounting: c.s.accounting,
      cashDesks: c.s.cashDesks,
      clubs: c.s.clubs,
      fees: c.s.fees,
      people: c.s.people,
      encryption: c.s.encryption,
      plugins,
      registry,
    },
    now,
  );
  await identify(c, x.keeper.id, "+46701234567", "980");
  await identify(c, x.coach.id, "+46701234568", "981");
  // The clock is moved hours ahead: on New Year's Eve into a year that needs books too.
  const next = await c.api(x.treasurer.id, "POST", `${x.url}/accounting/fiscal-years`, {
    mfa: true,
    body: {
      startsOn: `${THIS_YEAR + 1}-01-01`,
      endsOn: `${THIS_YEAR + 1}-12-31`,
      currency: "SEK",
      method: "accrual",
    },
  });
  expect(next.statusCode, next.body).toBe(201);
  const claimIds = [
    await claimPurchase(c, x, x.keeper.id, { amountMinor: 1_000 }),
    await claimPurchase(c, x, x.coach.id, { amountMinor: 200 }),
  ];
  for (const id of claimIds) await approve(c, x, id, x.treasurer.id);
  const batchOf = (ids: string[], by = x.treasurer.id) =>
    c.api(by, "POST", `${x.url}/payout-batches`, {
      body: { method: "swish", claimIds: ids, confirm: true },
      mfa: true,
    });
  const made = await batchOf(claimIds);
  expect(made.statusCode, made.body).toBeLessThan(300);
  const batchId = made.json<PayoutBatchPreview>().batch!.id;
  const as = (personId: string): TenantContext => ({
    actorKind: "person",
    personId,
    clubId: x.club.id,
    requestId: "unanswered",
  });
  /** The payouts as stored, the keeper's (1000) first. */
  const stored = async () =>
    (
      await c.t.query<{
        payout_id: string;
        status: string;
        error_code: string | null;
        told: boolean;
        free: boolean;
      }>(
        "admin",
        `SELECT i.payout_id, i.status, i.error_code, i.attention_at IS NOT NULL AS told,
                c.payout_batch_id IS NULL AS free
           FROM expense_payout_items i JOIN expense_claims c ON c.id = i.claim_id
          WHERE i.batch_id = $1 ORDER BY i.amount_minor DESC`,
        [batchId],
      )
    ).rows;
  const states = async () => (await stored()).map((i) => [i.status, i.error_code]);
  const later = async (minutes: number) => {
    clock.offset += minutes * MINUTE;
    await payouts.refreshDue();
  };
  const treasurer = as(x.treasurer.id);
  return {
    x,
    bank,
    payouts,
    batchId,
    claimIds,
    batchOf,
    treasurer,
    other: as(x.other.id),
    stored,
    states,
    later,
    start: () => payouts.startPayouts(treasurer, batchId),
    settle: (payoutId: string, outcome: "paid" | "not_paid", by = treasurer) =>
      payouts.settlePayout(by, batchId, payoutId, { outcome }),
    booked: () => accountsOf(c.t, x.club.id, ["expense_payout_batch"]),
    told: async () =>
      (await clubAuditOf(c.t, x.club.id)).filter((a) => a === "expense.payout.needs_attention")
        .length,
  };
}
const WAITS = ["pending", "payout.no_answer"];

describe("a payout without an answer", () => {
  it("stays pending and keeps its claim; the answer comes later, and it was sent once", async () => {
    const p = await setup();
    p.bank.faults.POST = ["lost", 500];
    p.bank.faults.GET = ["dropped", "dropped"];
    await p.start();
    expect(await p.states()).toEqual([WAITS, WAITS]);
    // Neither claim can be paid in another way meanwhile.
    for (const id of p.claimIds) {
      expect((await p.batchOf([id], p.x.other.id)).statusCode).toBe(409);
      const byHand = await c.api(p.x.other.id, "POST", `${p.x.url}/expense-claims/${id}/paid`, {
        body: { paidOn: new Date().toISOString().slice(0, 10), note: "Kontant" },
        mfa: true,
      });
      expect(byHand.statusCode).toBe(409);
    }
    await p.later(1);
    expect(await p.states()).toEqual([WAITS, WAITS]);
    await p.later(1);
    // The provider has the one whose answer was lost; it never got the other.
    const states = await p.stored();
    expect(states.map((i) => i.status).sort()).toEqual(["paid", "pending"]);
    expect(states.find((i) => i.status === "pending")!.error_code).toBe("payout.no_answer");
    expect(p.bank.starts).toEqual([states.find((i) => i.status === "paid")!.payout_id]);
    expect(await p.told()).toBe(0);
  });

  it("is never sent again; the payers are told once and say that it was not made", async () => {
    const p = await setup();
    p.bank.faults.POST = ["dropped", "dropped"];
    await p.start();
    const [first, second] = await p.stored();
    await expect(p.settle(first!.payout_id, "not_paid")).rejects.toMatchObject({
      code: "payment_answer_expected",
    });
    // "Unknown" from the provider does not end it, however long it takes.
    for (const minutes of [5, PAYMENT_ATTENTION_MINUTES, 60, 180]) await p.later(minutes);
    await p.start();
    expect(p.bank.starts).toEqual([]);
    expect((await p.stored()).map((i) => [i.status, i.told])).toEqual([
      ["pending", true],
      ["pending", true],
    ]);
    expect(await p.told()).toBe(2);
    const { rows } = await c.t.query<{ payload: Record<string, string> }>(
      "admin",
      `SELECT payload FROM outbox.events
        WHERE type = 'expense_payout.needs_attention' AND payload->>'batchId' = $1`,
      [p.batchId],
    );
    expect(rows.map((r) => Object.keys(r.payload).sort())).toEqual(
      Array(2).fill(["batchId", "clubId", "payoutId"]),
    );

    // Through the API: with a second factor, by who pays claims, in its own batch.
    const url = `${p.x.url}/payout-batches/${p.batchId}/payouts`;
    const body = { outcome: "not_paid" };
    const settle = (payoutId: string, by: string, mfa: boolean) =>
      c.api(by, "POST", `${url}/${payoutId}/settle`, { body, mfa });
    expect((await settle(first!.payout_id, p.x.treasurer.id, false)).statusCode).toBe(403);
    expect((await settle(first!.payout_id, p.x.coach.id, true)).statusCode).toBe(403);
    expect((await settle(p.batchId, p.x.treasurer.id, true)).statusCode).toBe(404);
    const done = await settle(first!.payout_id, p.x.treasurer.id, true);
    expect(done.statusCode, done.body).toBe(200);
    expect((await p.stored()).map((i) => [i.status, i.error_code, i.free])).toEqual([
      ["failed", "payout.settled_unpaid", true],
      ["pending", "payout.no_answer", false],
    ]);
    await p.settle(second!.payout_id, "paid");
    expect(await p.booked()).toEqual({ "1930": -200, "2891": 200 });
    expect(
      (await clubAuditOf(c.t, p.x.club.id)).filter((a) => a === "expense.payout.settled"),
    ).toHaveLength(2);
    // The claim that was not paid can be paid again, once.
    const again = await p.batchOf([p.claimIds[0]!]);
    expect(again.statusCode, detailOf(again)).toBeLessThan(300);
    expect((await p.batchOf([p.claimIds[1]!])).statusCode).toBe(409);
  });

  it("that certainly never left ends at once and frees its claim", async () => {
    const p = await setup();
    p.bank.faults.POST = ["unsent", "unsent"];
    await p.start();
    expect((await p.stored()).map((i) => [i.status, i.error_code, i.free])).toEqual(
      Array(2).fill(["failed", "payout.provider_unavailable", true]),
    );
    expect((await p.batchOf(p.claimIds)).statusCode).toBeLessThan(300);
  });
});

describe("a payer's word", () => {
  it("yields to the provider's, and cannot undo a payout under way", async () => {
    const p = await setup();
    p.bank.says = { status: "pending", paidAmountMinor: null };
    await p.start();
    await p.later(PAYMENT_ATTENTION_MINUTES + 1);
    const [first, second] = await p.stored();
    expect([first!.status, first!.error_code, first!.told]).toEqual(["pending", null, true]);
    await expect(p.settle(first!.payout_id, "not_paid")).rejects.toMatchObject({
      code: "payout_under_way",
    });
    p.bank.says = null;
    await p.settle(first!.payout_id, "not_paid");
    expect((await p.stored())[0]!.status).toBe("paid");
    expect((await p.stored())[1]!.status).toBe("pending");
    await p.settle(second!.payout_id, "not_paid");
    expect(await p.booked()).toEqual({ "1930": -1_200, "2891": 1_200 });
  });

  it("is asked for at once when another amount was paid", async () => {
    const p = await setup();
    await p.start();
    p.bank.says = { status: "paid", paidAmountMinor: 1 };
    await p.later(1);
    expect((await p.stored()).map((i) => [i.status, i.error_code, i.told])).toEqual(
      Array(2).fill(["pending", "payout.amount_mismatch", true]),
    );
    expect(await p.booked()).toEqual({});
    for (const i of await p.stored()) await p.settle(i.payout_id, "paid");
    expect(await p.booked()).toEqual({ "1930": -1_200, "2891": 1_200 });
  });
});

describe("at the same time", () => {
  it("two payers and the job start a batch: each payout is sent once and booked once", async () => {
    for (let round = 0; round < 3; round++) {
      const p = await setup();
      p.bank.faults.POST = ["lost"];
      // One who comes when all is paid is told that the batch is closed.
      await Promise.allSettled([
        p.start(),
        p.payouts.startPayouts(p.other, p.batchId),
        p.payouts.refreshDue(),
        p.payouts.refreshDue(),
      ]);
      expect([...p.bank.starts].sort()).toEqual((await p.stored()).map((i) => i.payout_id).sort());
      await Promise.all([p.later(1), p.payouts.refreshDue()]);
      expect((await p.stored()).map((i) => i.status)).toEqual(["paid", "paid"]);
      expect(p.bank.starts).toHaveLength(2);
      expect(await p.booked()).toEqual({ "1930": -1_200, "2891": 1_200 });
    }
  });

  it("two payers say different things while the job asks: one of them counts", async () => {
    for (let round = 0; round < 3; round++) {
      const p = await setup();
      p.bank.always = "dropped";
      await p.start();
      await p.later(PAYMENT_ATTENTION_MINUTES + 1);
      const [first, second] = await p.stored();
      await Promise.all([
        p.settle(first!.payout_id, "paid"),
        p.settle(first!.payout_id, "not_paid", p.other),
        p.later(5),
      ]);
      await p.settle(second!.payout_id, "not_paid");
      const [one, two] = await p.stored();
      expect([one!.free, two!.status]).toEqual([one!.status === "failed", "failed"]);
      expect(await p.booked()).toEqual(
        one!.status === "paid" ? { "1930": -1_000, "2891": 1_000 } : {},
      );
      expect(p.bank.starts).toEqual([]);
    }
  });
});
