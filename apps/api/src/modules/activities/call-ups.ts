// SPDX-License-Identifier: AGPL-3.0-only
// Setting call-ups (ADR 0036, ADR 0056 as amended 2026-11-28): who is added
// and removed, the invitees_only flag, revocations, the audit events and the
// domain events for the notifications. Shared by the call-up page
// (attendance), a new activity created with its call-up (P2.7e), events
// (ADR 0038) and a series' call-up (P2.10), in bulk: a constant number of
// statements whatever the number of sessions.
//
// When a call-up goes out (decision 5 as amended): with its answer request
// (`request_at`, or once `requested_at` is set); without one
// CALLUP_DEFAULT_LEAD_HOURS before the start, or when saved inside that
// window. Until then, and within CALLUP_GRACE_MINUTES after it, changes are
// silent. After it, those added are told (`callup.added`) and removing
// someone is a revocation with a reason (`callup.revoked`).

// ADR 0101: a call-up follows its groups (their players, minus those left out,
// plus the guests and others called up) or is only those picked. Who joins or
// leaves a group is taken care of by the database (app.callups_follow_member,
// migration 0206), whatever changes the membership.

import { audit, outbox, type TenantContext, type Tx } from "@laganda/db";
import { CALLUP_DEFAULT_LEAD_HOURS, CALLUP_GRACE_MINUTES } from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import * as repo from "./activities.repository.ts";
import * as records from "./attendance.repository.ts";

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

type Timing = Pick<repo.ActivityRow, "requestAt" | "requestedAt" | "startsAt" | "createdAt">;

/** When the activity's call-up went out, or null while it has not. */
export function callUpSentAt(activity: Timing, now: Date): Date | null {
  if (activity.requestedAt) return activity.requestedAt;
  if (activity.requestAt) return activity.requestAt <= now ? activity.requestAt : null;
  const lead = new Date(activity.startsAt.getTime() - CALLUP_DEFAULT_LEAD_HOURS * HOUR_MS);
  if (now < lead) return null;
  return activity.createdAt > lead ? activity.createdAt : lead;
}

/** Whether a change now tells people: the call-up went out, and its grace is over. */
export function callUpAnnounced(activity: Timing, now: Date): boolean {
  const sent = callUpSentAt(activity, now);
  return sent !== null && now.getTime() >= sent.getTime() + CALLUP_GRACE_MINUTES * MINUTE_MS;
}

/**
 * When a call-up that has not gone out will (ADR 0101 decision 5): with its
 * answer request, else the default lead before the start. Null once it has.
 */
export function callUpGoesOutAt(activity: Timing, now: Date): Date | null {
  if (activity.startsAt <= now || callUpSentAt(activity, now)) return null;
  return (
    activity.requestAt ??
    new Date(activity.startsAt.getTime() - CALLUP_DEFAULT_LEAD_HOURS * HOUR_MS)
  );
}

// --- What a call-up is made of (ADR 0101) ---------------------------------------------

/** The people of an activity's (or a series') groups, by how they are there. */
export type GroupPeople = records.GroupPeople;

/**
 * An activity's call-up, or a series' standing one:
 * - `inviteesOnly` false: the groups' players, and none of their guests;
 * - with `followsGroups`: the groups' players minus those left out, plus the
 *   guests and others called up; who joins later is called up too;
 * - without it: only those picked.
 */
export interface CallUpMode {
  inviteesOnly: boolean;
  followsGroups: boolean;
}

export const modeOf = (row: { inviteesOnly: boolean; callupFollowsGroups: boolean }) => ({
  inviteesOnly: row.inviteesOnly,
  followsGroups: !row.inviteesOnly || row.callupFollowsGroups,
});

/** A series' standing call-up as kept: who is on it, and who of the players is left out. */
export interface Standing {
  followsGroups: boolean;
  listed: ReadonlySet<string>;
  leftOut: ReadonlySet<string>;
}

/** The whole group: what a call-up that follows it differs from by itself. */
export const WHOLE_GROUP: Standing = {
  followsGroups: true,
  listed: new Set(),
  leftOut: new Set(),
};

/** Whom a standing call-up calls up among these people. */
export function standingPeople(standing: Standing, players: ReadonlySet<string>): Set<string> {
  if (!standing.followsGroups) return new Set(standing.listed);
  return new Set([...[...players].filter((id) => !standing.leftOut.has(id)), ...standing.listed]);
}

/** A standing call-up that calls up exactly these people. */
export function standingOf(
  followsGroups: boolean,
  wanted: ReadonlySet<string>,
  players: ReadonlySet<string>,
): Standing {
  if (!followsGroups) return { followsGroups, listed: wanted, leftOut: new Set() };
  return {
    followsGroups,
    listed: new Set([...wanted].filter((id) => !players.has(id))),
    leftOut: new Set([...players].filter((id) => !wanted.has(id))),
  };
}

