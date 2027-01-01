// SPDX-License-Identifier: AGPL-3.0-only
// Where the money goes (D.2, ADR 0083): the club's choices, and how many
// active members its groups had, in the caller's tenant transaction. Who the
// members of a small group were is read only to count people once.

import { sql, type Tx } from "@laganda/db";
import type { MoneyFlowAudience, MoneyFlowSharing } from "@laganda/shared";

const uuids = (ids: readonly string[]) => `{${ids.join(",")}}`;

export interface SettingsRow {
  audience: MoneyFlowAudience;
  sharing: MoneyFlowSharing;
  comment: string | null;
  visibleFrom: string | null;
}

export interface ClubRow extends SettingsRow {
  timeZone: string;
  currency: string;
  /** The club's first day here. */
  since: string;
}

/** The club with its choices; those of a club that has made none. */
export async function club(tx: Tx): Promise<ClubRow> {
  const { rows } = await tx.execute<{
    time_zone: string;
    currency: string;
    since: string;
    audience: MoneyFlowAudience | null;
    sharing: MoneyFlowSharing | null;
    comment: string | null;
    visible_from: string | null;
  }>(sql`
    SELECT c.time_zone, c.currency, (c.created_at AT TIME ZONE c.time_zone)::date::text AS since,
      s.audience, s.sharing, s.comment, s.visible_from::text
    FROM public.clubs c LEFT JOIN public.money_flow_settings s ON s.club_id = c.id
    WHERE c.id = app.current_club_id()`);
  const r = rows[0]!;
  return {
    timeZone: r.time_zone,
    currency: r.currency,
    since: r.since,
    audience: r.audience ?? "members",
    sharing: r.sharing ?? "none",
    comment: r.comment,
    visibleFrom: r.visible_from,
  };
}

/** Makes the club's row when it has none, and holds it for a change. */
export async function lockSettings(tx: Tx): Promise<SettingsRow> {
  await tx.execute(sql`
    INSERT INTO public.money_flow_settings (club_id) VALUES (app.current_club_id())
    ON CONFLICT (club_id) DO NOTHING`);
  const { rows } = await tx.execute<{
    audience: MoneyFlowAudience;
    sharing: MoneyFlowSharing;
    comment: string | null;
    visible_from: string | null;
  }>(sql`
    SELECT audience, sharing, comment, visible_from::text FROM public.money_flow_settings
    WHERE club_id = app.current_club_id() FOR UPDATE`);
  const { visible_from: visibleFrom, ...r } = rows[0]!;
  return { ...r, visibleFrom };
}

export async function saveSettings(tx: Tx, s: Omit<SettingsRow, "visibleFrom">): Promise<void> {
  await tx.execute(sql`
    UPDATE public.money_flow_settings
    SET audience = ${s.audience}, sharing = ${s.sharing}, comment = ${s.comment}
    WHERE club_id = app.current_club_id()`);
}

export async function shares(tx: Tx): Promise<Map<string, number>> {
  const { rows } = await tx.execute<{ group_id: string; share: number }>(sql`
    SELECT group_id, share FROM public.money_flow_shares
    WHERE club_id = app.current_club_id()`);
  return new Map(rows.map((r) => [r.group_id, r.share]));
}

/** All of the club's shares; only what differs is written. Whether anything did. */
export async function saveShares(
  tx: Tx,
  wanted: readonly { groupId: string; share: number }[],
): Promise<boolean> {
  const { rowCount: gone } = await tx.execute(sql`
    DELETE FROM public.money_flow_shares
    WHERE club_id = app.current_club_id()
      AND NOT group_id = ANY (${uuids(wanted.map((w) => w.groupId))}::uuid[])`);
  const { rowCount: written } = await tx.execute(sql`
    INSERT INTO public.money_flow_shares (club_id, group_id, share)
    SELECT app.current_club_id(), w."groupId", w.share
    FROM jsonb_to_recordset(${JSON.stringify(wanted)}::jsonb) AS w ("groupId" uuid, share integer)
    ON CONFLICT (club_id, group_id) DO UPDATE SET share = EXCLUDED.share
    WHERE money_flow_shares.share <> EXCLUDED.share`);
  return (gone ?? 0) + (written ?? 0) > 0;
}

/** The ends of months, as points in time in the club's time zone. */
const monthEnds = (months: readonly string[], timeZone: string) => sql`
  SELECT (n - 1)::int AS month,
    ((m::date + interval '1 month')::timestamp AT TIME ZONE ${timeZone}) AS at
  FROM unnest(${`{${months.join(",")}}`}::text[]) WITH ORDINALITY AS u (m, n)`;

/** Active members: who takes part and is not a guest, as for the fees. */
const ACTIVE = sql`gm.participates AND NOT gm.guest AND gm.valid_from < e.at
  AND (gm.valid_to IS NULL OR gm.valid_to >= e.at)`;

