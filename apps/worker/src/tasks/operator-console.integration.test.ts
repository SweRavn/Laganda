// SPDX-License-Identifier: AGPL-3.0-only
// The console's numbers (P3.26 part B): counted per club without a name, the
// state of the system in one row, each scheduled job's last run, and the
// operators' record deleted with the audit log's age. How long the money for
// running the installation lasts (D.1), and the warnings about it.
import { openCosts, refreshConsoleNumbers } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { uuidv7 } from "@laganda/shared";
import type { JobHelpers } from "graphile-worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { notificationsHandler } from "../notifications/handler.ts";
import {
  consoleNumbersTask,
  jobRunRecorder,
  registerWorker,
  schedules,
  secondsBetween,
  writeSystemStatus,
} from "./operator-console.ts";

let t: TestDatabase;
const club = uuidv7();
const person = uuidv7();
const METRICS = {
  vacuumBacklog: 0.5,
  transactionIdAge: 1000,
  statementsSlower: 0,
  statementsMorePages: 1,
};
const CRONTAB = "*/5 * * * * often:job ?max=1\n17 3 * * * daily:job ?fill=2d";

beforeAll(async () => {
  t = await createTestDatabase();
  // Without triggers: a club is never left without a manager on purpose.
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     INSERT INTO clubs (id, name, slug, country, currency, time_zone, default_locale)
     VALUES ('${club}', 'Test IF', 't-${club}', 'SE', 'SEK', 'Europe/Stockholm', 'sv');
     COMMIT`,
  );
  await t.query(
    "admin",
    "INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Anna', 'Test')",
    [person],
  );
  await t.query(
    "admin",
    `INSERT INTO club_memberships (club_id, person_id, status, membership_type)
     VALUES ($1, $2, 'active', 'active')`,
    [club, person],
  );
});
afterAll(() => t?.drop());

const status = async () => (await t.query("admin", "SELECT * FROM ops.system_status")).rows;

describe("the console's numbers", () => {
  it("counts each club, and forgets a club that is gone", async () => {
    await t.query(
      "admin",
      `INSERT INTO ops.club_stats (club_id, measured_at, members, managers, storage_bytes)
       VALUES ($1, now(), 1, 1, 1)`,
      [uuidv7()],
    );
    expect(await refreshConsoleNumbers(t.db)).toEqual({ clubs: 1 });
    const { rows } = await t.query(
      "admin",
      "SELECT club_id, members, managers, storage_bytes::int FROM ops.club_stats",
    );
    expect(rows).toEqual([{ club_id: club, members: 1, managers: 0, storage_bytes: 0 }]);
  });

  it("writes one row for the system, without billing's numbers when billing is off", async () => {
    await writeSystemStatus(t.db, METRICS, false);
    await writeSystemStatus(t.db, METRICS, false);
    expect(await status()).toMatchObject([
      {
        statements_more_pages: 1,
        clubs_without_manager: 1,
        failed_jobs: 0,
        invoices_overdue: null,
        payments_failed: null,
      },
    ]);
    await writeSystemStatus(t.db, METRICS, true);
    expect(await status()).toMatchObject([{ invoices_overdue: 0, payments_failed: 0 }]);
  });

  it("deletes what operators did when the audit log would have", async () => {
    await t.query(
      "admin",
      `INSERT INTO ops.operator_actions (operator_person_id, action, resource_type, created_at)
       VALUES ($1, 'job.dropped', 'job', now() - interval '25 months'),
              ($1, 'job.retried', 'job', now() - interval '23 months')`,
      [person],
    );
    const helpers = { logger: { info: () => undefined } } as unknown as JobHelpers;
    await consoleNumbersTask(t.db, 24)({}, helpers);
    const { rows } = await t.query("admin", "SELECT action FROM ops.operator_actions");
    expect(rows).toEqual([{ action: "job.retried" }]);
  });

  it("deletes the updates of the server after a year", async () => {
    await t.query(
      "admin",
      `INSERT INTO ops.server_updates (server, finished_at, version, result, created_at)
       SELECT 'this', at, 'v1.0.0', 'ok', at
       FROM unnest(ARRAY[now() - interval '13 months', now() - interval '11 months']) at`,
    );
    await t.query(
      "admin",
      `INSERT INTO ops.requests (version, state, finished_at, created_at)
       VALUES ('v1.0.0', 'ok', now(), now() - interval '13 months')`,
    );
    const helpers = { logger: { info: () => undefined } } as unknown as JobHelpers;
    await consoleNumbersTask(t.db, 24)({}, helpers);
    const { rows } = await t.query<{ updates: number; requests: number }>(
      "admin",
      `SELECT (SELECT count(*)::int FROM ops.server_updates) AS updates,
         (SELECT count(*)::int FROM ops.requests) AS requests`,
    );
    expect(rows).toEqual([{ updates: 1, requests: 0 }]);
  });
});

describe("what running the installation costs (D.1)", () => {
  const operator = uuidv7();
  const other = uuidv7();
  const helpers = { logger: { info: () => undefined } } as unknown as JobHelpers;
  const handler = notificationsHandler({
    channels: { email: true, push: false },
    mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
  });
  const costStatus = async () =>
    (await t.query("admin", "SELECT margin_tenths::int, limit_month::text FROM ops.cost_status"))
      .rows[0];
  const income = async () =>
    (
      await t.query(
        "admin",
        `SELECT to_char(month, 'YYYY-MM') AS month, currency, amount_minor::int AS amount
         FROM ops.cost_income ORDER BY 1, 2`,
      )
    ).rows;
  /** The warnings published since the last time, each delivered twice. */
  let seen = 0;
  const warnings = async () => {
    const { rows } = await t.query<{ payload: { warning: string }; idempotency_key: string }>(
      "admin",
      "SELECT payload, idempotency_key FROM outbox.events WHERE type = 'ops.costs.low' ORDER BY id",
    );
    const fresh = rows.slice(seen);
    seen = rows.length;
    for (const { payload, idempotency_key: idempotencyKey } of [...fresh, ...fresh]) {
      const event = { id: uuidv7(), type: "ops.costs.low", payload, idempotencyKey };
      await t.db.withSystem("test", {}, (tx) => handler.handle(event as never, tx));
    }
    return fresh.map((r) => r.payload.warning);
  };
  const night = async (month: string) => {
    await openCosts.nightly(t.db, new Date(`${month}-10T03:00:00Z`));
    return warnings();
  };
  const entry = (
    flow: string,
    kind: string,
    amount: number,
    state: string,
    repeat: number | null,
  ) =>
    t.query(
      "admin",
      `INSERT INTO ops.cost_entries (month, flow, kind, amount_minor, currency, state, repeat_minor)
       VALUES ('2027-01-01', $1, $2, $3, 'SEK', $4, $5)`,
      [flow, kind, amount, state, repeat],
    );

  beforeAll(async () => {
    await t.query(
      "admin",
      `INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Olle', 'Test'), ($2, 'Eva', 'Test')`,
      [operator, other],
    );
    await t.query(
      "admin",
      `INSERT INTO accounts (person_id, email, email_verified_at)
       VALUES ($1, 'olle@example.test', now()), ($2, 'eva@example.test', now())`,
      [operator, other],
    );
    await addOperator(t, operator, { label: "Drift", capabilities: ["billing"] });
    await addOperator(t, other, { label: "Annan", capabilities: ["maintenance"] });
  });

  it("is part of the nightly count, with billing off as well", async () => {
    await consoleNumbersTask(t.db, 24)({}, helpers);
    expect(await costStatus()).toEqual({ margin_tenths: null, limit_month: null });
    expect(await income()).toEqual([]);
    expect(await warnings()).toEqual([]);
  });

  it("warns those with `billing` once at each level, and again after the margin has been above", async () => {
    await entry("contribution", "company", 1200_00, "confirmed", null);
    await entry("cost", "servers", 100_00, "expected", 100_00);
    expect(await night("2027-02")).toEqual([]);
    expect(await costStatus()).toEqual({ margin_tenths: 100, limit_month: "2027-06-01" });
    expect(await night("2027-03")).toEqual(["first"]);
    expect(await night("2027-03")).toEqual([]);
    expect(await night("2027-04")).toEqual([]);
    expect(await night("2027-05")).toEqual(["second"]);
    expect(await night("2027-06")).toEqual([]);
    const { rows } = await t.query(
      "admin",
      `SELECT recipient_person_id, club_id, subject_type, params FROM notifications
       WHERE type = 'ops.costs.low' ORDER BY id`,
    );
    const told = (params: object) => ({
      recipient_person_id: operator,
      club_id: null,
      subject_type: "ops_costs",
      params,
    });
    expect(rows).toEqual([
      told({ monthsLeft: 9, limitMonths: 6, limitMonth: "2027-06", limitReached: false }),
      told({ monthsLeft: 7, limitMonths: 6, limitMonth: "2027-06", limitReached: false }),
    ]);

    // More money is paid in: above both, and later down to the first again.
    await entry("contribution", "gift", 500_00, "confirmed", null);
    expect(await night("2027-06")).toEqual([]);
    expect(await night("2027-07")).toEqual([]);
    expect(await night("2027-08")).toEqual(["first"]);
    // Past the second as well before the next night: one notice.
    await t.query("admin", "UPDATE ops.cost_status SET first_warned_at = NULL");
    expect(await night("2027-11")).toEqual(["second"]);
  });

  it("sums what clubs have paid per month, without VAT, and leaves months that are over", async () => {
    const [subscription, paid, credited] = [uuidv7(), uuidv7(), uuidv7()];
    // Invoices of 1 250 with 250 in VAT; the rows' own rules are the ledger's tests.
    const invoice = (id: string, n: number, extra: string) =>
      `INSERT INTO billing.invoices (id, club_id, subscription_id, number, currency, kind, status,
         subtotal_minor, vat_minor, total_minor, period_start, period_end, issued_at, credited_invoice_id)
       VALUES ('${id}', '${club}', '${subscription}', 'T-${n}', 'SEK', ${extra});`;
    const payment = (id: string, n: number, amount: number, at: string, state = "succeeded") =>
      `INSERT INTO billing.payments (club_id, invoice_id, provider, provider_reference, amount_minor,
         currency, status, recorded_at)
       VALUES ('${club}', '${id}', 'bank', 'r${n}', ${amount}, 'SEK', '${state}', '${at}');`;
    const during = "'2027-01-01', '2027-02-01'";
    const write = (sql: string) =>
      t.query("admin", `BEGIN; SET LOCAL session_replication_role = replica; ${sql} COMMIT`);
    await write(
      invoice(paid, 1, `'invoice', 'paid', 100000, 25000, 125000, ${during}, '2027-01-05', NULL`) +
        invoice(
          credited,
          2,
          `'invoice', 'paid', 100000, 25000, 125000, '2027-02-01', '2027-03-01', '2027-01-05', NULL`,
        ) +
        payment(paid, 1, 125_000, "2027-01-31T23:59:59Z") +
        payment(paid, 2, 125_000, "2027-01-20T00:00:00Z", "failed") +
        payment(credited, 3, 50_000, "2027-02-01T00:00:00Z"),
    );
    await openCosts.nightly(t.db, new Date("2027-02-10T03:00:00Z"));
    expect(await income()).toEqual([
      { month: "2027-01", currency: "SEK", amount: 100_000 },
      { month: "2027-02", currency: "SEK", amount: 40_000 },
    ]);
    // What was never paid is credited first: nothing is given back for that part.
    await write(
      invoice(
        uuidv7(),
        3,
        `'credit_note', 'paid', -60000, -15000, -75000, ${during}, '2027-02-11', '${credited}'`,
      ) +
        invoice(
          uuidv7(),
          4,
          `'credit_note', 'paid', -20000, -5000, -25000, ${during}, '2027-03-11', '${credited}'`,
        ),
    );
    await openCosts.nightly(t.db, new Date("2027-03-12T03:00:00Z"));
    expect(await income()).toEqual([
      { month: "2027-01", currency: "SEK", amount: 100_000 },
      { month: "2027-02", currency: "SEK", amount: 40_000 },
      { month: "2027-03", currency: "SEK", amount: -20_000 },
    ]);
    // A month that is over is not summed again.
    await write(payment(paid, 4, 1000, "2027-02-20T00:00:00Z"));
    await openCosts.nightly(t.db, new Date("2027-03-13T03:00:00Z"));
    expect((await income())[1]).toMatchObject({ amount: 40_000 });
  });
});

