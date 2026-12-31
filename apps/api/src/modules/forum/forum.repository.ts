// SPDX-License-Identifier: AGPL-3.0-only
// The forum's tables (P3.42 part B, migrations 0226 and 0227). Every query starts from
// an index of the forum, a thread, a post or the acting person. An author's
// name comes only from app.forum_authors, as the caller may see it, and is
// made into an answer by PersonPresenter.forumAuthor. No function here answers
// with the ID of a person.
import { type SQL, sql, type Tx } from "@laganda/db";
import type {
  ForumDecision,
  ForumGround,
  ForumPicture,
  ForumReach,
  ForumStop,
  ForumThreadKind,
  ForumThreadsQuery,
  OpsForumReport,
  OwnForumPost,
} from "@laganda/shared";

import type { ForumAuthorRow } from "../authorization/index.ts";

export const uuidArray = (ids: readonly string[]) => `{${[...new Set(ids)].join(",")}}`;
/** A time as the API writes it. */
export const iso = (column: SQL) =>
  sql`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
/** The first ID of the last day: IDs are in the order of time. */
const LAST_DAY = sql`uuidv7(interval '-1 day')`;

/** The forum on another subject that the transaction is about (app.forum). */
export async function aboutForum(tx: Tx, forumId: string): Promise<void> {
  await tx.execute(sql`SELECT set_config('app.forum', ${forumId}, true)`);
}

// --- The forums -------------------------------------------------------------------------------

export interface ForumRow {
  id: string;
  kind: string;
  stop: ForumStop | null;
  accepted: number;
  clubs: { id: string; name: string }[];
  shutOut: ForumDecision | null;
}

export const DECISION = sql`d.id, d.kind, d.ground, d.reason, ${iso(sql`d.created_at`)} AS at,
  ${iso(sql`d.until`)} AS until, d.post_id AS "postId",
  (SELECT x.thread_id FROM public.forum_posts x WHERE x.id = d.post_id) AS "threadId",
  d.forum_id AS "chatForumId",
  ${iso(sql`d.objected_at`)} AS "objectedAt", ${iso(sql`d.answered_at`)} AS "answeredAt", d.answer,
  (d.ended_at IS NOT NULL OR coalesce(d.until < now(), false)) AS ended`;

/** A message in a forum's chat is under the thread with the forum's own ID, which nobody opens. */
export const whereItIs = <T extends ForumDecision>(row: T): T => {
  const chat = row.threadId !== null && row.threadId === row.chatForumId;
  return { ...row, threadId: chat ? null : row.threadId, chatForumId: chat ? row.threadId : null };
};

/** The forums the caller reads; for a moderator who does not, without writing. */
export async function forums(tx: Tx, me: string): Promise<ForumRow[]> {
  const { rows } = await tx.execute<ForumRow & Record<string, unknown>>(sql`
    SELECT f.id, f.kind,
      CASE WHEN f.id = ANY ((SELECT app.readable_forums())::uuid[]) THEN app.forum_stop(f.id)
        ELSE 'no_club' END AS stop,
      (SELECT coalesce(max(a.version), 0) FROM public.forum_rule_acceptances a
        WHERE a.person_id = ${me}::uuid) AS accepted,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) ORDER BY c.name), '[]')
        FROM public.clubs c WHERE c.id = ANY (app.forum_clubs_of_mine(f.id))) AS clubs,
      (SELECT to_jsonb(s) FROM (SELECT ${DECISION} FROM public.forum_decisions d
        WHERE d.person_id = ${me}::uuid AND d.kind = 'shut_out' AND d.ended_at IS NULL
          AND (d.until IS NULL OR d.until > now()) AND (d.forum_id = f.id OR d.forum_id IS NULL)
        ORDER BY d.id DESC LIMIT 1) s) AS "shutOut"
    FROM public.forums f
    WHERE f.kind = 'product' AND (f.id = ANY ((SELECT app.readable_forums())::uuid[])
      OR (SELECT app.has_operator_capability('forum')))
    ORDER BY f.id`);
  return rows.map((r) => ({ ...r, shutOut: r.shutOut && whereItIs(r.shutOut) }));
}

/** Whether there is a forum for the caller at all. */
export async function readsAny(tx: Tx): Promise<boolean> {
  const { rows } = await tx.execute<{ any: boolean }>(
    sql`SELECT cardinality(app.readable_forums()) > 0 AS any`,
  );
  return rows[0]?.any ?? false;
}

// --- Threads and posts ---------------------------------------------------------------------------

export interface ThreadRow {
  id: string;
  kind: ForumThreadKind;
  title: string | null;
  official: boolean;
  mine: boolean;
  muted: boolean;
  replies: number;
  votes: number;
  helped: boolean;
  createdAt: string;
  lastPostAt: string;
  author: ForumAuthorRow | null;
}

export const MUTED = (me: string) => sql`EXISTS (SELECT 1 FROM public.forum_muted_authors m
  WHERE m.person_id = ${me}::uuid AND m.muted_person_id = p.author_person_id)`;

/** `page`: the threads' IDs with their place in the list (`ord`). */
const threadRows = (me: string, page: SQL) => sql`
  WITH page AS MATERIALIZED (${page}),
  names AS MATERIALIZED (SELECT * FROM app.forum_authors(ARRAY(SELECT id FROM page)))
  SELECT t.id, t.kind, p.title, p.by_operator AS official,
    coalesce(p.author_person_id = ${me}::uuid, false) AS mine, ${MUTED(me)} AS muted,
    t.replies, t.votes, t.helped_post_id IS NOT NULL AS helped,
    ${iso(sql`t.created_at`)} AS "createdAt", ${iso(sql`t.last_post_at`)} AS "lastPostAt",
    n.author
  FROM page JOIN public.forum_threads t ON t.id = page.id
  JOIN public.forum_posts p ON p.id = page.id
  LEFT JOIN names n ON n.post_id = page.id
  ORDER BY page.ord`;

export async function threads(
  tx: Tx,
  me: string,
  forumId: string,
  { kind, sort, cursor, limit }: ForumThreadsQuery,
): Promise<ThreadRow[]> {
  const byVotes = sort === "votes";
  const key = byVotes ? sql`t.votes` : sql`t.last_post_at`;
  const { rows } = await tx.execute<ThreadRow & Record<string, unknown>>(
    threadRows(
      me,
      sql`SELECT t.id, row_number() OVER (ORDER BY ${key} DESC, t.id DESC) AS ord
        FROM public.forum_threads t
        WHERE t.forum_id = ${forumId}::uuid AND NOT t.hidden AND t.kind <> 'chat'
          ${byVotes ? sql`AND t.kind = 'wish'` : kind ? sql`AND t.kind = ${kind}` : sql``}
          ${
            cursor
              ? sql`AND (${key}, t.id) < ((SELECT ${byVotes ? sql`c.votes` : sql`c.last_post_at`}
                  FROM public.forum_threads c WHERE c.id = ${cursor}::uuid), ${cursor}::uuid)`
              : sql``
          }
        ORDER BY ${key} DESC, t.id DESC LIMIT ${limit}`,
    ),
  );
  return rows;
}

export async function search(
  tx: Tx,
  me: string,
  forumId: string,
  words: readonly string[],
  options: { any: boolean; limit: number },
): Promise<ThreadRow[]> {
  if (words.length === 0) return [];
  const { rows } = await tx.execute<ThreadRow & Record<string, unknown>>(
    threadRows(
      me,
      sql`SELECT s.thread_id AS id, s.ord FROM app.search_forum(${forumId}::uuid,
        ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(words)}::jsonb)), ${options.any},
        ${options.limit}) WITH ORDINALITY AS s(thread_id, ord)`,
    ),
  );
  return rows;
}

export async function thread(
  tx: Tx,
  me: string,
  threadId: string,
): Promise<(ThreadRow & { forumId: string; voted: boolean; helpedPostId: string | null }) | null> {
  const { rows } = await tx.execute<ThreadRow & Record<string, unknown>>(
    threadRows(
      me,
      sql`SELECT t.id, 1 AS ord FROM public.forum_threads t WHERE t.id = ${threadId}::uuid`,
    ),
  );
  const row = rows[0];
  if (!row) return null;
  const { rows: more } = await tx.execute<{
    forumId: string;
    helpedPostId: string | null;
    voted: boolean;
  }>(sql`
    SELECT t.forum_id AS "forumId", t.helped_post_id AS "helpedPostId", EXISTS (
      SELECT 1 FROM public.forum_votes v WHERE v.thread_id = t.id AND v.person_id = ${me}::uuid) AS voted
    FROM public.forum_threads t WHERE t.id = ${threadId}::uuid`);
  return more[0] ? { ...row, ...more[0] } : null;
}

export interface PictureRow {
  id: string;
  alt: string | null;
  status: ForumPicture["status"] | "uploading";
  width: number | null;
  height: number | null;
}
export interface PostRow {
  id: string;
  threadId: string;
  chat: boolean;
  at: string;
  editedAt: string | null;
  deleted: boolean;
  hiddenGround: ForumGround | null;
  title: string | null;
  body: string | null;
  official: boolean;
  mine: boolean;
  muted: boolean;
  author: ForumAuthorRow | null;
  pictures: PictureRow[];
}

const PICTURES = sql`(
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'alt', f.alt, 'status', f.status,
    'width', f.width, 'height', f.height) ORDER BY f.sort_order, f.id), '[]')
  FROM public.forum_pictures f WHERE f.post_id = p.id) AS pictures`;
const POST = sql`p.id, p.thread_id AS "threadId", p.thread_id = p.forum_id AS chat, ${iso(sql`p.created_at`)} AS at,
  ${iso(sql`p.edited_at`)} AS "editedAt", p.deleted_at IS NOT NULL AS deleted,
  p.hidden_ground AS "hiddenGround", p.title, p.body, p.by_operator AS official, ${PICTURES}`;

/** Posts by their IDs' place: one statement, however many. */
const postRows = (me: string, page: SQL) => sql`
  WITH page AS MATERIALIZED (${page}),
  names AS MATERIALIZED (SELECT * FROM app.forum_authors(ARRAY(SELECT id FROM page)))
  SELECT ${POST}, coalesce(p.author_person_id = ${me}::uuid, false) AS mine, ${MUTED(me)} AS muted,
    n.author
  FROM page JOIN public.forum_posts p ON p.id = page.id LEFT JOIN names n ON n.post_id = page.id
  ORDER BY p.id`;

/** Posts under a thread in the order they were written, without its first. */
export async function posts(
  tx: Tx,
  me: string,
  threadId: string,
  page: { cursor?: string | undefined; limit: number },
): Promise<PostRow[]> {
  const { rows } = await tx.execute<PostRow & Record<string, unknown>>(
    postRows(
      me,
      sql`SELECT x.id FROM public.forum_posts x WHERE x.thread_id = ${threadId}::uuid
        AND x.id <> ${threadId}::uuid ${page.cursor ? sql`AND x.id > ${page.cursor}::uuid` : sql``}
        ORDER BY x.id LIMIT ${page.limit}`,
    ),
  );
  return rows;
}

export async function postsById(tx: Tx, me: string, ids: readonly string[]): Promise<PostRow[]> {
  if (ids.length === 0) return [];
  const { rows } = await tx.execute<PostRow & Record<string, unknown>>(
    postRows(
      me,
      sql`SELECT x.id FROM public.forum_posts x WHERE x.id = ANY (${uuidArray(ids)}::uuid[])`,
    ),
  );
  return rows;
}

export type OwnPostRow = Omit<PostRow, "author" | "official" | "mine" | "muted"> &
  Pick<OwnForumPost, "kind" | "opening"> & { forumId: string; forumName: string | null };

/**
 * One's own, the newest first: for oneself only. Where each of them is comes
 * from app.own_forum_places: a request that is about no forum in particular
 * sees no thread in those on other subjects.
 */
export async function ownPosts(
  tx: Tx,
  me: string,
  page: { cursor?: string | undefined; limit: number; postId?: string | undefined },
): Promise<OwnPostRow[]> {
  const { rows } = await tx.execute<OwnPostRow & { question: unknown; within: unknown }>(sql`
    WITH page AS MATERIALIZED (SELECT ${POST}, p.forum_id AS "forumId", p.id = p.thread_id AS opening,
        -- An answer is known by the question it is under.
        CASE WHEN p.id <> p.thread_id THEN (SELECT q.title FROM public.forum_posts q
            WHERE q.id = p.thread_id AND q.hidden_ground IS NULL) END AS question,
        (SELECT t.kind FROM public.forum_threads t WHERE t.id = p.thread_id) AS within
      FROM public.forum_posts p
      WHERE p.author_person_id = ${me}::uuid
        ${page.cursor ? sql`AND p.id < ${page.cursor}::uuid` : sql``}
        ${page.postId ? sql`AND p.id = ${page.postId}::uuid` : sql``}
      ORDER BY p.id DESC LIMIT ${page.limit})
    SELECT page.*, w.forum_name AS "forumName", coalesce(w.thread_title, page.question, page.title) AS title,
      coalesce(w.thread_kind, page.within, 'question') AS kind
    FROM page LEFT JOIN app.own_forum_places(ARRAY(SELECT x.id FROM page x
      WHERE x.within IS NULL)) w ON w.post_id = page.id
    ORDER BY page.id DESC`);
  return rows.map(({ question: _, within: __, ...row }) => row);
}

// --- Writing --------------------------------------------------------------------------------------

/** One at a time for each writer: the same post sent twice, and the limits of a day. */
export async function lockWriter(tx: Tx, me: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('forum:' || ${me}, 0))`);
}

