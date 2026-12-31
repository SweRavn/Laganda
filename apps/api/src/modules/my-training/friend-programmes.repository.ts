// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes between friends (P3.38 part C, migration 0234). All of it
// goes through the database's functions, which ask who are friends every time.
// What is in a programme is sealed; this file never sees it in plain text.
import { sql, type Tx } from "@laganda/db";
import type { FriendProgrammeReportOutcome } from "@laganda/shared";

import type { TrainingFriendRow } from "../authorization/index.ts";
import {
  type MediaDbRow,
  type MediaRow,
  SHOWN_MEDIA,
  toMedia,
} from "./training-programmes.repository.ts";

const uuids = (ids: readonly string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`;
/** Sealed values are base64: nothing in them needs quoting. */
const texts = (values: readonly string[]) =>
  sql`ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;
const date = (value: string) => new Date(value);

// --- The giver's -------------------------------------------------------------------------------

export interface FriendToGiveTo {
  friendshipId: string;
  young: boolean;
  /** Given already, with the same client ID. */
  givenId: string | null;
  /** With this friend, by the time alone; and by the giver since yesterday, to everybody. */
  waiting: number;
  today: number;
}

/** Those of them who are friends now, held until the end of the transaction. */
export async function friendsToGiveTo(
  tx: Tx,
  personIds: readonly string[],
  clientId: string,
): Promise<FriendToGiveTo[]> {
  const { rows } = await tx.execute<FriendToGiveTo & Record<string, unknown>>(sql`
    SELECT friendship_id AS "friendshipId", young, given_id AS "givenId", waiting, today
    FROM app.friends_to_give_to(${uuids(personIds)}, ${clientId}::uuid)`);
  return rows;
}

/** Of these pictures and films, those that the caller may give to a friend. */
export async function allowedMedia(tx: Tx, ids: readonly string[]): Promise<Set<string>> {
  const { rows } = await tx.execute<{ id: string }>(
    sql`SELECT id FROM app.friend_media_allowed(${uuids(ids)})`,
  );
  return new Set(rows.map((r) => r.id));
}

export interface Gift {
  id: string;
  friendshipId: string;
  sealed: string;
  sealedHead: string;
}

/** How many were given: fewer than asked for when something has changed meanwhile. */
export async function give(
  tx: Tx,
  from: {
    programmeId: string;
    revision: number;
    clientId: string;
    leftOut: boolean;
    mediaIds: readonly string[];
  },
  gifts: readonly Gift[],
): Promise<number> {
  const { rows } = await tx.execute<{ given: number }>(sql`
    SELECT app.give_friend_programmes(${from.programmeId}::uuid, ${from.revision}::integer,
      ${from.clientId}::uuid, ${from.leftOut}::boolean, ${uuids(gifts.map((g) => g.id))},
      ${uuids(gifts.map((g) => g.friendshipId))}, ${texts(gifts.map((g) => g.sealed))},
      ${texts(gifts.map((g) => g.sealedHead))}, ${uuids(from.mediaIds)}) AS given`);
  return rows[0]!.given;
}

export interface GiftToRenew {
  young: boolean;
  programmeId: string | null;
  sourceRevision: number;
  waiting: number;
  today: number;
  /** It is among those that `waiting` and `today` count. */
  countsWaiting: boolean;
  countsToday: boolean;
}

/** Null when it is not the caller's, or does not stand any more. Held as above. */
export async function giftToRenew(tx: Tx, id: string): Promise<GiftToRenew | null> {
  const { rows } = await tx.execute<GiftToRenew & Record<string, unknown>>(sql`
    SELECT young, programme_id AS "programmeId", source_revision AS "sourceRevision", waiting,
      today, counts_waiting AS "countsWaiting", counts_today AS "countsToday"
    FROM app.friend_programme_to_renew(${id}::uuid)`);
  return rows[0] ?? null;
}

export async function renew(
  tx: Tx,
  g: Omit<Gift, "friendshipId"> & {
    revision: number;
    leftOut: boolean;
    mediaIds: readonly string[];
  },
): Promise<boolean> {
  const { rows } = await tx.execute<{ done: boolean }>(sql`
    SELECT app.renew_friend_programme(${g.id}::uuid, ${g.revision}::integer,
      ${g.leftOut}::boolean, ${g.sealed}, ${g.sealedHead}, ${uuids(g.mediaIds)}) AS done`);
  return rows[0]!.done;
}

export async function takeBack(tx: Tx, id: string): Promise<boolean> {
  const { rows } = await tx.execute<{ done: boolean }>(
    sql`SELECT app.take_back_friend_programme(${id}::uuid) AS done`,
  );
  return rows[0]!.done;
}

/** Nothing in it, and nothing left out of it, says what became of it. */
export interface GivenRow {
  id: string;
  friend: TrainingFriendRow;
  /** Only when these were asked for; null also when the time has passed. */
  sealed: string | null;
  sealedHead: string;
  revision: number;
  givenAt: Date;
  offeredAt: Date;
  mediaLeftOut: boolean;
  programmeId: string | null;
  newer: boolean;
}

/** What a person has given, newest first; or these of them, with their texts. */
export async function given(
  tx: Tx,
  personId: string,
  page: { cursor: string | null; limit: number } | { ids: readonly string[] },
): Promise<GivenRow[]> {
  const [cursor, limit, ids] =
    "ids" in page ? [null, page.ids.length, uuids(page.ids)] : [page.cursor, page.limit, sql`NULL`];
  const { rows } = await tx.execute<{
    id: string;
    friend: TrainingFriendRow;
    sealed: string | null;
    sealed_head: string;
    revision: number;
    given_at: string;
    offered_at: string;
    media_left_out: boolean;
    programme_id: string | null;
    newer: boolean;
  }>(sql`
    SELECT id, friend, sealed, sealed_head, revision, given_at::text AS given_at,
      offered_at::text AS offered_at, media_left_out, programme_id, newer
    FROM app.friend_programmes_given(${personId}::uuid, ${cursor}::uuid, ${limit}::integer, ${ids})`);
  return rows.map((r) => ({
    id: r.id,
    friend: r.friend,
    sealed: r.sealed,
    sealedHead: r.sealed_head,
    revision: r.revision,
    givenAt: date(r.given_at),
    offeredAt: date(r.offered_at),
    mediaLeftOut: r.media_left_out,
    programmeId: r.programme_id,
    newer: r.newer,
  }));
}

// --- The friend's --------------------------------------------------------------------------------

export interface GotRow {
  id: string;
  friend: TrainingFriendRow;
  /** Only when this one was asked for. */
  sealed: string | null;
  sealedHead: string;
  revision: number;
  offeredAt: Date;
  putAside: boolean;
  /** The person's copy, and the revision it was made of. */
  copyId: string | null;
  copyRevision: number | null;
}

/** What a person has been offered and not added, newest first; or this one, added or not. */
export async function got(tx: Tx, personId: string, id: string | null = null): Promise<GotRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    friend: TrainingFriendRow;
    sealed: string | null;
    sealed_head: string;
    revision: number;
    offered_at: string;
    put_aside: boolean;
    copy_id: string | null;
    copy_revision: number | null;
  }>(sql`
    SELECT id, friend, sealed, sealed_head, revision, offered_at::text AS offered_at, put_aside,
      copy_id, copy_revision
    FROM app.friend_programmes_got(${personId}::uuid, ${id}::uuid)`);
  return rows.map((r) => ({
    id: r.id,
    friend: r.friend,
    sealed: r.sealed,
    sealedHead: r.sealed_head,
    revision: r.revision,
    offeredAt: date(r.offered_at),
    putAside: r.put_aside,
    copyId: r.copy_id,
    copyRevision: r.copy_revision,
  }));
}