/** What a session does otherwise than `base`, by person: its exceptions. */
export function exceptionsOf(
  wanted: ReadonlySet<string>,
  base: ReadonlySet<string>,
): Map<string, records.OverrideKind> {
  return new Map([
    ...[...wanted].filter((id) => !base.has(id)).map((id) => [id, "added"] as const),
    ...[...base].filter((id) => !wanted.has(id)).map((id) => [id, "removed"] as const),
  ]);
}

/** `base` with a session's exceptions. */
export function withExceptions(
  base: ReadonlySet<string>,
  exceptions: ReadonlyMap<string, records.OverrideKind>,
): Set<string> {
  const people = new Set(base);
  for (const [personId, kind] of exceptions) {
    if (kind === "added") people.add(personId);
    else people.delete(personId);
  }
  return people;
}

/**
 * The mode a call-up is kept in: one that follows the groups and calls up
 * exactly their players is no call-up at all, which the lists read fastest.
 */
export function keptMode(
  followsGroups: boolean,
  wanted: ReadonlySet<string>,
  players: ReadonlySet<string>,
  exceptions: ReadonlyMap<string, records.OverrideKind> = new Map(),
): CallUpMode {
  const whole =
    followsGroups &&
    wanted.size === players.size &&
    [...wanted].every((id) => players.has(id)) &&
    ![...exceptions.values()].includes("removed");
  return { inviteesOnly: !whole, followsGroups };
}

/** Who is chosen when an activity or a series is made (`CreateActivitySchema`). */
export interface ChosenCallUp {
  notCalledUp?: readonly string[] | undefined;
  alsoCalledUp?: readonly string[] | undefined;
  followsGroups?: boolean | undefined;
}

/**
 * The people chosen, checked: those left out take part in the groups
 * (`not_on_roster`), those added are guests of the groups or active members
 * of the club, never the groups' leaders (`not_callable`). Null when nothing
 * was chosen: the groups' players.
 */
export async function chosenPeople(
  tx: Tx,
  clubId: string,
  people: GroupPeople,
  chosen: ChosenCallUp,
  activeMembers: (tx: Tx, clubId: string, ids: readonly string[]) => Promise<Set<string>>,
): Promise<{ followsGroups: boolean; wanted: Set<string> } | null> {
  const leftOut = new Set(chosen.notCalledUp ?? []);
  const also = new Set(chosen.alsoCalledUp ?? []);
  const followsGroups = chosen.followsGroups ?? true;
  if (leftOut.size === 0 && also.size === 0 && followsGroups) return null;
  if ([...leftOut].some((id) => !people.players.has(id) && !people.guests.has(id))) {
    throw new DomainError("not_on_roster");
  }
  await requireCallable(tx, clubId, people, also, activeMembers);
  return {
    followsGroups,
    wanted: new Set([...[...people.players].filter((id) => !leftOut.has(id)), ...also]),
  };
}

/** Those who are not of the groups are active members, never the groups' leaders. */
export async function requireCallable(
  tx: Tx,
  clubId: string,
  people: GroupPeople,
  wanted: ReadonlySet<string>,
  activeMembers: (tx: Tx, clubId: string, ids: readonly string[]) => Promise<Set<string>>,
): Promise<void> {
  const outside = [...wanted].filter((id) => !people.players.has(id) && !people.guests.has(id));
  if (outside.length === 0) return;
  if (outside.some((id) => people.leaders.has(id))) throw new DomainError("not_callable");
  const active = await activeMembers(tx, clubId, outside);
  if (outside.some((id) => !active.has(id))) throw new DomainError("not_callable");
}

export interface CallUpChange {
  activity: repo.ActivityRow;
  mode: CallUpMode;
  /** Those called up; the groups' players without a call-up. */
  wanted: ReadonlySet<string>;
}

export interface CallUpResult {
  /** Per activity: those newly taking part, and those whose call-up was taken back. */
  added: Map<string, string[]>;
  revoked: Map<string, string[]>;
}

/**
 * Applies call-ups to activities. Revocations need `reason` (else
 * `revocation_reason_required`, nothing written). `seriesId`: the revocations
 * of a series' change are one notice per person listing the sessions.
 */