export interface WriterRow {
  /** The post was sent before, with the same `clientId`. */
  sent: { id: string; threadId: string } | null;
  accepted: number;
  threadsToday: number;
  /** Without messages in the chats, which have a limit of their own. */
  postsToday: number;
  inClub: boolean;
}
export async function writer(
  tx: Tx,
  me: string,
  /** A new thread in a forum, or a post in a thread. */
  place: { forumId: string } | { threadId: string },
  input: { clientId: string; clubId: string },
): Promise<WriterRow> {
  const forum =
    "forumId" in place
      ? sql`${place.forumId}::uuid`
      : sql`(SELECT t.forum_id FROM public.forum_threads t WHERE t.id = ${place.threadId}::uuid)`;
  const { rows } = await tx.execute<WriterRow & Record<string, unknown>>(sql`
    SELECT (SELECT jsonb_build_object('id', p.id, 'threadId', p.thread_id) FROM public.forum_posts p
        WHERE p.author_person_id = ${me}::uuid AND p.client_id = ${input.clientId}::uuid) AS sent,
      (SELECT coalesce(max(a.version), 0) FROM public.forum_rule_acceptances a
        WHERE a.person_id = ${me}::uuid) AS accepted,
      today.threads AS "threadsToday", today.posts AS "postsToday",
      ${input.clubId}::uuid = ANY (app.forum_clubs_of_mine(${forum})) AS "inClub"
    FROM (SELECT count(*) FILTER (WHERE p.id = p.thread_id)::int AS threads,
        count(*) FILTER (WHERE p.thread_id <> p.forum_id)::int AS posts
      FROM public.forum_posts p WHERE p.author_person_id = ${me}::uuid AND p.id > ${LAST_DAY}) today`);
  return rows[0]!;
}