export async function add(
  tx: Tx,
  a: { id: string; revision: number; copyId: string; sealed: string; max: number },
): Promise<{ result: "added" | "changed" | "full"; copyId: string } | null> {
  const { rows } = await tx.execute<{ result: "added" | "changed" | "full"; copyId: string }>(sql`
    SELECT result, copy_id AS "copyId" FROM app.add_friend_programme(${a.id}::uuid,
      ${a.revision}::integer, ${a.copyId}::uuid, ${a.sealed}, ${a.max}::integer)`);
  return rows[0] ?? null;
}

export async function putAside(tx: Tx, id: string): Promise<boolean> {
  const { rows } = await tx.execute<{ done: boolean }>(
    sql`SELECT app.put_aside_friend_programme(${id}::uuid) AS done`,
  );
  return rows[0]!.done;
}

/** Their copy of it, which may be older than what is offered now. */
export async function copyOf(
  tx: Tx,
  personId: string,
  id: string,
): Promise<{ id: string; sealed: string; revision: number; givenAt: Date } | null> {
  const { rows } = await tx.execute<{
    id: string;
    sealed: string;
    revision: number;
    given_at: string;
  }>(sql`
    SELECT id, sealed, friend_revision AS revision, friend_given_at::text AS given_at
    FROM public.training_programmes
    WHERE person_id = ${personId}::uuid AND friend_origin_id = ${id}::uuid`);
  const row = rows[0];
  return row
    ? { id: row.id, sealed: row.sealed, revision: row.revision, givenAt: date(row.given_at) }
    : null;
}

// --- Reports ---------------------------------------------------------------------------------------

