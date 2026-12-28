// SPDX-License-Identifier: AGPL-3.0-only
// Posts inside the club as their readers see them (P3.29, ADR 0094). Every
// statement runs as the reader: row-level security leaves out what is not for
// them (app.may_read_post), and the conditions here only keep the database
// from looking where there can be nothing.
import { type SQL, sql, type Tx } from "@laganda/db";
import type { PostReach, PublicPostKind } from "@laganda/shared";

const uuids = (ids: readonly string[]) => `{${ids.join(",")}}`;

export interface ReadPostRow {
  id: string;
  clubId: string;
  groupId: string | null;
  groupName: string | null;
  kind: PublicPostKind;
  reach: PostReach;
  sectionId: string | null;
  sectionName: string | null;
  title: string;
  authorPersonId: string | null;
  publishedAt: string;
}

export interface ReadPictureRow {
  postId: string;
  id: string;
  alt: string;
  width: number;
  height: number;
}

interface Page {
  cursor: string | null;
  limit: number;
}

const COLUMNS = sql`p.id, p.club_id AS "clubId", p.group_id AS "groupId", g.name AS "groupName", p.kind, p.reach,
  s.id AS "sectionId", s.name AS "sectionName", p.title, p.author_person_id AS "authorPersonId",
  p.published_at AS "publishedAt"`;
const NAMES = sql`LEFT JOIN public.groups g ON g.id = p.group_id
  LEFT JOIN public.groups s ON s.id = p.section_group_id`;

/** The newest first from several places: one page of each is enough. */
async function pageOf(
  tx: Tx,
  context: { clubId: string; personId: string },
  page: Page,
  places: (part: (where: SQL) => SQL) => SQL[],
): Promise<ReadPostRow[]> {
  const after = page.cursor
    ? sql`AND (p.published_at, p.id) < (SELECT c.published_at, c.id FROM public.public_posts c
        WHERE c.club_id = ${context.clubId} AND c.id = ${page.cursor})`
    : sql``;
  // What the list shows, read once: every row is asked by the row's policy.
  const part = (
    where: SQL,
  ) => sql`(SELECT p.id, p.club_id, p.group_id, p.kind, p.reach, p.section_group_id,
      p.title, p.author_person_id, p.published_at FROM public.public_posts p
    WHERE p.club_id = ${context.clubId} AND p.status = 'published' AND ${where} ${after}
    ORDER BY p.published_at DESC, p.id DESC LIMIT ${page.limit})`;
  const { rows } = await tx.execute<ReadPostRow & Record<string, unknown>>(sql`
    WITH reader AS MATERIALIZED (
      SELECT (r).* FROM (SELECT app.post_reader_of(${context.clubId}::uuid, ${context.personId}::uuid) AS r
        OFFSET 0) x),
    found AS MATERIALIZED (
      SELECT f.* FROM (${sql.join(places(part), sql` UNION ALL `)}) f
      ORDER BY f.published_at DESC, f.id DESC LIMIT ${page.limit})
    SELECT ${COLUMNS} FROM found p ${NAMES} ORDER BY p.published_at DESC, p.id DESC`);
  return rows;
}

const inClub = sql`(SELECT r.in_club FROM reader r)`;
/**
 * What is for everyone is read inside the club too, by those in it (ADR 0094,
 * 11). An archived group's is not; the row's policy says so of the others.
 */
const forEveryone = sql`p.reach = 'public' AND ${inClub} AND NOT EXISTS (
  SELECT 1 FROM public.groups a WHERE a.id = p.group_id AND a.archived_at IS NOT NULL)`;

/**
 * A group's posts that the caller reads: its own with every reach, and, on a
 * section's page, what its teams wrote for the section.
 */
export function groupPosts(
  tx: Tx,
  context: { clubId: string; personId: string },
  groupId: string,
  page: Page,
): Promise<ReadPostRow[]> {
  const group = sql`${groupId}::uuid`;
  return pageOf(tx, context, page, (part) => [
    part(sql`p.group_id = ${group} AND p.reach = 'group'
      AND (SELECT ${group} = ANY (r.groups) FROM reader r)`),
    part(sql`p.group_id = ${group} AND p.reach = 'club' AND ${inClub}`),
    part(sql`p.group_id = ${group} AND ${forEveryone}`),
    part(sql`p.section_group_id = ${group} AND (SELECT ${group} = ANY (r.sections) FROM reader r)`),
    part(sql`p.group_id = ${group} AND p.reach = 'section'
      AND p.section_group_id IS DISTINCT FROM ${group}
      AND (SELECT ${group} = ANY (r.groups) OR app.post_section(${group}) = ANY (r.sections) FROM reader r)`),
  ]);
}

