// SPDX-License-Identifier: AGPL-3.0-only
// The groups of a group for one occasion (P3.39 part C). What follows from a
// group coming in or leaving (activities, call-ups, events, the channel) is
// done by the triggers of migration 0213, in the same transaction.
import { sql, type Tx } from "@laganda/db";
import type { GroupKind, OccasionGroupStatus } from "@laganda/shared";

export interface LinkRow {
  id: string;
  groupId: string;
  name: string;
  kind: GroupKind;
  status: OccasionGroupStatus;
  askedAt: Date;
  answeredAt: Date | null;
}

const uuids = (ids: readonly string[]): string => `{${ids.join(",")}}`;

/** Unanswered questions are gone after this moment (the worker removes them). */
const live = (asked: string, since: Date) => sql`(${sql.raw(asked)}.status <> 'asked'
  OR ${sql.raw(asked)}.asked_at > ${since})`;

/** The groups of an occasion by name; `since`: older unanswered questions are gone. */
export async function links(tx: Tx, occasionId: string, since: Date): Promise<LinkRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    group_id: string;
    name: string;
    kind: GroupKind;
    status: OccasionGroupStatus;
    asked_at: Date | string;
    answered_at: Date | string | null;
  }>(sql`
    SELECT o.id, o.group_id, g.name, g.kind, o.status, o.asked_at, o.answered_at
    FROM public.group_occasion_groups o JOIN public.groups g ON g.id = o.group_id
    WHERE o.occasion_id = ${occasionId} AND ${live("o", since)}
    ORDER BY g.name, g.id`);
  return rows.map((r) => ({
    id: r.id,
    groupId: r.group_id,
    name: r.name,
    kind: r.kind,
    status: r.status,
    askedAt: new Date(r.asked_at),
    answeredAt: r.answered_at ? new Date(r.answered_at) : null,
  }));
}

export async function lockLink(
  tx: Tx,
  occasionId: string,
  groupId: string,
  since: Date,
): Promise<{ id: string; status: OccasionGroupStatus } | null> {
  const { rows } = await tx.execute<{ id: string; status: OccasionGroupStatus }>(sql`
    SELECT o.id, o.status FROM public.group_occasion_groups o
    WHERE o.occasion_id = ${occasionId} AND o.group_id = ${groupId} AND ${live("o", since)}
    FOR UPDATE`);
  return rows[0] ?? null;
}

/** Asks a group, or takes it in at once; one that said no or left is asked again. */
export async function putLink(
  tx: Tx,
  row: {
    clubId: string;
    occasionId: string;
    groupId: string;
    by: string | null;
    at: Date;
    in: boolean;
  },
): Promise<string> {
  const status = row.in ? "in" : "asked";
  const answeredBy = row.in ? row.by : null;
  const answeredAt = row.in ? row.at : null;
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.group_occasion_groups AS o (club_id, occasion_id, group_id, status,
      asked_by_person_id, asked_at, answered_by_person_id, answered_at)
    VALUES (${row.clubId}, ${row.occasionId}, ${row.groupId}, ${status}, ${row.by}, ${row.at},
      ${answeredBy}, ${answeredAt})
    ON CONFLICT ON CONSTRAINT group_occasion_groups_unique DO UPDATE SET
      status = excluded.status, asked_by_person_id = excluded.asked_by_person_id,
      asked_at = excluded.asked_at, answered_by_person_id = excluded.answered_by_person_id,
      answered_at = excluded.answered_at, left_at = NULL
    RETURNING id`);
  return rows[0]!.id;
}

export async function answer(
  tx: Tx,
  id: string,
  status: "in" | "declined",
  by: string | null,
  at: Date,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.group_occasion_groups
    SET status = ${status}, answered_by_person_id = ${by}, answered_at = ${at}
    WHERE id = ${id}`);
}

export async function leave(tx: Tx, id: string, at: Date): Promise<void> {
  await tx.execute(sql`
    UPDATE public.group_occasion_groups SET status = 'left', left_at = ${at} WHERE id = ${id}`);
}

export async function withdraw(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`DELETE FROM public.group_occasion_groups WHERE id = ${id}`);
}

/** Locks the groups in the order of their IDs (as every other way in and out does after the occasion). */
export async function lockGroups(tx: Tx, groupIds: readonly string[]): Promise<void> {
  await tx.execute(sql`
    SELECT id FROM public.groups WHERE id = ANY (${uuids(groupIds)}::uuid[]) ORDER BY id FOR SHARE`);
}

/** Nobody leads the group: no owner, and no member with a role that does. */
export async function withoutLeader(tx: Tx, groupId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ none: boolean }>(sql`
    SELECT NOT EXISTS (SELECT 1 FROM public.group_owners
        WHERE group_id = ${groupId} AND valid_to IS NULL)
      AND NOT EXISTS (SELECT 1 FROM public.group_memberships
        WHERE group_id = ${groupId} AND valid_to IS NULL AND leads) AS none`);
  return rows[0]!.none;
}

export interface GroupOccasionRow {
  occasionId: string;
  name: string;
  lastDay: string;
  status: OccasionGroupStatus;
  askedAt: Date;
  askedBy: string | null;
  groups: string[];
}

/** The occasions that a group is in or asked to be in, those that end first above. */
export async function ofGroup(tx: Tx, groupId: string, since: Date): Promise<GroupOccasionRow[]> {
  const { rows } = await tx.execute<{
    occasion_id: string;
    name: string;
    last_day: string;
    status: OccasionGroupStatus;
    asked_at: Date | string;
    asked_by_person_id: string | null;
    groups: string[];
  }>(sql`
    SELECT o.occasion_id, g.name, g.last_day::text AS last_day, o.status, o.asked_at,
      o.asked_by_person_id,
      ARRAY(SELECT x.name FROM public.group_occasion_groups i JOIN public.groups x ON x.id = i.group_id
        WHERE i.occasion_id = o.occasion_id AND i.status = 'in' ORDER BY x.name) AS groups
    FROM public.group_occasion_groups o JOIN public.groups g ON g.id = o.occasion_id
    WHERE o.group_id = ${groupId} AND o.status IN ('asked', 'in') AND ${live("o", since)}
      AND g.archived_at IS NULL
    ORDER BY g.last_day, g.name, g.id LIMIT 100`);
  return rows.map((r) => ({
    occasionId: r.occasion_id,
    name: r.name,
    lastDay: r.last_day,
    status: r.status,
    askedAt: new Date(r.asked_at),
    askedBy: r.asked_by_person_id,
    groups: r.groups,
  }));
}
