// SPDX-License-Identifier: AGPL-3.0-only
// Reports to the club's safeguarding officers (ADR 0047 rule 7): of a chat, a
// message in a development plan, a comment on a workout (by a leader or, between
// two under 18, a friend), a training programme (of a leader or a friend) or a film. Never to the one a report is about. When nobody may handle one,
// those who appoint officers are told that a report waits, in words that are
// the same whatever it is about; whoever is appointed is then told of it. When
// there is none of them either, the chair is asked to have one appointed.

import { sql, type Tx } from "@laganda/db";

import { clubHolders } from "../holders.ts";
import type { Notice } from "./fanout.ts";

type ReportType =
  | "chat.report.received"
  | "workout_comment.reported"
  | "friend_comment.reported"
  | "friend_programme.reported"
  | "given_programme.reported"
  | "film.request";

const SUBJECTS: Record<ReportType, string> = {
  "chat.report.received": "chat_report",
  "workout_comment.reported": "workout_comment_reports",
  "friend_comment.reported": "friend_comment_reports",
  "friend_programme.reported": "friend_programme_reports",
  "given_programme.reported": "given_programme_reports",
  "film.request": "film_requests",
};

/**
 * The club's open reports (each table by its index on the club): whom it is
 * about, and who knows of it already as they made it. A chat's officers are
 * told also when one of them made the report: another must confirm the reading.
 */
const openReports = (clubId: string) => sql`
  SELECT 'chat.report.received' AS type, r.id, r.reported_person_id AS about,
    NULL::uuid AS knows, 'chat.report.created:' || r.id AS key, r.reason, c.has_children
  FROM public.chat_reports r JOIN public.chats c ON c.id = r.chat_id
  WHERE r.club_id = ${clubId} AND r.status = 'open'
  UNION ALL
  SELECT 'workout_comment.reported', r.id, r.reported_person_id, r.reporter_person_id,
    'workout_comment_report:' || r.id, NULL, NULL
  FROM public.workout_comment_reports r WHERE r.club_id = ${clubId} AND r.status = 'open'
  UNION ALL
  SELECT 'friend_comment.reported', r.id, r.reported_person_id, r.reporter_person_id,
    'friend_comment_report:' || r.id, NULL, NULL
  FROM public.workout_friend_comment_reports r WHERE r.club_id = ${clubId} AND r.status = 'open'
  UNION ALL
  SELECT 'friend_programme.reported', r.id, r.reported_person_id, r.reporter_person_id,
    'friend_programme_report:' || r.id, NULL, NULL
  FROM public.friend_programme_reports r WHERE r.club_id = ${clubId} AND r.status = 'open'
  UNION ALL
  SELECT 'given_programme.reported', r.id, r.reported_person_id, r.reporter_person_id,
    'given_programme_report:' || r.id, NULL, NULL
  FROM public.given_programme_reports r WHERE r.club_id = ${clubId} AND r.status = 'open'
  UNION ALL
  SELECT 'film.request', r.id, NULL, r.asked_by_person_id, 'film:request:' || r.id, NULL, NULL
  FROM public.film_removal_requests r
  WHERE r.club_id = ${clubId} AND r.kind = 'report' AND r.closed_at IS NULL`;

/**
 * Whom to tell of the club's open reports, or of one of them. Only reports
 * that no officer who may handle them has been told of: so the notice of a
 * new one, and those that waited when somebody is appointed (or a role gets
 * the permission), come once. Read in the club's scope.
 */
export async function reportNotices(
  tx: Tx,
  clubId: string,
  reportId: string | null = null,
): Promise<Notice[]> {
  const { rows } = await tx.execute<{
    type: ReportType;
    id: string;
    knows: string | null;
    key: string;
    reason: string | null;
    has_children: boolean | null;
    officers: string[];
  }>(sql`
    WITH officers AS MATERIALIZED (${clubHolders(clubId, "club.safeguarding.handle")})
    SELECT r.*, ARRAY(SELECT o.person_id::text FROM officers o
      WHERE o.person_id IS DISTINCT FROM r.about) AS officers
    FROM (${openReports(clubId)}) r
    WHERE (${reportId}::uuid IS NULL OR r.id = ${reportId}::uuid)
      AND NOT EXISTS (SELECT 1 FROM officers o
        JOIN public.notifications n ON n.recipient_person_id = o.person_id AND n.dedupe_key = r.key
        WHERE o.person_id IS DISTINCT FROM r.about)`);
  const notices = rows.flatMap((r) =>
    r.officers
      .filter((id) => id !== r.knows)
      .map((recipientPersonId): Notice => ({
        recipientPersonId,
        clubId,
        type: r.type,
        subjectType: SUBJECTS[r.type],
        subjectId: r.id,
        about: [],
        params:
          r.type === "chat.report.received"
            ? { reportReason: r.reason, children: r.has_children }
            : {},
        dedupeKey: r.key,
      })),
  );
  const waiting = rows.filter((r) => r.officers.length === 0);
  if (waiting.length === 0) return notices;
  // An officer who is there although nobody may handle the report is the one
  // it is about: the notice would tell them so (ADR 0047, amendment).
  const { rows: managers } = await tx.execute<{ person_id: string }>(sql`
    ${clubHolders(clubId, "club.roles.manage")}
    EXCEPT ${clubHolders(clubId, "club.safeguarding.handle")}`);
  const chairs = managers.length > 0 ? [] : await chairsOf(tx, clubId);
  for (const { id } of waiting) {
    for (const { person_id: recipientPersonId } of managers) {
      notices.push({
        recipientPersonId,
        clubId,
        type: "safeguarding.officer_needed",
        subjectType: "club_roles",
        subjectId: clubId,
        about: [],
        params: {},
        dedupeKey: `safeguarding.officer_needed:${id}`,
      });
    }
    for (const recipientPersonId of chairs) {
      notices.push({
        recipientPersonId,
        clubId,
        type: "safeguarding.ask_for_officer",
        subjectType: "club_administrators",
        subjectId: clubId,
        about: [],
        params: {},
        dedupeKey: `safeguarding.ask_for_officer:${id}`,
      });
    }
  }
  return notices;
}

/** The chair, unless they are an officer: then the report is about them. */
async function chairsOf(tx: Tx, clubId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    ${clubHolders(clubId, "club.managers.claim")}
    EXCEPT ${clubHolders(clubId, "club.safeguarding.handle")}`);
  return rows.map((r) => r.person_id);
}
