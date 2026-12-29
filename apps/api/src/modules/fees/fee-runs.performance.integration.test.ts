// SPDX-License-Identifier: AGPL-3.0-only
// The budget of a large fee run (P3.10 part B, docs/performance.md): the
// load scenario's club of 10,000 members in 40 teams, charged a membership
// and a training fee, computed, confirmed and written within a minute,
// through the same code as the job. Every payer gets one invoice. The club has
// a limit for attendance, so the check before invoicing (P3.40) is in the time.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { afterAll, beforeAll, expect, it } from "vitest";

import { loadDemoData } from "../../seed/demodata.ts";
import { seed } from "../../seed/runner.ts";
import { SeedClock } from "../../seed/time.ts";
import { actor } from "../../testing/builders.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { FeeRunsService } from "./fee-runs.service.ts";

let t: TestDatabase;
let s: CoreServices;

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  await seed(
    {
      db: t.db,
      services: s,
      clock: new SeedClock(),
      addPlatformOperator: () => Promise.resolve(),
      admin: async (sql) => {
        await t.query("admin", sql);
      },
      billingEnabled: false,
    },
    { scenario: "load", size: 1, data: loadDemoData() },
  );
}, 300_000);
afterAll(async () => {
  await t?.drop();
});

it("computes and sends the invoices of 10,000 members in under a minute", async () => {
  const { rows } = await t.query<{ club: string; treasurer: string; plans: string[] }>(
    "admin",
    `SELECT c.id AS club,
       (SELECT person_id FROM club_role_assignments WHERE club_id = c.id AND role = 'treasurer') AS treasurer,
       (SELECT array_agg(id::text) FROM fee_plans WHERE club_id = c.id) AS plans
     FROM clubs c WHERE c.slug = 'load-large'`,
  );
  const { club, treasurer, plans } = rows[0]!;
  const ctx = { ...actor(treasurer), clubId: club };
  await t.query(
    "admin",
    `INSERT INTO fee_settings (club_id, attendance_limit_percent) VALUES ($1, 50)
     ON CONFLICT (club_id) DO UPDATE SET attendance_limit_percent = 50`,
    [club],
  );
  // Ten sessions of every team in the last ten weeks, with 100,000 marks; every
  // tenth person missed most of them. Without triggers: the history is not read.
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     UPDATE group_memberships SET valid_from = now() - interval '1 year' WHERE club_id = '${club}';
     CREATE TEMP TABLE held ON COMMIT DROP AS
       SELECT uuidv7() AS id, g.id AS group_id, k, now() - make_interval(days => 7 * k) AS starts_at
       FROM groups g, generate_series(1, 10) k WHERE g.club_id = '${club}' AND g.kind = 'team';
     INSERT INTO activities (id, club_id, kind, title, starts_at, ends_at, created_by_person_id)
       SELECT id, '${club}', 'training', 'Träning', starts_at, starts_at + interval '1 hour', '${treasurer}'
       FROM held;
     INSERT INTO schedule_entries (club_id, activity_id, group_id, kind, title, status, starts_at,
         ends_at, all_day, changed_at)
       SELECT '${club}', id, group_id, 'training', 'Träning', 'scheduled', starts_at,
         starts_at + interval '1 hour', false, now() FROM held;
     INSERT INTO attendance_records (club_id, activity_id, person_id, status, role, recorded_by_person_id)
       SELECT '${club}', h.id, gm.person_id,
         CASE WHEN abs(hashtext(gm.person_id::text)) % 10 = 0 AND h.k > 3 THEN 'absent' ELSE 'present' END,
         'participant', '${treasurer}'
       FROM held h JOIN group_memberships gm ON gm.group_id = h.group_id;
     COMMIT; ANALYZE attendance_records; ANALYZE schedule_entries; ANALYZE group_memberships`,
  );
  const runs = new FeeRunsService(t.db, s.fees, s.feeCheck);

  let started = Date.now();
  const { id } = await runs.create(ctx, {
    name: "Årets avgifter",
    planIds: plans,
    onDate: new Date().toISOString().slice(0, 10),
  });
  await runs.runJob(club, id, true);
  const previewMs = Date.now() - started;
  const shown = await runs.run(ctx, id);
  expect(shown.status).toBe("previewed");
  // The adults pay for themselves; the children have nobody here.
  expect(shown.invoiceCount).toBeGreaterThan(7_000);
  const { rows: checked } = await t.query<{ below: number }>(
    "admin",
    "SELECT count(*)::int AS below FROM fee_run_people WHERE run_id = $1",
    [id],
  );
  expect(checked[0]!.below).toBeGreaterThan(500);

  started = Date.now();
  await runs.confirm(ctx, id);
  await runs.runJob(club, id, true);
  const sendMs = Date.now() - started;
  const done = await runs.run(ctx, id);
  expect(done).toMatchObject({ status: "confirmed", progress: shown.invoiceCount });
  const { rows: invoices } = await t.query<{ n: number; payers: number; total: string }>(
    "admin",
    `SELECT count(*)::int AS n, count(DISTINCT payer_person_id)::int AS payers,
       sum(total_minor)::text AS total FROM fee_invoices WHERE run_id = $1`,
    [id],
  );
  expect(invoices[0]).toEqual({
    n: shown.invoiceCount,
    payers: shown.invoiceCount,
    total: String(shown.totalMinor),
  });
  const summary = `${shown.invoiceCount} invoices, ${checked[0]!.below} below the limit, ${shown.notChecked} not checked: ${previewMs} ms to compute, ${sendMs} ms to write`;
  if (process.env.FEE_RUN_TIMES) process.stdout.write(`${summary}\n`);
  expect(previewMs + sendMs, summary).toBeLessThan(60_000);
}, 300_000);