export async function applyCallUpsInTx(
  tx: Tx,
  context: TenantContext,
  changes: readonly CallUpChange[],
  options: {
    invitedBy: string;
    now: Date;
    reason?: string | null | undefined;
    seriesId?: string | null;
    revokedBy?: string | null;
  },
): Promise<CallUpResult> {
  const result: CallUpResult = { added: new Map(), revoked: new Map() };
  if (changes.length === 0) return result;
  const ids = changes.map((c) => c.activity.id);
  const current = await records.inviteesOf(tx, ids);
  // Who took part without a call-up: needed where there was none.
  const people = await records.groupPeopleOf(
    tx,
    changes.filter((c) => !c.activity.inviteesOnly).map((c) => c.activity.id),
  );
  const toAdd: { activityId: string; personId: string }[] = [];
  const toRemove: { activityId: string; personId: string }[] = [];
  const revocations: { activityId: string; personId: string }[] = [];
  const unrevoke: { activityId: string; personId: string }[] = [];
  const modes = new Map<string, { mode: CallUpMode; ids: string[] }>();
  const calendars: string[] = [];
  const changed: { activityId: string; added: string[]; removed: string[]; announced: boolean }[] =
    [];
  for (const change of changes) {
    const a = change.activity;
    const now = current.get(a.id) ?? new Set<string>();
    const { inviteesOnly } = change.mode;
    const followsGroups = inviteesOnly && change.mode.followsGroups;
    const before = a.inviteesOnly ? now : (people.get(a.id)?.players ?? new Set<string>());
    const after = change.wanted;
    const table = inviteesOnly ? change.wanted : new Set<string>();
    const tableAdded = [...table].filter((id) => !now.has(id));
    const tableRemoved = [...now].filter((id) => !table.has(id));
    const modeChanged = a.inviteesOnly !== inviteesOnly || a.callupFollowsGroups !== followsGroups;
    if (modeChanged) {
      const key = `${inviteesOnly}:${followsGroups}`;
      const same = modes.get(key) ?? { mode: { inviteesOnly, followsGroups }, ids: [] };
      same.ids.push(a.id);
      modes.set(key, same);
      if (a.inviteesOnly !== inviteesOnly) calendars.push(a.id);
    }
    if (!modeChanged && tableAdded.length === 0 && tableRemoved.length === 0) continue;
    const added = [...after].filter((id) => !before.has(id));
    const removed = [...before].filter((id) => !after.has(id));
    const announced = callUpAnnounced(a, options.now);
    for (const personId of tableAdded) toAdd.push({ activityId: a.id, personId });
    for (const personId of tableRemoved) toRemove.push({ activityId: a.id, personId });
    for (const personId of after) unrevoke.push({ activityId: a.id, personId });
    if (announced && removed.length > 0) {
      for (const personId of removed) revocations.push({ activityId: a.id, personId });
      result.revoked.set(a.id, removed);
    }
    if (added.length > 0) result.added.set(a.id, added);
    changed.push({ activityId: a.id, added, removed, announced });
  }
  if (revocations.length > 0 && !options.reason) {
    throw new DomainError("revocation_reason_required");
  }
  if (changed.length === 0) return result;
  await records.removeInviteePairs(tx, toRemove);
  await records.addInviteePairs(tx, context.clubId, toAdd, options.invitedBy);
  // Not a calendar change: neither sequence nor changed_at move (ADR 0036).
  for (const { mode, ids } of modes.values()) await records.setCallUpMode(tx, ids, mode);
  if (calendars.length > 0) await repo.syncScheduleEntries(tx, { activityIds: calendars });
  await records.removeRevocations(
    tx,
    unrevoke.filter(
      (u) => !revocations.some((r) => r.activityId === u.activityId && r.personId === u.personId),
    ),
  );
  await records.addRevocations(
    tx,
    context.clubId,
    revocations,
    options.reason ?? "",
    options.revokedBy ?? options.invitedBy,
  );
  await audit.recordMany(tx, [
    ...changed.map((c) => ({
      action: "activity.invitees.changed" as const,
      resourceType: "activity",
      resourceId: c.activityId,
      changedFields: ["invitees"],
    })),
    ...[...result.revoked.keys()].map((activityId) => ({
      action: "activity.callup.revoked" as const,
      resourceType: "activity",
      resourceId: activityId,
    })),
  ]);
  // Those to tell (ADR 0056 decision 6): added after it went out; removals
  // are revocations, never "removed" notices any more.
  await outbox.publishMany(
    tx,
    "activity.invitees.changed",
    changed.map((c) => ({
      clubId: context.clubId,
      activityId: c.activityId,
      added: c.announced ? c.added : [],
      removed: [],
    })),
  );
  if (result.revoked.size > 0) {
    if (options.seriesId) {
      await outbox.publish(tx, "activity.callup.revoked", {
        clubId: context.clubId,
        activityIds: [...result.revoked.keys()],
        personIds: [...new Set([...result.revoked.values()].flat())],
        seriesId: options.seriesId,
      });
    } else {
      await outbox.publishMany(
        tx,
        "activity.callup.revoked",
        [...result.revoked].map(([activityId, personIds]) => ({
          clubId: context.clubId,
          activityIds: [activityId],
          personIds,
          seriesId: null,
        })),
      );
    }
  }
  return result;
}

/** One activity's call-up (the call-up page, a new activity's, an event's). */
export async function applyCallUpInTx(
  tx: Tx,
  context: TenantContext,
  activity: repo.ActivityRow,
  mode: CallUpMode,
  wanted: ReadonlySet<string>,
  invitedBy: string,
  options: { now?: Date; reason?: string | null } = {},
): Promise<repo.ActivityRow> {
  await applyCallUpsInTx(tx, context, [{ activity, mode, wanted }], {
    invitedBy,
    now: options.now ?? new Date(),
    reason: options.reason ?? null,
  });
  return (await repo.findActivity(tx, activity.id)) ?? activity;
}
