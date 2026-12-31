// SPDX-License-Identifier: AGPL-3.0-only
// A forum's chat (P3.42 part C2, migration 0228): one's own place in it, and
// its messages, which are posts under the thread with the forum's own ID. Row-
// level security shows them to those who have joined, and a place to the
// person it is about; no query here asks who else is there.
import { sql, type Tx } from "@laganda/db";

import type { ForumAuthorRow } from "../authorization/index.ts";
import { iso, MUTED, type PostRow } from "./forum.repository.ts";

/** 'ok', 'same', or what stops it. */
export async function turn(tx: Tx, forumId: string, on: boolean): Promise<string> {
  const { rows } = await tx.execute<{ v: string }>(
    sql`SELECT app.turn_forum_chat(${forumId}::uuid, ${on}) AS v`,
  );
  return rows[0]!.v;
}

export async function place(tx: Tx, forumId: string): Promise<{ on: boolean; may: boolean }> {
  const { rows } = await tx.execute<{ on: boolean; may: boolean }>(sql`
    SELECT f.chat_on AS on, f.id = ANY (app.forum_chats(false)) AS may
    FROM public.forums f WHERE f.id = ${forumId}::uuid`);
  return rows[0] ?? { on: false, may: false };
}
export async function join(tx: Tx, me: string, forumId: string): Promise<void> {
  const { rows } = await tx.execute(sql`
    INSERT INTO public.forum_chat_members (person_id, forum_id) VALUES (${me}::uuid, ${forumId}::uuid)
    ON CONFLICT (person_id, forum_id) DO NOTHING RETURNING id`);
  if (rows.length === 0) return;
  // What was written before one came is not new.
  await tx.execute(sql`
    UPDATE public.forum_chat_members SET read_to = (SELECT p.id FROM public.forum_posts p
      WHERE p.thread_id = ${forumId}::uuid ORDER BY p.id DESC LIMIT 1)
    WHERE person_id = ${me}::uuid AND forum_id = ${forumId}::uuid`);
}
export async function leave(tx: Tx, me: string, forumId: string): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.forum_chat_members WHERE person_id = ${me}::uuid AND forum_id = ${forumId}::uuid`);
}
export async function setNotices(tx: Tx, me: string, forumId: string, on: boolean): Promise<void> {
  await tx.execute(sql`
    UPDATE public.forum_chat_members SET notices = ${on}, noticed = false
    WHERE person_id = ${me}::uuid AND forum_id = ${forumId}::uuid`);
}
/** Forward only. False: there is no such message in the chat. */
export async function markRead(
  tx: Tx,
  me: string,
  forumId: string,
  messageId: string,
): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE public.forum_chat_members c SET read_to = greatest(c.read_to, m.id), noticed = false
    FROM public.forum_posts m
    WHERE m.id = ${messageId}::uuid AND m.thread_id = ${forumId}::uuid
      AND c.person_id = ${me}::uuid AND c.forum_id = ${forumId}::uuid RETURNING c.id`);
  return rows.length > 0;
}

export interface ChatWriterRow {
  /** Written before with the same `clientId`; in this chat? */
  sent: { id: string; here: boolean } | null;
  accepted: number;
  messagesToday: number;
  /** The club they are a member from: whom the message is from. */
  clubId: string | null;
}
export async function writer(
  tx: Tx,
  me: string,
  forumId: string,
  clientId: string,
): Promise<ChatWriterRow> {
  const { rows } = await tx.execute<ChatWriterRow & Record<string, unknown>>(sql`
    SELECT (SELECT jsonb_build_object('id', p.id, 'here', p.thread_id = ${forumId}::uuid)
        FROM public.forum_posts p
        WHERE p.author_person_id = ${me}::uuid AND p.client_id = ${clientId}::uuid) AS sent,
      (SELECT coalesce(max(a.version), 0) FROM public.forum_rule_acceptances a
        WHERE a.person_id = ${me}::uuid) AS accepted,
      (SELECT count(*)::int FROM public.forum_posts p WHERE p.author_person_id = ${me}::uuid
        AND p.id > uuidv7(interval '-1 day') AND p.thread_id = p.forum_id) AS "messagesToday",
      (app.forum_clubs_of_mine(${forumId}::uuid))[1] AS "clubId"`);
  return rows[0]!;
}

/** Messages in the order they were written: the latest, those before `cursor` or those after `after`. */
export async function messages(
  tx: Tx,
  me: string,
  forumId: string,
  page: { cursor?: string | undefined; after?: string | undefined; id?: string; limit: number },
): Promise<PostRow[]> {
  const { cursor, after, id, limit } = page;
  const { rows } = await tx.execute<
    Omit<PostRow, "pictures"> & { author: ForumAuthorRow | null } & Record<string, unknown>
  >(sql`
    WITH page AS MATERIALIZED (SELECT x.id FROM public.forum_posts x
      WHERE x.thread_id = ${forumId}::uuid
        ${id ? sql`AND x.id = ${id}::uuid` : sql``}
        ${cursor ? sql`AND x.id < ${cursor}::uuid` : sql``}
        ${after ? sql`AND x.id > ${after}::uuid` : sql``}
      ORDER BY x.id ${after ? sql`` : sql`DESC`} LIMIT ${limit}),
    names AS MATERIALIZED (SELECT * FROM app.forum_authors(ARRAY(SELECT id FROM page)))
    SELECT p.id, p.thread_id AS "threadId", true AS chat, ${iso(sql`p.created_at`)} AS at,
      ${iso(sql`p.edited_at`)} AS "editedAt", p.deleted_at IS NOT NULL AS deleted,
      p.hidden_ground AS "hiddenGround", NULL AS title, p.body, false AS official,
      coalesce(p.author_person_id = ${me}::uuid, false) AS mine, ${MUTED(me)} AS muted, n.author
    FROM page JOIN public.forum_posts p ON p.id = page.id LEFT JOIN names n ON n.post_id = page.id
    ORDER BY p.id`);
  return rows.map((r) => ({ ...r, pictures: [] }));
}

/** Of these people, those who read the chat now: for the system only (app.forum_chat_readers). */
export async function readers(
  tx: Tx,
  forumId: string,
  personIds: readonly string[],
): Promise<string[]> {
  const { rows } = await tx.execute<{ people: string[] }>(sql`
    SELECT to_jsonb(app.forum_chat_readers(${forumId}::uuid, ${`{${personIds.join(",")}}`}::uuid[])) AS people`);
  return rows[0]!.people;
}
