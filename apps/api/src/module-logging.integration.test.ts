// SPDX-License-Identifier: AGPL-3.0-only
// The modules' warnings come out of the running API (issue 59): through the
// real module wiring, a posting that could not be made and a plugin that
// failed are logged, with IDs and codes only.

import { localDate, uuidv7, z } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { PluginsService } from "./modules/plugins/index.ts";
import { useConcurrencyTest } from "./testing/concurrency.ts";
import {
  approve,
  buyoutSeason,
  claimPurchase,
  type MoneyClub,
  moneyClub,
  payRequest,
} from "./testing/money.ts";

const c = useConcurrencyTest();
const BASE = ["level", "time", "service", "msg", "requestId", "traceId", "spanId"];
const UUID = /^[0-9a-f-]{36}$/;

/** The only line with this text: its fields beside the logger's own. */
function line(text: string): Record<string, unknown> {
  const lines = c.app.logs.filter((l) => l.msg === text);
  expect(lines, text).toHaveLength(1);
  return Object.fromEntries(Object.entries(lines[0]!).filter(([key]) => !BASE.includes(key)));
}
/** A club whose books have no accounts for what the modules post. */
async function unmappedClub(): Promise<MoneyClub> {
  const x = await moneyClub(c);
  await c.t.query(
    "admin",
    "UPDATE accounting_settings SET posting_rules = '{}'::jsonb WHERE club_id = $1",
    [x.club.id],
  );
  return x;
}

describe("the modules' warnings", () => {
  it("say what was not posted, by its ID", async () => {
    const x = await unmappedClub();
    const notPosted = {
      sourceId: expect.stringMatching(UUID) as string,
      code: "posting_role_unmapped",
    };

    // Expenses and payouts: a claim approved, and paid by hand.
    const claimId = await claimPurchase(c, x, x.keeper.id);
    await approve(c, x, claimId, x.treasurer.id);
    expect(line("claim not posted")).toEqual({ claimId, code: "posting_role_unmapped" });
    const paid = await c.api(x.treasurer.id, "POST", `${x.url}/expense-claims/${claimId}/paid`, {
      body: { paidOn: localDate(new Date(), "Europe/Stockholm"), note: "Kontant" },
      mfa: true,
    });
    expect(paid.statusCode, paid.body).toBeLessThan(300);
    expect(line("claims' payment not posted")).toEqual({
      ...notPosted,
      source: "expense_claim_payment",
    });

    // Payments: an event's fee; and a duty bought out, which books its own.
    const fee = uuidv7();
    await c.t.query(
      "admin",
      `INSERT INTO payment_requests (id, club_id, purpose, resource_id, person_id,
         payer_person_id, amount_minor, currency, description)
       VALUES ($1, $2, 'event_registration', $3, $4, $5, 15000, 'SEK', 'Höstcupen')`,
      [fee, x.club.id, uuidv7(), x.child.id, x.parent.id],
    );
    const paymentId = await payRequest(c, x, x.parent.id, fee);
    expect(line("payment not posted")).toEqual({
      ...notPosted,
      source: "payment",
      sourceId: paymentId,
    });
    const seasonId = await buyoutSeason(c, x, { priceMinor: 30_000 });
    const bought = await c.api(x.parent.id, "POST", `${x.url}/duty-buyouts`, {
      body: {
        groupId: x.groupId,
        seasonId,
        countsForPersonId: x.child.id,
        shares: 1,
        amountMinor: 30_000,
      },
    });
    expect(bought.statusCode, bought.body).toBe(201);
    await payRequest(
      c,
      x,
      x.parent.id,
      bought.json<{ paymentRequestId: string }>().paymentRequestId,
    );
    expect(line("duty buy-out not posted")).toEqual({ ...notPosted, source: "duty_buyout" });
    // The names and the texts stay in the database.
    const warnings = JSON.stringify(c.app.logs.filter((l) => l.level === "warn"));
    for (const text of [x.keeper.givenName, x.parent.familyName, "Höstcupen", "Kontant"]) {
      expect(warnings).not.toContain(text);
    }
  });

  it("say which plugin failed for which club, never what it said", async () => {
    const x = await moneyClub(c, { books: null });
    const pluginId = "dev.laganda.fake-payments";
    const result = await c.app.app
      .get(PluginsService, { strict: false })
      .run(
        { ...x.club.ctx },
        pluginId,
        () => Promise.reject(new Error("no answer about Anna Andersson")),
        z.object({}),
      );
    expect(result.ok).toBe(false);
    expect(line("plugin call failed")).toMatchObject({ pluginId, clubId: x.club.id });
    expect(c.app.rawLogs()).not.toContain("Anna Andersson");
  });
});
