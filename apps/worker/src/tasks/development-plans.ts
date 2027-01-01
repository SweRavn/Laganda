// SPDX-License-Identifier: AGPL-3.0-only
// Plans for one person's development (P3.41, ADR 0103):
// - development_plans:new_leaders (enqueued when a membership or a role
//   changes, once per club and a moment later): publishes
//   `development_plan.new_leader` for every plan with a team that somebody
//   new leads.
// - development_plans:followup_days (daily, in the morning): publishes
//   `development_plan.followup_day` for every plan whose next follow-up is
//   today (part C), and forgets the days that have passed.
// - development_plans:clean_up (daily): what the retention periods end
//   (docs/gdpr.md); those who have turned 13 are asked for a yes of their own,
//   and those who have turned 18 are told that their guardians have left; and new leaders in every club, for what no event told.
import { type Database, outbox, type OutboxHandler, sql } from "@laganda/db";
import { z } from "@laganda/shared";
import type { Task } from "graphile-worker";

const NEW_LEADERS = "development_plans:new_leaders";
const CLEAN_UP = "development_plans:clean_up";
const FOLLOWUP_DAYS = "development_plans:followup_days";
/** Many changes at once (an import) are one look. */
const WAIT_SECONDS = 20;

/** Each new leader is told of once, by app.new_development_plan_leaders(). */
export const publishNewPlanLeaders = (db: Database, clubId: string | null): Promise<number> =>
  db.withSystem(clubId ? NEW_LEADERS : CLEAN_UP, {}, async (tx) => {
    const { rows } = await tx.execute<{ plan_id: string; club_id: string }>(
      sql`SELECT plan_id, club_id FROM app.new_development_plan_leaders(${clubId}::uuid)`,
    );
    for (const { plan_id: planId, club_id } of rows) {
      await outbox.publish(tx, "development_plan.new_leader", { clubId: club_id, planId });
    }
    return rows.length;
  });

/** Those who have turned 13 since a guardian said yes, once. */
export const askTheThirteen = (db: Database): Promise<number> =>
  db.withSystem(CLEAN_UP, {}, async (tx) => {
    const { rows } = await tx.execute<{ plan_id: string; club_id: string }>(
      sql`SELECT plan_id, club_id FROM app.development_plans_to_ask()`,
    );
    for (const { plan_id: planId, club_id: clubId } of rows) {
      await outbox.publish(tx, "development_plan.waiting", { clubId, planId });
    }
    return rows.length;
  });

/** Those who have turned 18, once: their guardians read it no longer. */
export const tellTheAdults = (db: Database): Promise<number> =>
  db.withSystem(CLEAN_UP, {}, async (tx) => {
    const { rows } = await tx.execute<{ plan_id: string; club_id: string }>(
      sql`SELECT plan_id, club_id FROM app.development_plans_of_adults()`,
    );
    for (const { plan_id: planId, club_id: clubId } of rows) {
      await outbox.publish(tx, "development_plan.adult", { clubId, planId });
    }
    return rows.length;
  });

export const cleanUpDevelopmentPlans = (db: Database): Promise<number> =>
  db.withSystem(CLEAN_UP, {}, async (tx) => {
    const { rows } = await tx.execute<{ n: number }>(
      sql`SELECT app.clean_up_development_plans() AS n`,
    );
    return rows[0]!.n;
  });

/**
 * The plans with a follow-up today, where the club is. `tell` is whether the
 * function is on: without it the passed days still go, and nobody is told
 * anything. Run twice, it tells once (the notice's dedupe key).
 */
export const publishFollowupDays = (db: Database, tell: boolean): Promise<number> =>
  db.withSystem(FOLLOWUP_DAYS, {}, async (tx) => {
    const { rows } = await tx.execute<{ plan_id: string; club_id: string; day: string }>(
      sql`SELECT plan_id, club_id, followup_day::text AS day FROM app.development_followups_due()`,
    );
    if (!tell) return 0;
    for (const { plan_id: planId, club_id: clubId, day } of rows) {
      await outbox.publish(tx, "development_plan.followup_day", { clubId, planId, day });
    }
    return rows.length;
  });

const ClubPayload = z.object({ clubId: z.uuid() });

export function newPlanLeadersTask(db: Database): Task {
  return async (payload, helpers) => {
    const { clubId } = ClubPayload.parse(payload);
    const told = await publishNewPlanLeaders(db, clubId);
    if (told > 0) helpers.logger.info("new leaders of development plans", { clubId, told });
  };
}

export function cleanUpDevelopmentPlansTask(db: Database): Task {
  return async (_payload, helpers) => {
    const deleted = await cleanUpDevelopmentPlans(db);
    const asked = await askTheThirteen(db);
    const adults = await tellTheAdults(db);
    const told = await publishNewPlanLeaders(db, null);
    if (deleted + asked + adults + told > 0) {
      helpers.logger.info("development plans cleaned up", { deleted, asked, adults, told });
    }
  };
}

export function followupDaysTask(db: Database, tell: () => boolean): Task {
  return async (_payload, helpers) => {
    const plans = await publishFollowupDays(db, tell());
    if (plans > 0) helpers.logger.info("follow-ups in development plans today", { plans });
  };
}

/** Whoever leads a team may have changed: with a membership, a role, or what a role may do. */
export function developmentPlansHandler(): OutboxHandler {
  return {
    name: "development-plans",
    types: ["membership.changed", "role.changed", "role.updated"],
    async handle(event, tx) {
      const { clubId } = ClubPayload.parse(event.payload);
      await tx.execute(sql`
        SELECT graphile_worker.add_job(${NEW_LEADERS}, ${JSON.stringify({ clubId })}::json,
          run_at := now() + make_interval(secs => ${WAIT_SECONDS}),
          job_key := ${`${NEW_LEADERS}:${clubId}`}, max_attempts := 10)`);
    },
  };
}