export async function acceptRules(tx: Tx, me: string, version: number): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.forum_rule_acceptances (person_id, version) VALUES (${me}::uuid, ${version})
    ON CONFLICT (person_id, version) DO NOTHING RETURNING id`);
  return rows[0]?.id ?? null;
}

export async function insertThread(
  tx: Tx,
  values: { id: string; forumId: string; kind: ForumThreadKind },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.forum_threads (id, forum_id, kind)
    VALUES (${values.id}::uuid, ${values.forumId}::uuid, ${values.kind})`);
}

export async function insertPost(
  tx: Tx,
  values: {
    id: string;
    forumId: string;
    threadId: string;
    /** Null: from whoever runs the service. */
    author: { personId: string; clubId: string } | null;
    clientId: string;
    title: string | null;
    body: string;
  },
): Promise<void> {
  const { author } = values;
  await tx.execute(sql`
    INSERT INTO public.forum_posts
      (id, forum_id, thread_id, author_person_id, from_club_id, by_operator, client_id, title, body)
    VALUES (${values.id}::uuid, ${values.forumId}::uuid, ${values.threadId}::uuid,
      ${author?.personId ?? null}::uuid, ${author?.clubId ?? null}::uuid, ${author === null},
      ${values.clientId}::uuid, ${values.title}, ${values.body})`);
}

