// SPDX-License-Identifier: AGPL-3.0-only
// Archiving a group for one occasion (P3.39 part C, ADR 0101 decision 13), as
// the API (somebody who leads it is done early) and the worker (14 days after
// its last day) both do it: in the caller's transaction, with the audit events
// and the events of each step. The groups in it become `ended` and unanswered
// questions go (trigger groups_archived_occasions). Its leaders stop leading
// it, so that afterwards they see what a member sees and no more.

import { sql } from "drizzle-orm";

import { audit } from "./audit.ts";
import type { Tx } from "./database.ts";
import { outbox } from "./outbox.ts";

export interface EndedMembership {
  id: string;
  personId: string;
  participates: boolean;
  leads: boolean;
}

/** Null: it is archived already. */
export async function archiveOccasion(
  tx: Tx,
  occasion: { clubId: string; groupId: string },
): Promise<EndedMembership[] | null> {
  const { clubId, groupId } = occasion;
  // The group first, as whoever answers for a group does.
  await tx.execute(sql`SELECT 1 FROM public.groups WHERE id = ${groupId} FOR UPDATE`);
  const asked = await tx.execute<{ id: string }>(sql`
    SELECT id FROM public.group_occasion_groups
    WHERE occasion_id = ${groupId} AND status = 'asked' FOR UPDATE`);
  const archived = await tx.execute(sql`
    UPDATE public.groups SET archived_at = now()
    WHERE id = ${groupId} AND kind = 'occasion' AND archived_at IS NULL RETURNING id`);
  if (archived.rows.length === 0) return null;
  const { rows: members } = await tx.execute<{
    id: string;
    person_id: string;
    participates: boolean;
    leads: boolean;
  }>(sql`
    UPDATE public.group_memberships SET valid_to = now()
    WHERE group_id = ${groupId} AND valid_to IS NULL
    RETURNING id, person_id, participates, leads`);
  const { rows: owners } = await tx.execute<{ id: string; person_id: string }>(sql`
    UPDATE public.group_owners SET valid_to = now()
    WHERE group_id = ${groupId} AND valid_to IS NULL RETURNING id, person_id`);
  await audit.recordMany(tx, [
    {
      action: "group.archived",
      resourceType: "group",
      resourceId: groupId,
      changedFields: ["archived_at"],
    },
    ...asked.rows.map((r) => ({
      action: "group.occasion.withdrawn" as const,
      resourceType: "group_occasion_group",
      resourceId: r.id,
    })),
    ...members.map((r) => ({
      action: "group.membership.ended" as const,
      resourceType: "group_membership",
      resourceId: r.id,
      changedFields: ["valid_to"],
    })),
    ...owners.map((r) => ({
      action: "group.owner.removed" as const,
      resourceType: "group_owner",
      resourceId: r.id,
    })),
  ]);
  // The chat is closed for writing, also when no group was in it.
  await outbox.publish(tx, "group.reach.changed", { clubId, groupIds: [groupId] });
  for (const personId of new Set(members.map((r) => r.person_id))) {
    await outbox.publish(tx, "membership.changed", { clubId, personId });
  }
  for (const r of owners) {
    await outbox.publish(tx, "group.owner.changed", { clubId, groupId, personId: r.person_id });
  }
  return members.map((r) => ({
    id: r.id,
    personId: r.person_id,
    participates: r.participates,
    leads: r.leads,
  }));
}
