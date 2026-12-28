// SPDX-License-Identifier: AGPL-3.0-only
// Sponsors, once a day (P3.12):
// - those who manage sponsors are told 60 days before an agreement ends,
//   once, unless one that takes over is there already. Nothing renews itself,
//   and no job is needed for an agreement to end.
// - private donors go 24 months after their last agreement ended (or after
//   they were added, without one), with their agreements and logos.
// IDs only in logs and events.

import { audit, type Database, outbox, sql } from "@laganda/db";
import { PRIVATE_DONOR_RETENTION_MONTHS, SPONSOR_REMINDER_DAYS } from "@laganda/shared";
import type { Task } from "graphile-worker";

const JOB = "sponsors:daily";
const BATCH = 1000;

/** Tells about agreements that end soon. Returns their number. */
export async function remindOfEndingAgreements(db: Database): Promise<number> {
  const { rows } = await db.withSystem(JOB, {}, (tx) =>
    tx.execute<{ id: string; club_id: string }>(sql`
      SELECT a.id, a.club_id FROM public.sponsor_agreements a
      JOIN public.sponsors s ON s.club_id = a.club_id AND s.id = a.sponsor_id
      WHERE a.status = 'active' AND a.reminded_at IS NULL
        AND a.ends_on BETWEEN current_date AND current_date + ${SPONSOR_REMINDER_DAYS}::int
        AND s.archived_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.sponsor_agreements n
          WHERE n.club_id = a.club_id AND n.sponsor_id = a.sponsor_id AND n.status <> 'ended'
            AND n.group_id IS NOT DISTINCT FROM a.group_id AND n.ends_on > a.ends_on)
      ORDER BY a.ends_on, a.id LIMIT ${BATCH}`),
  );
  let told = 0;
  for (const { id, club_id: clubId } of rows) {
    told += await db.withSystem(JOB, { clubId }, async (tx) => {
      const { rows: due } = await tx.execute(sql`
        UPDATE public.sponsor_agreements SET reminded_at = now()
        WHERE club_id = ${clubId}::uuid AND id = ${id}::uuid AND reminded_at IS NULL
          AND status = 'active' RETURNING id`);
      if (due.length === 0) return 0;
      await outbox.publish(tx, "sponsor_agreement.ending", { clubId, agreementId: id });
      return 1;
    });
  }
  return told;
}

export async function deleteOldPrivateDonors(db: Database): Promise<number> {
  const { rows } = await db.withSystem(JOB, {}, (tx) =>
    tx.execute<{ id: string; club_id: string }>(sql`
      SELECT s.id, s.club_id FROM public.sponsors s
      WHERE s.kind = 'private'
        AND s.created_at < now() - make_interval(months => ${PRIVATE_DONOR_RETENTION_MONTHS}::int)
        AND NOT EXISTS (
          SELECT 1 FROM public.sponsor_agreements a
          WHERE a.club_id = s.club_id AND a.sponsor_id = s.id
            AND a.ends_on >= current_date - make_interval(months => ${PRIVATE_DONOR_RETENTION_MONTHS}::int))
      ORDER BY s.id LIMIT ${BATCH}`),
  );
  for (const { id, club_id: clubId } of rows) {
    await db.withSystem(JOB, { clubId }, async (tx) => {
      const { rows: logos } = await tx.execute<{ id: string }>(sql`
        DELETE FROM public.public_pictures
        WHERE club_id = ${clubId}::uuid AND sponsor_id = ${id}::uuid RETURNING id`);
      if (logos.length > 0) {
        await outbox.publish(tx, "public_pictures.deleted", {
          clubId,
          pictureIds: logos.map((l) => l.id),
        });
      }
      // The agreements and instalments go with it; their files are then unattached.
      await tx.execute(sql`
        DELETE FROM public.sponsors WHERE club_id = ${clubId}::uuid AND id = ${id}::uuid`);
      await audit.record(tx, {
        action: "sponsor.deleted",
        resourceType: "sponsor",
        resourceId: id,
      });
    });
  }
  return rows.length;
}

export function sponsorsDailyTask(db: Database): Task {
  return async (_payload, helpers) => {
    const told = await remindOfEndingAgreements(db);
    const deleted = await deleteOldPrivateDonors(db);
    helpers.logger.info("sponsors looked through", { told, deleted });
  };
}