/** The thread as it can be written in: null when it is gone, hidden or without its question. */
export async function openThread(
  tx: Tx,
  threadId: string,
): Promise<{ forumId: string; kind: ForumThreadKind } | null> {
  const { rows } = await tx.execute<{ forumId: string; kind: ForumThreadKind }>(sql`
    SELECT t.forum_id AS "forumId", t.kind FROM public.forum_threads t
    JOIN public.forum_posts p ON p.id = t.id
    WHERE t.id = ${threadId}::uuid AND NOT t.hidden AND p.deleted_at IS NULL`);
  return rows[0] ?? null;
}

export interface PostState {
  id: string;
  threadId: string;
  forumId: string;
  official: boolean;
  mine: boolean;
  deleted: boolean;
  hidden: boolean;
}
/** A message in the forum's chat: the thread has the forum's own ID (migration 0228). */
export const inChat = (post: { threadId: string; forumId: string }): boolean =>
  post.threadId === post.forumId;
/** Null: not there, or not the caller's to know of. */
export async function postState(tx: Tx, me: string, postId: string): Promise<PostState | null> {
  const { rows } = await tx.execute<PostState & Record<string, unknown>>(sql`
    SELECT p.id, p.thread_id AS "threadId", p.forum_id AS "forumId", p.by_operator AS official,
      coalesce(p.author_person_id = ${me}::uuid, false) AS mine, p.deleted_at IS NOT NULL AS deleted,
      p.hidden_at IS NOT NULL AS hidden
    FROM public.forum_posts p WHERE p.id = ${postId}::uuid`);
  return rows[0] ?? null;
}