describe("the scheduled jobs", () => {
  it("knows how often each runs", () => {
    expect([...schedules(CRONTAB)]).toEqual([
      ["often:job", "*/5 * * * *"],
      ["daily:job", "17 3 * * *"],
    ]);
    expect(
      ["* * * * *", "*/5 * * * *", "7 * * * *", "17 3 * * *", "29 3 2 1 *"].map(secondsBetween),
    ).toEqual([60, 300, 3600, 86_400, 366 * 86_400]);
  });

  it("records the last run, counts failures in a row, and forgets a job that is gone", async () => {
    await registerWorker(t.db, "1.2.3", "* * * * * old:job");
    await registerWorker(t.db, "1.2.3", CRONTAB);
    const errors: unknown[] = [];
    const record = jobRunRecorder(t.db, CRONTAB, (e) => errors.push(e));
    await record("daily:job", false, 12.4);
    await record("daily:job", false, 12.4);
    await record("often:job", true, 5);
    await record("noop", true, 5);
    const { rows } = await t.query(
      "admin",
      `SELECT task, last_ok, last_ms, failures, last_success_at IS NOT NULL AS succeeded
       FROM ops.job_runs ORDER BY task`,
    );
    expect(errors).toEqual([]);
    expect(rows).toEqual([
      { task: "daily:job", last_ok: false, last_ms: 12, failures: 2, succeeded: false },
      { task: "often:job", last_ok: true, last_ms: 5, failures: 0, succeeded: true },
    ]);
    await record("daily:job", true, 3);
    const { rows: after } = await t.query(
      "admin",
      "SELECT last_ok, failures FROM ops.job_runs WHERE task = 'daily:job'",
    );
    expect(after).toEqual([{ last_ok: true, failures: 0 }]);
  });
});