/** How many active members each group had at the end of each month, by the group. */
export async function memberCounts(
  tx: Tx,
  groupIds: readonly string[],
  months: readonly string[],
  timeZone: string,
): Promise<Map<string, number[]>> {
  const counts = new Map(groupIds.map((id) => [id, months.map(() => 0)]));
  if (groupIds.length === 0) return counts;
  const { rows } = await tx.execute<{ group_id: string; month: number; members: number }>(sql`
    WITH e AS MATERIALIZED (${monthEnds(months, timeZone)})
    SELECT gm.group_id, e.month, count(DISTINCT gm.person_id)::int AS members
    FROM public.group_memberships gm JOIN e ON ${ACTIVE}
    WHERE gm.club_id = app.current_club_id() AND gm.group_id = ANY (${uuids(groupIds)}::uuid[])
    GROUP BY 1, 2`);
  for (const r of rows) counts.get(r.group_id)![r.month] = r.members;
  return counts;
}

/** Who they were, for small groups. */
export async function memberStays(
  tx: Tx,
  groupIds: readonly string[],
  months: readonly string[],
  timeZone: string,
): Promise<Map<string, { personId: string; from: number; to: number }[]>> {
  const stays = new Map<string, { personId: string; from: number; to: number }[]>();
  if (groupIds.length === 0) return stays;
  const { rows } = await tx.execute<{
    group_id: string;
    person_id: string;
    from: number;
    to: number;
  }>(sql`
    WITH e AS MATERIALIZED (${monthEnds(months, timeZone)})
    SELECT gm.group_id, gm.person_id, min(e.month) AS "from", max(e.month) AS "to"
    FROM public.group_memberships gm JOIN e ON ${ACTIVE}
    WHERE gm.club_id = app.current_club_id() AND gm.group_id = ANY (${uuids(groupIds)}::uuid[])
    GROUP BY gm.id, gm.group_id, gm.person_id`);
  for (const r of rows) {
    const at = stays.get(r.group_id) ?? [];
    at.push({ personId: r.person_id, from: r.from, to: r.to });
    stays.set(r.group_id, at);
  }
  return stays;
}

/** Whether at least so many people were active members of the club in a period. */
export async function clubHasMembers(
  tx: Tx,
  p: { startsOn: string; endsOn: string },
  timeZone: string,
  atLeast: number,
): Promise<boolean> {
  const { rows } = await tx.execute<{ members: number }>(sql`
    SELECT count(*)::int AS members FROM (
      SELECT DISTINCT cm.person_id FROM public.club_memberships cm
      WHERE cm.club_id = app.current_club_id() AND cm.status IN ('active', 'left')
        AND cm.valid_from < ((${p.endsOn}::date + 1)::timestamp AT TIME ZONE ${timeZone})
        AND (cm.valid_to IS NULL
          OR cm.valid_to >= (${p.startsOn}::date::timestamp AT TIME ZONE ${timeZone}))
      LIMIT ${atLeast}) x`);
  return rows[0]!.members >= atLeast;
}

/**
 * Minutes of activities that took place in a period, per group: eight hours
 * at most for one, so that a camp with a night does not count as a day and
 * a night of the hall. From the calendar's rows, one per activity and group
 * (kept with the activity), so a year reads one table and not two.
 */
export async function activityMinutes(
  tx: Tx,
  p: { startsOn: string; endsOn: string },
  timeZone: string,
): Promise<Map<string, number>> {
  const { rows } = await tx.execute<{ group_id: string; minutes: string }>(sql`
    SELECT se.group_id,
      sum(least(480, round(extract(epoch FROM se.ends_at - se.starts_at) / 60)))::bigint::text AS minutes
    FROM public.schedule_entries se
    -- A section's activity for some of its groups is theirs (ADR 0101).
    WHERE se.club_id = app.current_club_id() AND se.status <> 'cancelled' AND se.reach <> 'lead'
      AND se.starts_at >= (${p.startsOn}::date::timestamp AT TIME ZONE ${timeZone})
      AND se.starts_at < ((${p.endsOn}::date + 1)::timestamp AT TIME ZONE ${timeZone})
    GROUP BY 1`);
  return new Map(rows.map((r) => [r.group_id, Number(r.minutes)]));
}

/** The club's groups in their order, without collections, groups for one occasion and archived ones. */
export async function activeGroups(
  tx: Tx,
): Promise<{ id: string; parentId: string | null; name: string }[]> {
  const { rows } = await tx.execute<{ id: string; parent_group_id: string | null; name: string }>(
    sql`
    SELECT g.id, g.parent_group_id, g.name FROM public.groups g
    WHERE g.club_id = app.current_club_id() AND g.archived_at IS NULL AND g.kind NOT IN ('collection', 'occasion')
    ORDER BY g.name, g.id`,
  );
  return rows.map((r) => ({ id: r.id, parentId: r.parent_group_id, name: r.name }));
}