export async function updatePost(
  tx: Tx,
  postId: string,
  values: { title: string | undefined; body: string },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.forum_posts SET body = ${values.body}, edited_at = now()
      ${values.title === undefined ? sql`` : sql`, title = ${values.title}`}
    WHERE id = ${postId}::uuid AND deleted_at IS NULL`);
}

export async function deletePost(tx: Tx, postId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ deleted: boolean }>(
    sql`SELECT app.delete_forum_post(${postId}::uuid) AS deleted`,
  );
  return rows[0]?.deleted ?? false;
}

/** The pictures of a post, exactly these: false when one is not the caller's to use there. */
export async function setPictures(
  tx: Tx,
  me: string,
  target: { postId: string; forumId: string },
  pictures: readonly { id: string; alt: string | null }[],
): Promise<boolean> {
  const { postId, forumId } = target;
  await tx.execute(sql`
    DELETE FROM public.forum_pictures WHERE post_id = ${postId}::uuid
      AND id <> ALL (${uuidArray(pictures.map((p) => p.id))}::uuid[])`);
  if (pictures.length === 0) return true;
  const { rows } = await tx.execute<{ id: string }>(sql`
    UPDATE public.forum_pictures f SET post_id = ${postId}::uuid, sort_order = v.ord, alt = v.alt
    FROM jsonb_to_recordset(${JSON.stringify(pictures.map((p, ord) => ({ ...p, ord })))}::jsonb)
      AS v(id uuid, alt text, ord smallint)
    WHERE f.id = v.id AND f.forum_id = ${forumId}::uuid AND f.uploaded_by_person_id = ${me}::uuid
      AND f.status <> 'uploading' AND (f.post_id IS NULL OR f.post_id = ${postId}::uuid)
    RETURNING f.id`);
  return rows.length === pictures.length;
}

export async function pictureUploadsToday(tx: Tx, me: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.forum_pictures
    WHERE uploaded_by_person_id = ${me}::uuid AND created_at > now() - interval '1 day'`);
  return rows[0]!.n;
}
export async function insertPicture(
  tx: Tx,
  p: { id: string; forumId: string; me: string; contentType: string; size: number },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.forum_pictures (id, forum_id, uploaded_by_person_id, content_type, size)
    VALUES (${p.id}::uuid, ${p.forumId}::uuid, ${p.me}::uuid, ${p.contentType}, ${p.size})`);
}
export async function lockUpload(
  tx: Tx,
  me: string,
  pictureId: string,
): Promise<PictureRow["status"] | null> {
  const { rows } = await tx.execute<{ status: PictureRow["status"] }>(sql`
    SELECT status FROM public.forum_pictures
    WHERE id = ${pictureId}::uuid AND uploaded_by_person_id = ${me}::uuid FOR UPDATE`);
  return rows[0]?.status ?? null;
}
export async function markProcessing(tx: Tx, pictureId: string): Promise<void> {
  await tx.execute(
    sql`UPDATE public.forum_pictures SET status = 'processing' WHERE id = ${pictureId}::uuid`,
  );
}

export async function vote(tx: Tx, me: string, threadId: string): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.forum_votes (thread_id, person_id) VALUES (${threadId}::uuid, ${me}::uuid)
    ON CONFLICT (thread_id, person_id) DO NOTHING`);
}
export async function takeVoteBack(tx: Tx, me: string, threadId: string): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.forum_votes WHERE thread_id = ${threadId}::uuid AND person_id = ${me}::uuid`);
}

/** False: not an answer that is there, to a question. */
export async function markHelped(tx: Tx, threadId: string, postId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE public.forum_threads t SET helped_post_id = ${postId}::uuid, helped_at = now(), looked_at = NULL
    WHERE t.id = ${threadId}::uuid AND t.kind = 'question' AND EXISTS (
      SELECT 1 FROM public.forum_posts p WHERE p.id = ${postId}::uuid AND p.thread_id = t.id
        AND p.id <> t.id AND p.deleted_at IS NULL AND p.hidden_at IS NULL)
    RETURNING t.id`);
  return rows.length > 0;
}
export async function clearHelped(tx: Tx, threadId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE public.forum_threads SET helped_post_id = NULL, helped_at = NULL, looked_at = NULL
    WHERE id = ${threadId}::uuid AND helped_post_id IS NOT NULL RETURNING id`);
  return rows.length > 0;
}

// --- Reports, hidden authors and decisions about oneself --------------------------------------------

export async function reportsToday(tx: Tx, me: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.forum_reports
    WHERE reporter_person_id = ${me}::uuid AND id > ${LAST_DAY}`);
  return rows[0]!.n;
}
/** Null: the caller's report of the post waits already. */
export async function insertReport(
  tx: Tx,
  me: string,
  values: { postId: string; ground: ForumGround; body: string | null },
): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.forum_reports (forum_id, post_id, about_person_id, reporter_person_id, ground, body)
    SELECT p.forum_id, p.id, p.author_person_id, ${me}::uuid, ${values.ground}, ${values.body}
    FROM public.forum_posts p WHERE p.id = ${values.postId}::uuid
    ON CONFLICT (post_id, reporter_person_id) WHERE closed_at IS NULL DO NOTHING RETURNING id`);
  return rows[0]?.id ?? null;
}

/** False: there is nobody to hide (whoever runs the service, a deleted post, oneself). */
export async function muteAuthor(tx: Tx, me: string, postId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    INSERT INTO public.forum_muted_authors (person_id, muted_person_id, post_id)
    SELECT ${me}::uuid, p.author_person_id, p.id FROM public.forum_posts p
    WHERE p.id = ${postId}::uuid AND p.author_person_id <> ${me}::uuid
    ON CONFLICT (person_id, muted_person_id) DO UPDATE SET post_id = excluded.post_id RETURNING id`);
  return rows.length > 0;
}
export async function mutedAuthors(
  tx: Tx,
  me: string,
  page: { cursor?: string | undefined; limit: number },
): Promise<{ id: string; since: string; author: ForumAuthorRow | null }[]> {
  const { rows } = await tx.execute<{
    id: string;
    since: string;
    author: ForumAuthorRow | null;
  }>(sql`
    WITH page AS MATERIALIZED (
      SELECT m.id, m.post_id, m.created_at FROM public.forum_muted_authors m
      WHERE m.person_id = ${me}::uuid ${page.cursor ? sql`AND m.id < ${page.cursor}::uuid` : sql``}
      ORDER BY m.id DESC LIMIT ${page.limit}),
    names AS MATERIALIZED (SELECT * FROM app.forum_authors(ARRAY(
      SELECT post_id FROM page WHERE post_id IS NOT NULL)))
    SELECT page.id, ${iso(sql`page.created_at`)} AS since, n.author
    FROM page LEFT JOIN names n ON n.post_id = page.post_id ORDER BY page.id DESC`);
  return rows;
}
export async function showAuthor(tx: Tx, me: string, id: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    DELETE FROM public.forum_muted_authors WHERE id = ${id}::uuid AND person_id = ${me}::uuid
    RETURNING id`);
  return rows.length > 0;
}

export async function ownDecisions(
  tx: Tx,
  me: string,
  page: { cursor?: string | undefined; limit: number },
): Promise<ForumDecision[]> {
  const { rows } = await tx.execute<ForumDecision & Record<string, unknown>>(sql`
    SELECT ${DECISION},
      CASE WHEN d.forum_id <> (SELECT app.product_forum())
        THEN app.forum_decision_name(d.id) END AS "forumName"
    FROM public.forum_decisions d
    WHERE d.person_id = ${me}::uuid ${page.cursor ? sql`AND d.id < ${page.cursor}::uuid` : sql``}
    ORDER BY d.id DESC LIMIT ${page.limit}`);
  return rows.map(whereItIs);
}
/** Whether it was the caller's decision, still in force and not objected to before. */
export async function object(tx: Tx, me: string, id: string, body: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE public.forum_decisions SET objection = ${body}, objected_at = now()
    WHERE id = ${id}::uuid AND person_id = ${me}::uuid AND objected_at IS NULL AND ended_at IS NULL
      AND (until IS NULL OR until > now()) RETURNING id`);
  return rows.length > 0;
}

