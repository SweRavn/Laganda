// SPDX-License-Identifier: AGPL-3.0-only
// Who is told of something between friends in "Min träning" (P3.25 part E,
// ADR 0082): only the one of the two it is for. A no, an ended friendship and
// "Heja!" are told to nobody. No club has anything to do with it, and the text
// never says who.
import { sql, type Tx } from "@laganda/db";
import type { NotificationType } from "@laganda/shared";

import type { Notice } from "./fanout.ts";

const notice = (
  recipientPersonId: string,
  type: NotificationType,
  [subjectType, subjectId]: readonly [string, string | null],
  dedupeKey: string,
): Notice => ({
  recipientPersonId,
  clubId: null,
  type,
  subjectType,
  subjectId,
  about: [],
  params: {},
  dedupeKey,
});

/** A question to whoever was asked; a yes, or a used code, to the other one. */
export async function friendshipNotices(
  tx: Tx,
  type: "training_friend.asked" | "training_friend.accepted" | "training_friend.code_used",
  friendshipId: string,
): Promise<Notice[]> {
  const asked = type === "training_friend.asked";
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT ${asked ? sql`asked_person_id` : sql`asked_by_person_id`} AS person_id
    FROM public.training_friendships
    WHERE id = ${friendshipId}::uuid AND status = ${asked ? "asked" : "friends"}
      AND refused_at IS NULL`);
  return rows.map((r) =>
    notice(r.person_id, type, ["training_friends", null], `${type}:${friendshipId}`),
  );
}

/** To the other of the two: on their own workout, or on the friend's. */
export async function friendCommentNotices(tx: Tx, commentId: string): Promise<Notice[]> {
  const { rows } = await tx.execute<{
    recipient_person_id: string;
    workout_id: string;
    on_own: boolean;
  }>(sql`SELECT * FROM app.friend_comment_notice(${commentId}::uuid)`);
  return rows.map((r) =>
    notice(
      r.recipient_person_id,
      "friend_comment.received",
      [r.on_own ? "workout" : "friend_workout", r.workout_id],
      `friend_comment:${commentId}`,
    ),
  );
}

/**
 * That a friend has given a programme, or a newer version of it: to the friend
 * alone, and once a day for each however often it is given anew.
 */
export async function friendProgrammeNotices(tx: Tx, id: string): Promise<Notice[]> {
  const { rows } = await tx.execute<{ person_id: string | null }>(
    sql`SELECT app.friend_programme_notice(${id}::uuid) AS person_id`,
  );
  // eslint-disable-next-line laganda/no-utc-today -- a key for "once a day", nobody's date
  const day = new Date().toISOString().slice(0, 10);
  return rows.flatMap((r) =>
    r.person_id === null
      ? []
      : [
          notice(
            r.person_id,
            "friend_programme.received",
            ["friend_programme", id],
            `friend_programme:${id}:${day}`,
          ),
        ],
  );
}

const ADULT_REPORTS = {
  comment: {
    table: sql`public.workout_friend_comment_reports`,
    type: "ops.friend_comment.reported",
    subject: "ops_friend_comments",
    key: "ops.friend_comment",
  },
  programme: {
    table: sql`public.friend_programme_reports`,
    type: "ops.friend_programme.reported",
    subject: "ops_friend_programmes",
    key: "ops.friend_programme",
  },
} as const;

/** Those who moderate for whoever runs the server, but for the one it is about. */
export async function adultFriendReportNotices(
  tx: Tx,
  what: keyof typeof ADULT_REPORTS,
  reportId: string,
): Promise<Notice[]> {
  const { table, type, subject, key } = ADULT_REPORTS[what];
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT o.person_id FROM ${table} r
    JOIN public.platform_operators o ON o.valid_to IS NULL AND o.person_id <> r.reported_person_id
    JOIN public.platform_operator_capabilities k ON k.person_id = o.person_id
      AND k.valid_to IS NULL AND k.capability = 'forum'
    WHERE r.id = ${reportId}::uuid AND r.club_id IS NULL AND r.status = 'open'`);
  return rows.map((r) => notice(r.person_id, type, [subject, reportId], `${key}:${reportId}`));
}