describe("a function of the installation, turned on or off (P3.46)", () => {
  it("is told to the other operators with `features`, once", async () => {
    const [chose, told, without] = [uuidv7(), uuidv7(), uuidv7()];
    for (const id of [chose, told, without]) {
      await t.query(
        "admin",
        "INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Test', 'Test')",
        [id],
      );
      await t.query(
        "admin",
        "INSERT INTO accounts (person_id, email, email_verified_at) VALUES ($1, $2, now())",
        [id, `${id}@example.test`],
      );
      await addOperator(t, id, { capabilities: [id === without ? "maintenance" : "features"] });
    }
    await t.query(
      "admin",
      `INSERT INTO ops.installation_features (feature, choice, changed_by_person_id)
       VALUES ('forum', 'on', $1)`,
      [chose],
    );
    const handler = notificationsHandler({
      channels: { email: true, push: false },
      mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
    });
    const event = {
      id: uuidv7(),
      type: "ops.feature.changed",
      payload: { feature: "forum", on: true },
      idempotencyKey: "one",
    };
    for (let i = 0; i < 2; i += 1) {
      await t.db.withSystem("test", {}, (tx) => handler.handle(event as never, tx));
    }
    const { rows } = await t.query(
      "admin",
      `SELECT recipient_person_id, club_id, subject_type, params FROM notifications
       WHERE type = 'ops.feature.changed'`,
    );
    expect(rows).toEqual([
      {
        recipient_person_id: told,
        club_id: null,
        subject_type: "ops_features",
        params: { feature: "forum", featureOn: true },
      },
    ]);
  });
});

