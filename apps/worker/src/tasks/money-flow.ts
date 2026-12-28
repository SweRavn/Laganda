// SPDX-License-Identifier: AGPL-3.0-only
// Where the money goes (D.2, ADR 0083 decision 2), once a day: the board
// sees the page 30 days before the members first do. The 30 days begin the
// day the board is told, not the day the club or this version came: a club
// is told when it has a finished year to show and somebody who reads its
// budget, once, and not while it shows the page to its board only. IDs only
// in logs and events.

import { audit, type Database, outbox, sql } from "@laganda/db";
import { MONEY_FLOW_NOTICE_DAYS, MONEY_FLOW_WAIT_MONTHS, MONEY_FLOW_YEARS } from "@laganda/shared";
import type { Task } from "graphile-worker";

import { clubHolders } from "../holders.ts";

const JOB = "money_flow:announce";
const BATCH = 500;

/** Tells the boards whose members are next to see the page. Returns their number. */
export async function announceMoneyFlow(db: Database): Promise<number> {
  let told = 0;
  for (let after: string | null = null; ;) {
    const { rows }: { rows: { id: string }[] } = await db.withSystem(JOB, {}, (tx) =>
      tx.execute<{ id: string }>(sql`
        SELECT c.id FROM public.clubs c
        LEFT JOIN public.money_flow_settings s ON s.club_id = c.id
        WHERE c.status = 'active' AND s.visible_from IS NULL AND s.audience IS DISTINCT FROM 'board'
          AND (${after}::uuid IS NULL OR c.id > ${after}::uuid)
        ORDER BY c.id LIMIT ${BATCH}`),
    );
    for (const { id } of rows) told += await announceTo(db, id);
    if (rows.length < BATCH) return told;
    after = rows.at(-1)!.id;
  }
}

function announceTo(db: Database, clubId: string): Promise<number> {
  return db.withSystem(JOB, { clubId }, async (tx) => {
    // The same years as the page offers (money-years.ts in the API): a closed
    // fiscal year that has ended, or a calendar year a month after it ended,
    // outside the fiscal years and with money in it. The last only in a club
    // that uses the functions for its money: the page belongs to them, and
    // the worker does not know the club's plan. In this order: most clubs
    // without a day are new ones, and for them the first question is enough.
    const { rows } = await tx.execute<{ visible_from: string }>(sql`
      WITH c AS (
        SELECT c.id, c.time_zone, (now() AT TIME ZONE c.time_zone)::date AS today,
          extract(year FROM c.created_at AT TIME ZONE c.time_zone)::int AS first_year,
          extract(year FROM (now() AT TIME ZONE c.time_zone)::date
            - make_interval(months => ${MONEY_FLOW_WAIT_MONTHS}::int))::int - 1 AS last_year
        FROM public.clubs c WHERE c.id = ${clubId}::uuid)
      INSERT INTO public.money_flow_settings AS s (club_id, visible_from)
      SELECT c.id, c.today + ${MONEY_FLOW_NOTICE_DAYS}::int FROM c
      WHERE CASE WHEN EXISTS (
          SELECT 1 FROM public.accounting_fiscal_years y
          WHERE y.club_id = c.id AND y.status <> 'open' AND y.ends_on < c.today)
        OR CASE WHEN c.first_year <= c.last_year THEN (EXISTS (SELECT 1 FROM public.budgets b WHERE b.club_id = c.id)
            OR EXISTS (SELECT 1 FROM public.cash_desks d WHERE d.club_id = c.id)
            OR EXISTS (SELECT 1 FROM public.expense_claims e WHERE e.club_id = c.id)
            OR EXISTS (SELECT 1 FROM public.money_flow_settings m WHERE m.club_id = c.id))
          AND EXISTS (
            SELECT 1 FROM generate_series(
              greatest(c.first_year, extract(year FROM c.today)::int - ${MONEY_FLOW_YEARS}::int),
              c.last_year
            ) AS n
            CROSS JOIN LATERAL (SELECT make_date(n, 1, 1) AS starts, make_date(n, 12, 31) AS ends) y
            WHERE NOT EXISTS (
                SELECT 1 FROM public.accounting_fiscal_years f
                WHERE f.club_id = c.id AND f.starts_on <= y.ends AND f.ends_on >= y.starts)
              AND (EXISTS (SELECT 1 FROM public.fee_invoices i
                  WHERE i.club_id = c.id AND i.issue_date BETWEEN y.starts AND y.ends)
                OR EXISTS (SELECT 1 FROM public.expense_claims e
                  WHERE e.club_id = c.id AND e.paid_on BETWEEN y.starts AND y.ends)
                OR EXISTS (SELECT 1 FROM public.cash_desks d
                  JOIN public.cash_desk_entries e ON e.club_id = d.club_id AND e.desk_id = d.id
                  WHERE d.club_id = c.id AND e.entry_date BETWEEN y.starts AND y.ends)))
          ELSE false END
        THEN EXISTS (${clubHolders(clubId, "club.budget.read")}) ELSE false END
      ON CONFLICT (club_id) DO UPDATE SET visible_from = EXCLUDED.visible_from
        WHERE s.visible_from IS NULL AND s.audience = 'members'
      RETURNING visible_from::text`);
    if (rows.length === 0) return 0;
    await audit.record(tx, {
      action: "money_flow.announced",
      resourceType: "club",
      resourceId: clubId,
    });
    await outbox.publish(tx, "money_flow.announced", { clubId });
    return 1;
  });
}

export function announceMoneyFlowTask(db: Database): Task {
  return async (_payload, helpers) => {
    const told = await announceMoneyFlow(db);
    helpers.logger.info("boards told where the money goes", { told });
  };
}