// --- Whoever runs the service --------------------------------------------------------------------------

/** What waits for a moderator, counted to 100 at most; for the console's first page too (null without the capability). */
export const FORUM_WAITING = sql.raw("app.forum_waiting()");
export interface ForumWaiting {
  reports: number;
  urgent: number;
  objections: number;
  answers: number;
  /** Forums on other subjects with nobody left who moderates. */
  unmoderated: number;
}

export async function opsForum(tx: Tx): Promise<
  | (ForumWaiting & {
      id: string;
      reach: ForumReach;
      moderators: number;
      clubs: { id: string; name: string }[];
      subjects: boolean;
    })
  | null
> {
  const { rows } = await tx.execute<{
    id: string;
    reach: ForumReach;
    moderators: number;
    clubs: { id: string; name: string }[];
    subjects: boolean;
    waiting: ForumWaiting | null;
  }>(sql`
    WITH lookup AS MATERIALIZED (SELECT set_config('app.lookup', 'ops_forum', true))
    SELECT f.id, f.reach, f.subjects_on AS subjects, app.forum_moderators() AS moderators, ${FORUM_WAITING} AS waiting,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) ORDER BY c.name), '[]')
        FROM public.forum_clubs x JOIN public.clubs c ON c.id = x.open_to_club_id
        WHERE x.forum_id = f.id) AS clubs
    FROM lookup, public.forums f WHERE f.kind = 'product'`);
  const row = rows[0];
  if (!row?.waiting) return null;
  const { waiting, ...rest } = row;
  return { ...rest, ...waiting };
}

/** So many at most are found by a name. */
const CLUBS_FOUND = 20;
const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);
export async function findClubs(
  tx: Tx,
  forumId: string,
  q: string,
): Promise<{ id: string; name: string; chosen: boolean }[]> {
  await tx.execute(sql`SELECT set_config('app.lookup', 'ops_forum', true)`);
  const { rows } = await tx.execute<{ id: string; name: string; chosen: boolean }>(sql`
    SELECT c.id, c.name, EXISTS (SELECT 1 FROM public.forum_clubs x
      WHERE x.forum_id = ${forumId}::uuid AND x.open_to_club_id = c.id) AS chosen
    FROM public.clubs c WHERE c.name ILIKE ${`%${escapeLike(q)}%`}
    ORDER BY c.name, c.id LIMIT ${CLUBS_FOUND}`);
  return rows;
}

export async function setReach(tx: Tx, forumId: string, reach: ForumReach): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE public.forums SET reach = ${reach} WHERE id = ${forumId}::uuid AND reach <> ${reach}
    RETURNING id`);
  return rows.length > 0;
}
/** False: it was so already, or there is no such club. */
export async function setClub(
  tx: Tx,
  forumId: string,
  clubId: string,
  on: boolean,
): Promise<boolean> {
  await tx.execute(sql`SELECT set_config('app.lookup', 'ops_forum', true)`);
  const { rows } = await tx.execute(
    on
      ? sql`INSERT INTO public.forum_clubs (forum_id, open_to_club_id)
          SELECT ${forumId}::uuid, c.id FROM public.clubs c WHERE c.id = ${clubId}::uuid
          ON CONFLICT (forum_id, open_to_club_id) DO NOTHING RETURNING id`
      : sql`DELETE FROM public.forum_clubs WHERE forum_id = ${forumId}::uuid
          AND open_to_club_id = ${clubId}::uuid RETURNING id`,
  );
  return rows.length > 0;
}

/** The operators' queue, or that of one forum with its own moderators. */
export type Queue = string | null;
const inQueue = (queue: Queue, alias: SQL) =>
  queue === null ? sql`${alias}.to_operators` : sql`${alias}.forum_id = ${queue}::uuid`;
/** Which forum it is: only among the operators', who have those of all forums in one. */
const FORUM_OF = (alias: SQL) => sql`(SELECT jsonb_build_object('id', f.id, 'name', f.name)
  FROM public.forums f WHERE f.id = ${alias}.forum_id) AS forum`;

export type ReportRow = Omit<OpsForumReport, "post"> & { postId: string | null };
/** What waits, a child at risk first; or the closed ones, the newest first. */
export async function reports(
  tx: Tx,
  queue: Queue,
  page: { closed: boolean; cursor?: string | undefined; limit: number },
): Promise<ReportRow[]> {
  const { closed, cursor } = page;
  const { rows } = await tx.execute<ReportRow & Record<string, unknown>>(sql`
    SELECT r.id, r.ground, r.body, ${iso(sql`r.created_at`)} AS at, r.urgent, r.outcome,
      ${iso(sql`r.closed_at`)} AS "closedAt", r.post_id AS "postId", ${FORUM_OF(sql`r`)}
    FROM public.forum_reports r
    WHERE ${inQueue(queue, sql`r`)} AND r.closed_at IS ${closed ? sql`NOT NULL` : sql`NULL`}
      ${
        cursor
          ? closed
            ? sql`AND (r.closed_at, r.id) < ((SELECT c.closed_at FROM public.forum_reports c
                WHERE c.id = ${cursor}::uuid), ${cursor}::uuid)`
            : sql`AND (NOT r.urgent, r.id) > ((SELECT NOT c.urgent FROM public.forum_reports c
                WHERE c.id = ${cursor}::uuid), ${cursor}::uuid)`
          : sql``
      }
    ORDER BY ${closed ? sql`r.closed_at DESC, r.id DESC` : sql`r.urgent DESC, r.id`} LIMIT ${page.limit}`);
  return rows;
}
export async function reportPost(
  tx: Tx,
  queue: Queue,
  reportId: string,
): Promise<{ postId: string | null } | null> {
  const { rows } = await tx.execute<{ postId: string | null }>(sql`
    SELECT r.post_id AS "postId" FROM public.forum_reports r
    WHERE r.id = ${reportId}::uuid AND ${inQueue(queue, sql`r`)} AND r.closed_at IS NULL FOR UPDATE`);
  return rows[0] ?? null;
}
/** Every open report of the post (or the one, when the post is gone) gets the same answer. */
export async function closeReports(
  tx: Tx,
  me: string,
  which: { postId: string } | { reportId: string },
  outcome: "hidden" | "kept" | "gone",
): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    UPDATE public.forum_reports SET outcome = ${outcome}, closed_at = now(), closed_by_person_id = ${me}::uuid
    WHERE closed_at IS NULL
      AND ${"postId" in which ? sql`post_id = ${which.postId}::uuid` : sql`id = ${which.reportId}::uuid`}
    RETURNING id`);
  return rows.map((r) => r.id);
}

