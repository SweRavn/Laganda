// SPDX-License-Identifier: AGPL-3.0-only
// money_flow:announce (D.2): a board is told once, 30 days before the
// members see the page, and only when there is a finished year to show, a
// function for money in use and somebody to tell; never while the club shows
// it to its board only.

import { outbox } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { addDays, localDate, MONEY_FLOW_NOTICE_DAYS, uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { notificationsHandler } from "../notifications/handler.ts";
import { announceMoneyFlow } from "./money-flow.ts";

let t: TestDatabase;
const today = localDate(new Date(), "Europe/Stockholm");
const LAST = Number(today.slice(0, 4)) - 1;
/** In January the year before is not shown yet. */
const SHOWN = today.slice(5) < "02-01" ? LAST - 1 : LAST;
let person: string;
let decider: string;

async function admin<T extends Record<string, unknown>>(statement: string, params: unknown[] = []) {
  return (await t.query<T>("admin", statement, params)).rows;
}

async function club(role = "treasurer", since = `${SHOWN}-01-01`): Promise<string> {
  const id = uuidv7();
  const c = await t.connect("admin");
  try {
    await c.query("BEGIN");
    await c.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency, created_at)
       VALUES ($1, 'Exempel', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK', $3)`,
      [id, `money-${id.slice(-12)}`, since],
    );
    for (const r of new Set(["club_manager", role])) {
      await c.query(
        "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, $3)",
        [id, person, r],
      );
    }
    await c.query("COMMIT");
  } finally {
    await c.end();
  }
  return id;
}
const claim = (clubId: string, paidOn: string) =>
  admin(
    `INSERT INTO expense_claims (club_id, kind, claimant_person_id, amount_minor, currency, status,
       decided_at, decided_by_person_id, paid_on, explanation)
     VALUES ($1, 'purchase', $2, 100, 'SEK', 'paid', $3::date, $4, $3, 'x')`,
    [clubId, person, paidOn, decider],
  );
const invoice = (clubId: string) =>
  admin(
    `INSERT INTO fee_invoices (club_id, kind, number, payer_person_id, issue_date, due_date,
       currency, total_minor, status)
     VALUES ($1, 'invoice', 1, $2, '${SHOWN}-02-20', '${SHOWN}-03-20', 'SEK', 100, 'open')`,
    [clubId, person],
  );
const visibleFrom = async (clubId: string) =>
  (
    await admin<{ visible_from: string | null }>(
      "SELECT visible_from::text FROM money_flow_settings WHERE club_id = $1",
      [clubId],
    )
  )[0]?.visible_from ?? null;
const events = async () =>
  (
    await admin<{ payload: { clubId: string } }>(
      "SELECT payload FROM outbox.events WHERE type = 'money_flow.announced' ORDER BY id",
    )
  ).map((r) => r.payload.clubId);

beforeAll(async () => {
  t = await createTestDatabase();
  person = uuidv7();
  decider = uuidv7();
  await admin(
    "INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Test', 'Person'), ($2, 'Test', 'Decider')",
    [person, decider],
  );
  await admin(
    "INSERT INTO accounts (person_id, email, email_verified_at) VALUES ($1, 'board@example.test', now())",
    [person],
  );
});
afterAll(async () => {
  await t?.drop();
});

describe("money_flow:announce", () => {
  it("tells the clubs with a finished year to show, once, and starts their 30 days then", async () => {
    const claims = await club();
    await claim(claims, `${SHOWN}-05-05`);
    const books = await club();
    await admin(
      `INSERT INTO accounting_fiscal_years (club_id, starts_on, ends_on, currency, method, status, closed_at)
       VALUES ($1, '${LAST}-01-01', '${LAST}-12-31', 'SEK', 'cash', 'closed', now())`,
      [books],
    );
    const chosen = await club();
    await invoice(chosen);
    await admin("INSERT INTO money_flow_settings (club_id, sharing) VALUES ($1, 'hours')", [
      chosen,
    ]);

    const quiet = {
      "nothing yet": await club(),
      "only this year": await club(),
      "only fees, no function for the club's money": await club(),
      "an open year in the books": await club(),
      "came this year": await club("treasurer", today),
      "nobody reads the budget": await club("club_manager"),
      "for the board only": await club(),
    };
    await claim(quiet["only this year"], today);
    await invoice(quiet["only fees, no function for the club's money"]);
    await claim(quiet["an open year in the books"], `${SHOWN}-05-05`);
    await admin(
      `INSERT INTO accounting_fiscal_years (club_id, starts_on, ends_on, currency, method)
       VALUES ($1, '${SHOWN}-01-01', '${SHOWN}-12-31', 'SEK', 'cash')`,
      [quiet["an open year in the books"]],
    );
    await claim(quiet["came this year"], `${SHOWN}-05-05`);
    await claim(quiet["nobody reads the budget"], `${SHOWN}-05-05`);
    await claim(quiet["for the board only"], `${SHOWN}-05-05`);
    await admin("INSERT INTO money_flow_settings (club_id, audience) VALUES ($1, 'board')", [
      quiet["for the board only"],
    ]);

    expect(await announceMoneyFlow(t.db)).toBe(3);
    const told = [claims, books, chosen];
    expect((await events()).sort()).toEqual([...told].sort());
    for (const id of told) {
      expect(await visibleFrom(id)).toBe(addDays(today, MONEY_FLOW_NOTICE_DAYS));
    }
    for (const [why, id] of Object.entries(quiet)) expect(await visibleFrom(id), why).toBeNull();
    expect(
      await admin("SELECT 1 FROM audit.events WHERE action = 'money_flow.announced'"),
    ).toHaveLength(3);

    // A notice each, with the date, to whoever reads the club's budget.
    const published = await admin<{ id: string }>(
      "SELECT id::text FROM outbox.events WHERE type = 'money_flow.announced'",
    );
    for (const event of published) {
      await outbox.dispatch(t.db, event.id, [
        notificationsHandler({
          channels: { email: false, push: false },
          mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
        }),
      ]);
    }
    const notices = await admin<{ club_id: string; recipient_person_id: string; params: object }>(
      `SELECT club_id, recipient_person_id, params FROM notifications
       WHERE type = 'money_flow.opening' AND category = 'club_admin'`,
    );
    expect(notices.map((n) => n.club_id).sort()).toEqual([...told].sort());
    expect(notices[0]).toMatchObject({
      recipient_person_id: person,
      params: { date: `${addDays(today, MONEY_FLOW_NOTICE_DAYS)}T12:00:00Z` },
    });

    expect(await announceMoneyFlow(t.db)).toBe(0);
    // Opened for the members later: the 30 days begin then.
    await admin("UPDATE money_flow_settings SET audience = 'members' WHERE club_id = $1", [
      quiet["for the board only"],
    ]);
    expect(await announceMoneyFlow(t.db)).toBe(1);
    expect(await events()).toHaveLength(4);
  });
});