/** Null when the caller has nothing of it to report. */
export async function report(
  tx: Tx,
  r: {
    id: string;
    originId: string;
    revision: number;
    reason: string;
    note?: string | null | undefined;
    writtenAt: Date;
    /** Null when it is hidden already: then there is nothing to read. */
    sealed: string | null;
    mediaIds: readonly string[];
  },
): Promise<{ clubId: string | null; isNew: boolean } | null> {
  const { rows } = await tx.execute<{ clubId: string | null; isNew: boolean }>(sql`
    SELECT club_id AS "clubId", is_new AS "isNew" FROM app.report_friend_programme(${r.id}::uuid,
      ${r.originId}::uuid, ${r.revision}::integer, ${r.reason}, ${r.note || null},
      ${r.writtenAt.toISOString()}::timestamptz, ${r.sealed}, ${uuids(r.mediaIds)})`);
  return rows[0] ?? null;
}

export interface ReportRow {
  id: string;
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
  /** For those who moderate only. */
  giver: TrainingFriendRow | null;
}

/** A club's, or (`clubId` null) those between adults; never one about `me`. */
const theirs = (clubId: string | null, me: string) => sql`
  ${clubId === null ? sql`club_id IS NULL` : sql`club_id = ${clubId}::uuid`}
  AND reported_person_id <> ${me}::uuid`;

export async function reports(
  tx: Tx,
  clubId: string | null,
  me: string,
  page:
    | { status: "open" | "closed" | null; cursor: string | null; limit: number }
    | { reportId: string },
): Promise<ReportRow[]> {
  const which =
    "reportId" in page
      ? sql`AND id = ${page.reportId}::uuid LIMIT 1`
      : sql`${page.status === null ? sql`` : page.status === "open" ? sql`AND status = 'open'` : sql`AND status = 'closed'`}
        AND (${page.cursor}::uuid IS NULL OR id < ${page.cursor}::uuid)
        ORDER BY id DESC LIMIT ${page.limit}::integer`;
  const { rows } = await tx.execute<{
    id: string;
    reporter_person_id: string;
    reported_person_id: string;
    reason: string;
    note: string | null;
    written_at: string;
    status: string;
    outcome: string | null;
    outcome_note: string | null;
    created_at: string;
    closed_at: string | null;
    giver: TrainingFriendRow | null;
  }>(sql`
    SELECT r.id, r.reporter_person_id, r.reported_person_id, r.reason, r.note,
      r.written_at::text AS written_at, r.status, r.outcome, r.outcome_note,
      r.created_at::text AS created_at, r.closed_at::text AS closed_at,
      ${clubId === null ? sql`app.reported_friend_name(r.id)` : sql`NULL::jsonb`} AS giver
    FROM (SELECT * FROM public.friend_programme_reports WHERE ${theirs(clubId, me)} ${which}) r
    ORDER BY r.id DESC`);
  return rows.map((r) => ({
    id: r.id,
    reporterId: r.reporter_person_id,
    reportedId: r.reported_person_id,
    reason: r.reason,
    note: r.note,
    writtenAt: date(r.written_at),
    status: r.status,
    outcome: r.outcome,
    outcomeNote: r.outcome_note,
    createdAt: date(r.created_at),
    closedAt: r.closed_at === null ? null : date(r.closed_at),
    giver: r.giver,
  }));
}

/** What was reported. The caller has found the report (`reports`). */
export async function reportedText(tx: Tx, id: string): Promise<string> {
  const { rows } = await tx.execute<{ sealed: string }>(
    sql`SELECT sealed FROM public.friend_programme_reports WHERE id = ${id}::uuid`,
  );
  return rows[0]!.sealed;
}

export async function reportedMedia(tx: Tx, id: string): Promise<MediaRow[]> {
  const { rows } = await tx.execute<MediaDbRow & Record<string, unknown>>(
    sql`SELECT ${SHOWN_MEDIA} FROM app.reported_friend_programme_media(${id}::uuid) m`,
  );
  return rows.map(toMedia);
}

export async function lockReport(
  tx: Tx,
  clubId: string | null,
  id: string,
  me: string,
): Promise<{ status: string } | null> {
  const { rows } = await tx.execute<{ status: string }>(sql`
    SELECT status FROM public.friend_programme_reports
    WHERE id = ${id}::uuid AND ${theirs(clubId, me)} FOR UPDATE`);
  return rows[0] ?? null;
}

/** Closes it, and then does with the programme what was decided. */
export async function closeReport(
  tx: Tx,
  id: string,
  close: { outcome: FriendProgrammeReportOutcome; note: string | null; by: string },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.friend_programme_reports SET status = 'closed', outcome = ${close.outcome},
      outcome_note = ${close.note}, closed_by_person_id = ${close.by}::uuid, closed_at = now()
    WHERE id = ${id}::uuid`);
  await tx.execute(sql`SELECT app.settle_friend_programme(${id}::uuid)`);
}