describe("somebody asks to start a club (ADR 0018)", () => {
  it("is told to the operators with `clubs` once, but for the one who asks, while it waits", async () => {
    const [asks, told, without] = [uuidv7(), uuidv7(), uuidv7()];
    for (const id of [asks, told, without]) {
      await t.query(
        "admin",
        "INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Test', 'Test')",
        [id],
      );
      await t.query(
        "admin",
        "INSERT INTO accounts (person_id, email, email_verified_at) VALUES ($1, $2, now())",
        [id, `${id}@example.test`],
      );
      await addOperator(t, id, { capabilities: [id === without ? "maintenance" : "clubs"] });
    }
    const requests = { pending: uuidv7(), rejected: uuidv7() };
    for (const [status, id] of Object.entries(requests)) {
      await t.query(
        "admin",
        `INSERT INTO club_creation_requests (id, requested_by_person_id, status, name, slug, country)
         VALUES ($1, $2, $3, 'Ny klubb', $4, 'SE')`,
        [id, asks, status, `ny-${id.slice(-8)}`],
      );
    }
    const handler = notificationsHandler({
      channels: { email: true, push: false },
      mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
    });
    for (const requestId of [requests.pending, requests.pending, requests.rejected]) {
      const event = {
        id: uuidv7(),
        type: "club_creation_request.created",
        payload: { requestId },
        idempotencyKey: requestId,
      };
      await t.db.withSystem("test", {}, (tx) => handler.handle(event as never, tx));
    }
    const { rows } = await t.query(
      "admin",
      `SELECT recipient_person_id, club_id, subject_type, subject_id, params FROM notifications
       WHERE type = 'ops.club.requested' AND recipient_person_id = ANY ($1)`,
      [[asks, told, without]],
    );
    expect(rows).toEqual([
      {
        recipient_person_id: told,
        club_id: null,
        subject_type: "ops_club_requests",
        subject_id: null,
        params: {},
      },
    ]);
  });
});
