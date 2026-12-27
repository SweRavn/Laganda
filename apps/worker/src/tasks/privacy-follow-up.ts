// SPDX-License-Identifier: AGPL-3.0-only
// The hourly job of assessments and personal data breaches (P3.31 parts B and
// C, ADR 0091, docs/gdpr.md):
// - a breach whose 72 hours end within a day, once, and one past them, then
//   again every three days, while nothing is decided about the authority;
// - a club that had a sensitive function on before assessments existed is
//   asked to write, once for all of them;
// - closed breaches are deleted five years later, and assessments five years
//   after a newer decision replaced them.
// It finds the clubs with something to do through partial indexes, so clubs
// without any cost nothing. Events carry IDs only.

import { type Database, outbox, sql } from "@laganda/db";
import {
  ASSESSMENT_RETENTION_YEARS,
  BREACH_REMINDER_HOURS,
  BREACH_RETENTION_YEARS,
} from "@laganda/shared";
import type { Task } from "graphile-worker";

const JOB = "privacy:follow_up";
/** Clubs handled in one run; the rest an hour later. */
const CLUBS_PER_RUN = 1000;
const ROWS_PER_CLUB = 200;
const LATE_AGAIN_DAYS = 3;

/** The condition of each kind of work, as its partial index has it. */
const RUNS = sql`state = 'open' AND authority_status = 'undecided'`;
const SOON = sql`${RUNS} AND reminded_at IS NULL AND due_at >= now()
  AND due_at < now() + make_interval(hours => ${BREACH_REMINDER_HOURS})`;
const LATE = sql`${RUNS} AND due_at < now()
  AND (late_told_at IS NULL OR late_told_at < now() - make_interval(days => ${LATE_AGAIN_DAYS}))`;
const OLD_BREACH = sql`state = 'closed'
  AND closed_at < now() - make_interval(years => ${BREACH_RETENTION_YEARS})`;
const ASKED = sql`state = 'asked' AND told_at IS NULL`;
/**
 * A newer decision has stood for five years. Newer by when it was decided, as
 * the API reads them: one that waited can be decided after a higher version.
 */
const REPLACED = sql`a.state = 'decided'
  AND a.decided_at < now() - make_interval(years => ${ASSESSMENT_RETENTION_YEARS})
  AND EXISTS (SELECT 1 FROM public.privacy_assessments n
    WHERE n.club_id = a.club_id AND n.function_key = a.function_key AND n.state = 'decided'
      AND (n.decided_at, n.version) > (a.decided_at, a.version)
      AND n.decided_at < now() - make_interval(years => ${ASSESSMENT_RETENTION_YEARS}))`;

export interface PrivacyFollowUpRun {
  reminded: number;
  late: number;
  asked: number;
  deletedBreaches: number;
  deletedAssessments: number;
}

export async function runPrivacyFollowUp(db: Database): Promise<PrivacyFollowUpRun> {
  const run = { reminded: 0, late: 0, asked: 0, deletedBreaches: 0, deletedAssessments: 0 };
  const { rows: clubs } = await db.withSystem(JOB, {}, (tx) =>
    tx.execute<{ club_id: string }>(sql`
      SELECT club_id FROM public.privacy_breaches WHERE ${SOON}
      UNION SELECT club_id FROM public.privacy_breaches WHERE ${LATE}
      UNION SELECT club_id FROM public.privacy_breaches WHERE ${OLD_BREACH}
      UNION SELECT club_id FROM public.privacy_assessments WHERE ${ASKED}
      UNION SELECT a.club_id FROM public.privacy_assessments a WHERE ${REPLACED}
      LIMIT ${CLUBS_PER_RUN}`),
  );
  for (const { club_id: clubId } of clubs) {
    await db.withSystem(JOB, { clubId }, async (tx) => {
      const pick = (what: typeof SOON) => sql`club_id = ${clubId}::uuid AND id IN (
        SELECT id FROM public.privacy_breaches WHERE club_id = ${clubId}::uuid AND ${what}
        LIMIT ${ROWS_PER_CLUB} FOR UPDATE SKIP LOCKED)`;
      const soon = await tx.execute<{ id: string }>(sql`
        UPDATE public.privacy_breaches SET reminded_at = now() WHERE ${pick(SOON)} RETURNING id`);
      const late = await tx.execute<{ id: string }>(sql`
        UPDATE public.privacy_breaches SET late_told_at = now() WHERE ${pick(LATE)} RETURNING id`);
      const old = await tx.execute(sql`
        DELETE FROM public.privacy_breaches WHERE ${pick(OLD_BREACH)}`);
      const asked = await tx.execute<{ id: string }>(sql`
        UPDATE public.privacy_assessments SET told_at = now()
        WHERE club_id = ${clubId}::uuid AND ${ASKED} RETURNING id`);
      const replaced = await tx.execute(sql`
        DELETE FROM public.privacy_assessments a WHERE a.club_id = ${clubId}::uuid AND ${REPLACED}`);
      for (const { id: breachId } of soon.rows) {
        await outbox.publish(tx, "privacy_breach.due_soon", { clubId, breachId });
      }
      for (const { id: breachId } of late.rows) {
        await outbox.publish(tx, "privacy_breach.overdue", { clubId, breachId });
      }
      // The page lists them all: one notice for the club.
      if (asked.rows[0]) {
        const assessmentId = asked.rows[0].id;
        await outbox.publish(tx, "privacy_assessment.asked", { clubId, assessmentId });
        run.asked += 1;
      }
      run.reminded += soon.rows.length;
      run.late += late.rows.length;
      run.deletedBreaches += old.rowCount ?? 0;
      run.deletedAssessments += replaced.rowCount ?? 0;
    });
  }
  return run;
}

export function privacyFollowUpTask(db: Database): Task {
  return async (_payload, helpers) => {
    const run = await runPrivacyFollowUp(db);
    if (Object.values(run).some((n) => n > 0)) {
      helpers.logger.info("assessments and breaches followed up", { ...run });
    }
  };
}