/** Hides or shows a post; the thread goes from the lists with its question. */
export async function setHidden(
  tx: Tx,
  postId: string,
  ground: ForumGround | null,
): Promise<{ id: string; threadId: string; forumId: string } | null> {
  const { rows } = await tx.execute<{ id: string; threadId: string; forumId: string }>(sql`
    UPDATE public.forum_posts SET hidden_ground = ${ground}, hidden_at = ${ground ? sql`now()` : sql`NULL`}
    WHERE id = ${postId}::uuid AND deleted_at IS NULL
    RETURNING id, thread_id AS "threadId", forum_id AS "forumId"`);
  await tx.execute(sql`
    UPDATE public.forum_threads SET hidden = ${ground !== null} WHERE id = ${postId}::uuid`);
  return rows[0] ?? null;
}

export async function insertDecision(
  tx: Tx,
  me: string,
  values: {
    id: string;
    kind: ForumDecision["kind"];
    postId: string;
    ground: ForumGround;
    reason: string;
    days: number | null;
  },
): Promise<void> {
  if (values.kind === "shut_out") {
    // The new one replaces what holds now.
    await tx.execute(sql`
      UPDATE public.forum_decisions d SET ended_at = now()
      FROM public.forum_posts p WHERE p.id = ${values.postId}::uuid AND d.person_id = p.author_person_id
        AND d.forum_id = p.forum_id AND d.kind = 'shut_out' AND d.ended_at IS NULL`);
  }
  await tx.execute(sql`
    INSERT INTO public.forum_decisions
      (id, forum_id, kind, post_id, person_id, ground, reason, made_by_person_id, until)
    SELECT ${values.id}::uuid, p.forum_id, ${values.kind}, p.id, p.author_person_id, ${values.ground},
      ${values.reason}, ${me}::uuid, now() + make_interval(days => ${values.days}::int)
    FROM public.forum_posts p WHERE p.id = ${values.postId}::uuid`);
}

