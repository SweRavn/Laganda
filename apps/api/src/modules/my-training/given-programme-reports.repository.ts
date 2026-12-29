// SPDX-License-Identifier: AGPL-3.0-only
// "Anmäl" on programmes that leaders give (P3.38 part B, migration 0211). An
// open report is what hides a programme, its copies and its pictures: nothing
// else is marked. In the club's transactions; row-level security does not show
// a report to the one it is about.
import { sql, type Tx } from "@laganda/db";
import type { GivenReportOutcome, GivenReportReason } from "@laganda/shared";

import {
  type MediaDbRow,
  type MediaRow,
  SHOWN_MEDIA,
  toMedia,
} from "./training-programmes.repository.ts";

export interface ReportRow {
  id: string;
  groupId: string | null;
  toOne: boolean;
  reporterId: string;
  reportedId: string;
  reason: string;
  note: string | null;
  writtenAt: Date;
  status: string;
  outcome: string | null;
  outcomeNote: string | null;
  createdAt: Date;
  closedAt: Date | null;
}
type ReportDbRow = Omit<ReportRow, "writtenAt" | "createdAt" | "closedAt"> & {
  writtenAt: string | Date;
  createdAt: string | Date;
  closedAt: string | Date | null;
} & Record<string, unknown>;

const COLUMNS = sql`r.id, r.group_id AS "groupId", r.to_one AS "toOne",
  r.reporter_person_id AS "reporterId", r.reported_person_id AS "reportedId", r.reason, r.note,
  r.written_at AS "writtenAt", r.status, r.outcome, r.outcome_note AS "outcomeNote",
  r.created_at AS "createdAt", r.closed_at AS "closedAt"`;
const toRow = <T extends ReportDbRow>(r: T) => ({
  ...r,
  writtenAt: new Date(r.writtenAt),
  createdAt: new Date(r.createdAt),
  closedAt: r.closedAt === null ? null : new Date(r.closedAt),
});

export interface NewReport {
  id: string;
  clubId: string;
  /** Null when only a copy is left. */
  groupId: string | null;
  originId: string;
  /** The one that was read. */
  revision: number;
  toOne: boolean;
  reporterId: string;
  reportedId: string;
  reason: GivenReportReason;
  note: string | null;
  writtenAt: Date;
  sealed: string;
}

/**
 * Nothing new: their report is open, or an officer has looked at what they
 * report and let it be. Else one person could hide it again and again.
 */
export async function alreadyReported(
  tx: Tx,
  r: Pick<NewReport, "originId" | "revision" | "reporterId">,
): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.given_programme_reports
    WHERE origin_id = ${r.originId}::uuid AND reporter_person_id = ${r.reporterId}::uuid
      AND (status = 'open' OR outcome = 'no_action' AND origin_revision = ${r.revision})
    LIMIT 1`);
  return rows.length > 0;
}

/** With the pictures and films of the programme and of every copy: hidden, and kept, from now on. */
export async function insertReport(tx: Tx, r: NewReport): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.given_programme_reports (id, club_id, group_id, origin_id,
      origin_revision, to_one, reporter_person_id, reported_person_id, reason, note, written_at, sealed,
      media_ids)
    VALUES (${r.id}::uuid, ${r.clubId}::uuid, ${r.groupId}::uuid, ${r.originId}::uuid,
      ${r.revision}, ${r.toOne},
      ${r.reporterId}::uuid, ${r.reportedId}::uuid, ${r.reason}, ${r.note},
      ${r.writtenAt.toISOString()}::timestamptz, ${r.sealed},
      app.given_origin_media(${r.originId}::uuid))`);
}

/** Newest first; never those about `me`. */
export async function reportPage(
  tx: Tx,
  clubId: string,
  me: string,
  page: { status: string | null; cursor: string | null; limit: number },
): Promise<ReportRow[]> {
  const { rows } = await tx.execute<ReportDbRow>(sql`
    SELECT ${COLUMNS} FROM public.given_programme_reports r
    WHERE r.club_id = ${clubId}::uuid AND r.reported_person_id <> ${me}::uuid
      AND (${page.status}::text IS NULL OR r.status = ${page.status})
      AND (${page.cursor}::uuid IS NULL OR r.id < ${page.cursor}::uuid)
    ORDER BY r.id DESC LIMIT ${page.limit}`);
  return rows.map(toRow);
}

/** One, with what was reported; `lock` to close it. */
export async function findReport(
  tx: Tx,
  id: string,
  me: string,
  lock = false,
): Promise<(ReportRow & { sealed: string }) | null> {
  const { rows } = await tx.execute<ReportDbRow & { sealed: string }>(sql`
    SELECT ${COLUMNS}, r.sealed FROM public.given_programme_reports r
    WHERE r.id = ${id}::uuid AND r.reported_person_id <> ${me}::uuid
    ${lock ? sql`FOR UPDATE` : sql``}`);
  return rows[0] ? toRow(rows[0]) : null;
}

export async function reportedMedia(tx: Tx, reportId: string): Promise<MediaRow[]> {
  const { rows } = await tx.execute<MediaDbRow & Record<string, unknown>>(
    sql`SELECT ${SHOWN_MEDIA} FROM app.reported_programme_media(${reportId}::uuid) m`,
  );
  return rows.map(toMedia);
}

/** Closed, and what that leads to: shown again, or gone for everybody. */
export async function closeReport(
  tx: Tx,
  id: string,
  close: { outcome: GivenReportOutcome; note: string | null; by: string },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.given_programme_reports SET status = 'closed', outcome = ${close.outcome},
      outcome_note = ${close.note}, closed_by_person_id = ${close.by}::uuid, closed_at = now()
    WHERE id = ${id}::uuid`);
  await tx.execute(sql`SELECT app.settle_given_report(${id}::uuid)`);
}