/** Everything the caller reads: the club's, everyone's, their sections' and their teams'. */
export function clubPosts(
  tx: Tx,
  context: { clubId: string; personId: string },
  page: Page,
): Promise<ReadPostRow[]> {
  return pageOf(tx, context, page, (part) => [
    part(sql`p.reach = 'club' AND ${inClub}`),
    part(forEveryone),
    sql`(SELECT x.* FROM reader r, unnest(r.sections) sec (id) CROSS JOIN LATERAL
      ${part(sql`p.section_group_id = sec.id`)} x)`,
    sql`(SELECT x.* FROM reader r, unnest(r.groups) own (id) CROSS JOIN LATERAL
      ${part(sql`p.group_id = own.id AND p.reach = 'group'`)} x)`,
    // The team has moved, or the section is gone: its own readers keep it.
    sql`(SELECT x.* FROM reader r, unnest(r.groups) own (id) CROSS JOIN LATERAL
      ${part(sql`p.group_id = own.id AND p.reach = 'section'
        AND (p.section_group_id IS NULL OR NOT p.section_group_id = ANY (r.sections))`)} x)`,
  ]);
}

export async function readPost(
  tx: Tx,
  clubId: string,
  postId: string,
): Promise<(ReadPostRow & { body: string }) | null> {
  const { rows } = await tx.execute<ReadPostRow & { body: string } & Record<string, unknown>>(sql`
    SELECT ${COLUMNS}, p.body FROM public.public_posts p ${NAMES}
    WHERE p.club_id = ${clubId} AND p.id = ${postId} AND p.status = 'published'`);
  return rows[0] ?? null;
}

/** The pictures shown now, by today's consents and protection (app.post_pictures). */
export async function shownPictures(
  tx: Tx,
  clubId: string,
  postIds: readonly string[],
  firstOnly: boolean,
): Promise<ReadPictureRow[]> {
  if (postIds.length === 0) return [];
  const { rows } = await tx.execute<ReadPictureRow & Record<string, unknown>>(sql`
    SELECT ${firstOnly ? sql`DISTINCT ON (k.post_id)` : sql``} k.post_id AS "postId",
      k.picture_id AS id, coalesce(k.alt, '') AS alt, k.width, k.height
    FROM app.post_pictures(${clubId}::uuid, ${uuids(postIds)}::uuid[]) k
    ORDER BY k.post_id, k.sort, k.picture_id`);
  return rows;
}

/** Whether the person, or a child whose messages they get, is in the group now. */
export async function isReaderOf(
  tx: Tx,
  context: { clubId: string; personId: string },
  groupId: string,
): Promise<boolean> {
  const { rows } = await tx.execute<{ found: boolean }>(sql`
    SELECT ${groupId}::uuid = ANY ((app.post_reader_of(${context.clubId}::uuid,
      ${context.personId}::uuid)).groups) AS found`);
  return rows[0]!.found;
}

export interface Follow {
  lastSeenAt: string | null;
  notify: boolean;
}
export async function followOf(tx: Tx, personId: string, groupId: string): Promise<Follow | null> {
  const { rows } = await tx.execute<Follow & Record<string, unknown>>(sql`
    SELECT last_seen_at AS "lastSeenAt", notify FROM public.post_follows
    WHERE person_id = ${personId} AND group_id = ${groupId}`);
  return rows[0] ?? null;
}

export async function putFollow(
  tx: Tx,
  row: { clubId: string; personId: string; groupId: string },
  change: { seen: true } | { notify: boolean },
): Promise<void> {
  const seen = "seen" in change;
  await tx.execute(sql`
    INSERT INTO public.post_follows (club_id, person_id, group_id, last_seen_at, notify)
    VALUES (${row.clubId}, ${row.personId}, ${row.groupId}, ${seen ? sql`now()` : sql`NULL`},
      ${seen ? false : change.notify})
    ON CONFLICT (person_id, group_id) DO UPDATE SET
      ${seen ? sql`last_seen_at = now()` : sql`notify = ${change.notify}`}`);
}

export async function setMemberPosts(
  tx: Tx,
  row: { clubId: string; groupId: string; on: boolean },
): Promise<boolean> {
  await tx.execute(sql`SELECT app.ensure_group_public_settings(${row.clubId})`);
  const { rows } = await tx.execute(sql`
    UPDATE public.group_public_settings SET member_posts = ${row.on}
    WHERE club_id = ${row.clubId} AND group_id = ${row.groupId} AND member_posts <> ${row.on}
    RETURNING group_id`);
  return rows.length > 0;
}