export type DecisionRow = ForumDecision & {
  objection: string | null;
  byOperator: boolean;
  mine: boolean;
};
export async function decisions(
  tx: Tx,
  me: string,
  queue: Queue,
  page: { objections: boolean; cursor?: string | undefined; limit: number },
): Promise<DecisionRow[]> {
  const { objections, cursor } = page;
  const { rows } = await tx.execute<DecisionRow & Record<string, unknown>>(sql`
    SELECT ${DECISION}, d.objection, d.made_by_person_id = ${me}::uuid AS mine,
      d.by_operator AS "byOperator", ${FORUM_OF(sql`d`)}
    FROM public.forum_decisions d
    WHERE ${inQueue(queue, sql`d`)} AND d.person_id IS DISTINCT FROM ${me}::uuid
      ${objections ? sql`AND d.objected_at IS NOT NULL AND d.answered_at IS NULL` : sql``}
      ${cursor ? sql`AND d.id ${objections ? sql`>` : sql`<`} ${cursor}::uuid` : sql``}
    ORDER BY d.id ${objections ? sql`` : sql`DESC`} LIMIT ${page.limit}`);
  return rows.map(whereItIs);
}
export interface DecisionState {
  kind: ForumDecision["kind"];
  postId: string | null;
  mine: boolean;
  objected: boolean;
  answered: boolean;
  ended: boolean;
}
export async function lockDecision(
  tx: Tx,
  me: string,
  queue: Queue,
  id: string,
): Promise<DecisionState | null> {
  const { rows } = await tx.execute<DecisionState & Record<string, unknown>>(sql`
    SELECT d.kind, d.post_id AS "postId", d.made_by_person_id = ${me}::uuid AS mine,
      d.objected_at IS NOT NULL AS objected, d.answered_at IS NOT NULL AS answered,
      (d.ended_at IS NOT NULL OR coalesce(d.until < now(), false)) AS ended
    FROM public.forum_decisions d
    WHERE d.id = ${id}::uuid AND ${inQueue(queue, sql`d`)} AND d.person_id IS DISTINCT FROM ${me}::uuid FOR UPDATE`);
  return rows[0] ?? null;
}
export async function answerObjection(
  tx: Tx,
  me: string,
  id: string,
  values: { answer: string; undone: boolean },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.forum_decisions SET answer = ${values.answer}, answered_at = now(),
      answered_by_person_id = ${me}::uuid
      ${values.undone ? sql`, ended_at = coalesce(ended_at, now())` : sql``}
    WHERE id = ${id}::uuid`);
}
export async function endDecision(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.forum_decisions SET ended_at = now() WHERE id = ${id}::uuid AND ended_at IS NULL`);
}
/** Undone: who was taken away is a member again (app.restore_forum_member). */
export async function restoreMember(tx: Tx, decisionId: string): Promise<void> {
  await tx.execute(sql`SELECT app.restore_forum_member(${decisionId}::uuid)`);
}
/** The forum of a post, whoever asks. */
export async function forumOfPost(tx: Tx, postId: string): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string | null }>(
    sql`SELECT app.forum_facts(NULL, NULL, ${postId}::uuid) ->> 'forumId' AS id`,
  );
  return rows[0]?.id ?? null;
}
/** Whether the author of the post is one of the forum's moderators; for its moderators. */
export async function byModerator(tx: Tx, postId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.forum_posts p JOIN public.forum_members m
      ON m.person_id = p.author_person_id AND m.forum_id = p.forum_id AND m.moderator
    WHERE p.id = ${postId}::uuid`);
  return rows.length > 0;
}
/** Who was taken away, of these decisions: for the moderators of the forum (app.forum_taken_away). */
export async function takenAway(
  tx: Tx,
  decisionIds: readonly string[],
): Promise<Map<string, ForumAuthorRow | null>> {
  const { rows } = await tx.execute<{ id: string; author: ForumAuthorRow | null }>(sql`
    SELECT decision_id AS id, author FROM app.forum_taken_away(${uuidArray(decisionIds)}::uuid[])`);
  return new Map(rows.map((r) => [r.id, r.author]));
}
/** The decision that hides a post, when one does. */
export async function hidingDecision(tx: Tx, postId: string): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT id FROM public.forum_decisions WHERE post_id = ${postId}::uuid AND kind = 'hidden'
      AND ended_at IS NULL ORDER BY id DESC LIMIT 1`);
  return rows[0]?.id ?? null;
}

export async function answersToLookAt(
  tx: Tx,
  page: { cursor?: string | undefined; limit: number },
): Promise<
  {
    threadId: string;
    title: string | null;
    helpedAt: string;
    lookedAt: string | null;
    postId: string;
  }[]
> {
  const { cursor } = page;
  const { rows } = await tx.execute<{
    threadId: string;
    title: string | null;
    helpedAt: string;
    lookedAt: string | null;
    postId: string;
  }>(sql`
    SELECT t.id AS "threadId", (SELECT p.title FROM public.forum_posts p WHERE p.id = t.id) AS title,
      ${iso(sql`t.helped_at`)} AS "helpedAt", ${iso(sql`t.looked_at`)} AS "lookedAt",
      t.helped_post_id AS "postId"
    FROM public.forum_threads t
    WHERE t.forum_id = (SELECT f.id FROM public.forums f WHERE f.kind = 'product')
      AND t.helped_post_id IS NOT NULL
      AND coalesce(t.looked_at, t.helped_at) < now() - interval '1 year'
      ${
        cursor
          ? sql`AND (coalesce(t.looked_at, t.helped_at), t.id) > ((SELECT coalesce(c.looked_at, c.helped_at)
              FROM public.forum_threads c WHERE c.id = ${cursor}::uuid), ${cursor}::uuid)`
          : sql``
      }
    ORDER BY coalesce(t.looked_at, t.helped_at), t.id LIMIT ${page.limit}`);
  return rows;
}
export async function lookedAt(tx: Tx, threadId: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE public.forum_threads SET looked_at = now()
    WHERE id = ${threadId}::uuid AND helped_post_id IS NOT NULL RETURNING id`);
  return rows.length > 0;
}
export async function officialSent(
  tx: Tx,
  clientId: string,
): Promise<{ id: string; threadId: string } | null> {
  const { rows } = await tx.execute<{ id: string; threadId: string }>(sql`
    SELECT id, thread_id AS "threadId" FROM public.forum_posts
    WHERE by_operator AND client_id IS NOT NULL AND client_id = ${clientId}::uuid`);
  return rows[0] ?? null;
}
export async function productForum(tx: Tx): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(
    sql`SELECT id FROM public.forums WHERE kind = 'product'`,
  );
  return rows[0]!.id;
}
