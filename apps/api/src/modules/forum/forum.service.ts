// SPDX-License-Identifier: AGPL-3.0-only
// The forum (P3.42 part B, ADR 0104, docs/dpia-forum.md): what adults of
// different clubs ask, wish and answer. Who reads and who writes is decided by
// the endpoint's policy and, on its own, by row-level security.
// - An author is a name and a club, by PersonPresenter.forumAuthor, for the
//   posts asked for. No ID of a person is answered, and no list by author but
//   one's own.
// - A deleted post says that it was there and nothing else. A hidden one is
//   read by its author and the moderators only.
// - That somebody voted, reported or hid an author is neither audited nor
//   told: nobody is to be shown it.
// Moderating is in forum-moderation.service.ts.

import { type ActorContext, audit, type Database, outbox, type Tx } from "@laganda/db";
import { isSwitchedOn, type Switch } from "@laganda/server-kit/features";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  type CreateForumPostInput,
  CreateForumPostSchema,
  type CreateForumThreadInput,
  CreateForumThreadSchema,
  type Forum,
  FORUM_CHAT_MESSAGE_MAX,
  FORUM_DAILY,
  FORUM_PICTURE_SIZES,
  FORUM_RULES_VERSION,
  forumAlikeWords,
  type ForumDecisionPage,
  type ForumHiddenAuthorPage,
  type ForumPicture,
  forumPictureObjectKey,
  type ForumPictureSize,
  forumPictureUploadKey,
  type ForumPost,
  type ForumPostsQuery,
  type ForumSearchQuery,
  forumSearchWords,
  type ForumThread,
  type ForumThreadPage,
  type ForumThreadsQuery,
  type ForumThreadSummary,
  type ForumWritten,
  type OwnForumPostPage,
  type OwnForumPostsQuery,
  type PictureUploadStarted,
  type ReportForumPostInput,
  ReportForumPostSchema,
  type StartForumPictureInput,
  StartForumPictureSchema,
  type UpdateForumPostInput,
  UpdateForumPostSchema,
  uuidv7,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import { PersonPresenter } from "../authorization/index.ts";
import type { RealtimePublisher } from "../realtime/index.ts";
import * as repo from "./forum.repository.ts";

const DAY_SECONDS = 24 * 60 * 60;
/** An upload link is valid this long. */
const UPLOAD_SECONDS = 15 * 60;
export const FORUM_POST = "forum_post";

export interface ForumDependencies {
  storage: ObjectStorage | null;
  /** FEATURE_FORUM: off until section 9 of docs/dpia-forum.md is done. */
  switchedOn: Switch;
  /** To those who have a forum's chat open (part C2). */
  publisher?: RealtimePublisher | undefined;
}

/**
 * The caller, and the forum on another subject that the request is about: with
 * it row-level security shows one that is open to everybody, and lets a member
 * write there. Nothing in another such forum is written or, unless they are a
 * member, read (app.readable_forums, migration 0227).
 */
export type ForumContext = ActorContext & { subjectForumId?: string | undefined };
/** Every transaction about a forum. */
export function inForum<T>(
  db: Database,
  context: ForumContext,
  act: (tx: Tx) => Promise<T>,
): Promise<T> {
  const { subjectForumId } = context;
  return db.withActor(context, async (tx) => {
    if (subjectForumId !== undefined) await repo.aboutForum(tx, subjectForumId);
    return act(tx);
  });
}

type Page = { cursor?: string | undefined; limit: number };
export function pageOf<T extends { id: string }>(rows: readonly T[], limit: number) {
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
}

export class ForumService {
  private readonly db: Database;
  private readonly deps: ForumDependencies;

  constructor(db: Database, deps: ForumDependencies) {
    this.db = db;
    this.deps = deps;
  }

  /** The addresses under /me have no resource to be refused: without a forum they are not there. */
  private assertOn(): void {
    if (!isSwitchedOn(this.deps.switchedOn)) throw new DomainError("not_found");
  }

  // --- Reading ------------------------------------------------------------------------------

  /** The forums the caller reads. For everybody else there is no such address. */
  forums(context: ActorContext): Promise<{ items: Forum[] }> {
    this.assertOn();
    return this.db.withActor(context, async (tx) => {
      const rows = await repo.forums(tx, actorPersonId(context));
      if (rows.length === 0) throw new DomainError("not_found");
      return {
        items: rows.map(({ accepted, ...forum }) => ({
          ...forum,
          rulesVersion: FORUM_RULES_VERSION,
          rulesAccepted: accepted >= FORUM_RULES_VERSION,
        })),
      };
    });
  }

  threads(
    context: ForumContext,
    forumId: string,
    query: ForumThreadsQuery,
  ): Promise<ForumThreadPage> {
    return inForum(this.db, context, async (tx) => {
      const rows = await repo.threads(tx, actorPersonId(context), forumId, {
        ...query,
        limit: query.limit + 1,
      });
      const { items, nextCursor } = pageOf(rows, query.limit);
      return { items: items.filter((r) => !r.muted).map(threadSummary), nextCursor };
    });
  }

  search(
    context: ForumContext,
    forumId: string,
    query: ForumSearchQuery,
  ): Promise<ForumThreadPage> {
    const any = query.alike !== undefined;
    const words = any ? forumAlikeWords(query.q) : forumSearchWords(query.q);
    return inForum(this.db, context, async (tx) => {
      const { limit } = query;
      const rows = await repo.search(tx, actorPersonId(context), forumId, words, { any, limit });
      return { items: rows.filter((r) => !r.muted).map(threadSummary), nextCursor: null };
    });
  }

  thread(
    context: ForumContext,
    threadId: string,
    query: ForumPostsQuery,
    options: { moderates: boolean },
  ): Promise<ForumThread> {
    const me = actorPersonId(context);
    return inForum(this.db, context, async (tx) => {
      const row = await repo.thread(tx, me, threadId);
      if (!row) throw new DomainError("not_found");
      const first = [threadId, ...(row.helpedPostId ? [row.helpedPostId] : [])];
      const top = new Map((await repo.postsById(tx, me, first)).map((p) => [p.id, p]));
      const { items, nextCursor } = pageOf(
        await repo.posts(tx, me, threadId, { ...query, limit: query.limit + 1 }),
        query.limit,
      );
      const opening = this.post(top.get(threadId)!, options);
      const helped = row.helpedPostId ? top.get(row.helpedPostId) : undefined;
      const { forumId, voted } = row;
      return {
        ...threadSummary(row),
        // A hidden question's title is as hidden as its text.
        title: opening.state === "shown" || opening.body !== null ? row.title : null,
        forumId,
        voted,
        opening,
        helpedPost:
          helped && !helped.hiddenGround && !helped.muted ? this.post(helped, options) : null,
        posts: items.map((p) => this.post(p, options)),
        nextCursor,
      };
    });
  }

  /** A post as the caller reads it: what is hidden by a moderator only for its author and them. */
  post(row: repo.PostRow, { moderates }: { moderates: boolean }): ForumPost {
    const { id, at, editedAt, hiddenGround, official, mine } = row;
    const state = row.deleted
      ? "deleted"
      : hiddenGround
        ? "hidden"
        : row.muted && !moderates
          ? "muted"
          : "shown";
    const readable = state === "shown" || (state === "hidden" && (mine || moderates));
    return {
      id,
      at,
      editedAt,
      state,
      hiddenGround,
      body: readable ? row.body : null,
      pictures: readable ? this.pictures(row.pictures) : [],
      author: readable && !official ? PersonPresenter.forumAuthor(row.author) : null,
      official,
      mine,
    };
  }

  /** Links signed at the start of the day, so that a browser keeps the image all day. */
  private pictures(rows: readonly repo.PictureRow[]): ForumPicture[] {
    const { storage } = this.deps;
    // eslint-disable-next-line laganda/no-utc-today -- a day-long bucket that keeps a signed address the same, nobody's date
    const signedAt = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    return rows.flatMap(({ status, ...p }) => {
      if (status === "uploading") return [];
      const url = (size: ForumPictureSize) =>
        storage!.presignView(forumPictureObjectKey(p.id, size), {
          expiresSeconds: 2 * DAY_SECONDS,
          signedAt,
        });
      const [small, large] = Object.keys(FORUM_PICTURE_SIZES) as [
        ForumPictureSize,
        ForumPictureSize,
      ];
      const urls = storage && status === "ready" ? { small: url(small), large: url(large) } : null;
      return [{ ...p, status, urls }];
    });
  }

  // --- Writing ------------------------------------------------------------------------------------

  /** What every new post needs; answers with the post when it was sent before. */
  private async prepare(
    tx: Tx,
    me: string,
    input: { clientId: string; clubId: string; acceptRules?: number | undefined },
    place: { forumId: string } | { threadId: string },
  ): Promise<ForumWritten | null> {
    await repo.lockWriter(tx, me);
    const writer = await repo.writer(tx, me, place, input);
    if (writer.sent) return writer.sent;
    if (!writer.inClub) throw new DomainError("forum_club_unknown");
    if (
      writer.postsToday >= FORUM_DAILY.posts ||
      ("forumId" in place && writer.threadsToday >= FORUM_DAILY.threads)
    ) {
      throw new DomainError("forum_daily_limit");
    }
    await this.acceptRules(tx, me, writer.accepted, input);
    return null;
  }

  /** The rules, or their newest version, are accepted with the first thing one writes. */
  async acceptRules(
    tx: Tx,
    me: string,
    accepted: number,
    input: { acceptRules?: number | undefined },
  ): Promise<void> {
    if (accepted >= FORUM_RULES_VERSION) return;
    if (input.acceptRules !== FORUM_RULES_VERSION) throw new DomainError("forum_rules_required");
    const id = await repo.acceptRules(tx, me, FORUM_RULES_VERSION);
    if (id) {
      await audit.record(tx, {
        action: "forum.rules.accepted",
        resourceType: "forum_rule_acceptance",
        resourceId: id,
      });
    }
  }

  /** After the transaction: a message in a forum's chat is not as it was. */
  async messageChanged(post: { id: string; threadId: string; forumId: string } | null) {
    if (!post || !repo.inChat(post)) return;
    await this.deps.publisher?.toForumChat(post.forumId, {
      type: "forum_chat.message.updated",
      forumId: post.forumId,
      messageId: post.id,
    });
  }

  private async setPictures(
    tx: Tx,
    me: string,
    target: { postId: string; forumId: string },
    pictures: readonly { id: string; alt: string | null }[],
  ): Promise<void> {
    if (!(await repo.setPictures(tx, me, target, pictures))) {
      throw new DomainError("forum_picture_unknown");
    }
  }

  private created(tx: Tx, id: string): Promise<void> {
    return audit.record(tx, {
      action: "forum.post.created",
      resourceType: FORUM_POST,
      resourceId: id,
    });
  }

  createThread(
    context: ForumContext,
    forumId: string,
    input: CreateForumThreadInput,
  ): Promise<ForumWritten> {
    const data = parseInput(CreateForumThreadSchema, input);
    const me = actorPersonId(context);
    return inForum(this.db, context, async (tx) => {
      const sent = await this.prepare(tx, me, data, { forumId });
      if (sent) return sent;
      const id = uuidv7();
      const subject = context.subjectForumId !== undefined;
      if (data.kind !== "question" && subject !== (data.kind === "conversation")) {
        throw new DomainError("forum_kind_not_here");
      }
      const { kind, title, body, clientId, clubId, pictures } = data;
      await repo.insertThread(tx, { id, forumId, kind });
      const author = { personId: me, clubId };
      await repo.insertPost(tx, { id, forumId, threadId: id, author, clientId, title, body });
      await this.setPictures(tx, me, { postId: id, forumId }, pictures);
      await this.created(tx, id);
      return { id, threadId: id };
    });
  }

  answer(
    context: ForumContext,
    threadId: string,
    input: CreateForumPostInput,
  ): Promise<ForumWritten> {
    const data = parseInput(CreateForumPostSchema, input);
    const me = actorPersonId(context);
    return inForum(this.db, context, async (tx) => {
      const sent = await this.prepare(tx, me, data, { threadId });
      if (sent) return sent;
      const { body, clientId, clubId, pictures } = data;
      return this.writeAnswer(tx, me, threadId, {
        body,
        clientId,
        pictures,
        author: { personId: me, clubId },
      });
    });
  }

  /** An answer by a person, or from whoever runs the service (`author`: null). */
  async writeAnswer(
    tx: Tx,
    me: string,
    threadId: string,
    values: {
      author: { personId: string; clubId: string } | null;
      clientId: string;
      body: string;
      pictures: readonly { id: string; alt: string | null }[];
    },
  ): Promise<ForumWritten> {
    const thread = await repo.openThread(tx, threadId);
    if (!thread) throw new DomainError("forum_post_gone");
    const { forumId } = thread;
    const id = uuidv7();
    const { pictures, ...rest } = values;
    await repo.insertPost(tx, { ...rest, id, forumId, threadId, title: null });
    await this.setPictures(tx, me, { postId: id, forumId }, pictures);
    await this.created(tx, id);
    await outbox.publish(tx, "forum.post.written", { postId: id });
    return { id, threadId };
  }

  /** One's own post, or one from whoever runs the service (`official`). */
  async updatePost(
    context: ForumContext,
    postId: string,
    input: UpdateForumPostInput,
    options: { official?: boolean } = {},
  ): Promise<void> {
    const { title, body, pictures } = parseInput(UpdateForumPostSchema, input);
    const me = actorPersonId(context);
    const changed = await inForum(this.db, context, async (tx) => {
      const post = await this.changeable(tx, me, postId, options);
      const chat = repo.inChat(post);
      // Text only there (docs/dpia-forum.md, G5).
      if (chat && (pictures.length > 0 || body.length > FORUM_CHAT_MESSAGE_MAX)) {
        throw new DomainError("invalid_input");
      }
      await repo.updatePost(tx, postId, {
        title: post.threadId === postId ? title : undefined,
        body,
      });
      if (!chat) await this.setPictures(tx, me, { postId, forumId: post.forumId }, pictures);
      await audit.record(tx, {
        action: "forum.post.changed",
        resourceType: FORUM_POST,
        resourceId: postId,
        changedFields: ["body"],
      });
      return post;
    });
    await this.messageChanged(changed);
  }

  private async changeable(
    tx: Tx,
    me: string,
    postId: string,
    { official = false }: { official?: boolean },
  ): Promise<repo.PostState> {
    const post = await repo.postState(tx, me, postId);
    if (!post || post.deleted || !(official ? post.official : post.mine)) {
      throw new DomainError("not_found");
    }
    return post;
  }

  /** At any time, also when it is hidden or the author no longer writes (R6). */
  async deletePost(
    context: ForumContext,
    postId: string,
    options: { official?: boolean } = {},
  ): Promise<void> {
    const deleted = await inForum(this.db, context, async (tx) => {
      const post = await this.changeable(tx, actorPersonId(context), postId, options);
      if (!(await repo.deletePost(tx, postId))) throw new DomainError("not_found");
      await audit.record(tx, {
        action: "forum.post.deleted",
        resourceType: FORUM_POST,
        resourceId: postId,
      });
      return post;
    });
    await this.messageChanged(deleted);
  }

  vote(context: ForumContext, threadId: string, on: boolean): Promise<void> {
    const me = actorPersonId(context);
    return inForum(this.db, context, async (tx) => {
      if (!on) return repo.takeVoteBack(tx, me, threadId);
      const thread = await repo.openThread(tx, threadId);
      if (!thread) throw new DomainError("forum_post_gone");
      if (thread.kind !== "wish") throw new DomainError("forum_not_a_wish");
      await repo.vote(tx, me, threadId);
    });
  }

  /** Whoever asked says which answer helped (null: none after all); the policy knows who that is. */
  markHelped(context: ForumContext, threadId: string, postId: string | null): Promise<void> {
    return inForum(this.db, context, async (tx) => {
      const changed = postId
        ? await repo.markHelped(tx, threadId, postId)
        : await repo.clearHelped(tx, threadId);
      if (!changed) {
        if (postId) throw new DomainError("forum_not_an_answer");
        return;
      }
      await audit.record(tx, {
        action: "forum.answer.marked",
        resourceType: "forum_thread",
        resourceId: threadId,
        changedFields: ["helped_post_id"],
      });
    });
  }

  // --- Pictures ---------------------------------------------------------------------------------------

  startPicture(
    context: ForumContext,
    forumId: string,
    input: StartForumPictureInput,
  ): Promise<PictureUploadStarted> {
    const { storage } = this.deps;
    if (!storage) throw new DomainError("pictures_storage_unavailable");
    const { contentType, size } = parseInput(StartForumPictureSchema, input);
    const me = actorPersonId(context);
    return inForum(this.db, context, async (tx) => {
      await repo.lockWriter(tx, me);
      if ((await repo.pictureUploadsToday(tx, me)) >= FORUM_DAILY.pictures) {
        throw new DomainError("picture_upload_limit");
      }
      const pictureId = uuidv7();
      await repo.insertPicture(tx, { id: pictureId, forumId, me, contentType, size });
      return {
        pictureId,
        uploadUrl: storage.presignUpload(forumPictureUploadKey(pictureId), {
          expiresSeconds: UPLOAD_SECONDS,
          size,
          contentType,
        }),
        headers: { "content-type": contentType, "content-length": String(size) },
        uploadExpiresAt: new Date(Date.now() + UPLOAD_SECONDS * 1000).toISOString(),
      };
    });
  }

  /** The picture is uploaded: the worker checks it, takes place data away and makes its images. */
  completePicture(context: ForumContext, pictureId: string): Promise<void> {
    this.assertOn();
    return inForum(this.db, context, async (tx) => {
      const status = await repo.lockUpload(tx, actorPersonId(context), pictureId);
      if (!status) throw new DomainError("not_found");
      if (status === "processing" || status === "ready") return;
      if (status !== "uploading") throw new DomainError("picture_upload_not_open");
      await repo.markProcessing(tx, pictureId);
      await outbox.publish(tx, "forum.picture.uploaded", { pictureId });
    });
  }

  // --- Reporting, and whose posts one does not want to see ------------------------------------------------

  report(context: ForumContext, postId: string, input: ReportForumPostInput): Promise<void> {
    const { ground, body } = parseInput(ReportForumPostSchema, input);
    const me = actorPersonId(context);
    return inForum(this.db, context, async (tx) => {
      await repo.lockWriter(tx, me);
      const post = await repo.postState(tx, me, postId);
      if (!post) throw new DomainError("not_found");
      if (post.deleted || post.hidden) throw new DomainError("forum_post_gone");
      if ((await repo.reportsToday(tx, me)) >= FORUM_DAILY.reports) {
        throw new DomainError("forum_daily_limit");
      }
      const reportId = await repo.insertReport(tx, me, { postId, ground, body: body || null });
      if (reportId) await outbox.publish(tx, "forum.report.written", { reportId });
    });
  }

  hideAuthor(context: ForumContext, postId: string): Promise<void> {
    return inForum(this.db, context, async (tx) => {
      if (!(await repo.muteAuthor(tx, actorPersonId(context), postId))) {
        throw new DomainError("forum_no_author");
      }
    });
  }

  hiddenAuthors(context: ForumContext, page: Page): Promise<ForumHiddenAuthorPage> {
    return this.own(context, async (tx, me) => {
      const { items, nextCursor } = pageOf(
        await repo.mutedAuthors(tx, me, { ...page, limit: page.limit + 1 }),
        page.limit,
      );
      return {
        items: items.map((m) => ({ ...m, author: PersonPresenter.forumAuthor(m.author) })),
        nextCursor,
      };
    });
  }

  showAuthor(context: ForumContext, id: string): Promise<void> {
    this.assertOn();
    return inForum(this.db, context, async (tx) => {
      if (!(await repo.showAuthor(tx, actorPersonId(context), id)))
        throw new DomainError("not_found");
    });
  }

  // --- One's own ----------------------------------------------------------------------------------------------

  /**
   * A list of one's own. Whoever does not read the forum (any more) gets what
   * is theirs, and with nothing there the address does not exist: so a child's
   * account is told the same as when there is no forum.
   */
  private own<T extends { items: unknown[] }>(
    context: ActorContext,
    read: (tx: Tx, me: string) => Promise<T>,
  ): Promise<T> {
    this.assertOn();
    return this.db.withActor(context, async (tx) => {
      const page = await read(tx, actorPersonId(context));
      if (page.items.length === 0 && !(await repo.readsAny(tx))) throw new DomainError("not_found");
      return page;
    });
  }

  ownPosts(context: ActorContext, page: OwnForumPostsQuery): Promise<OwnForumPostPage> {
    return this.own(context, async (tx, me) => {
      const { items, nextCursor } = pageOf(
        await repo.ownPosts(tx, me, { ...page, limit: page.limit + 1 }),
        page.limit,
      );
      return {
        items: items.map(({ deleted, pictures, chat: _, ...row }) => ({
          ...row,
          state: deleted ? "deleted" : row.hiddenGround ? "hidden" : "shown",
          pictures: this.pictures(pictures),
        })),
        nextCursor,
      };
    });
  }

  ownDecisions(context: ActorContext, page: Page): Promise<ForumDecisionPage> {
    return this.own(context, async (tx, me) =>
      pageOf(await repo.ownDecisions(tx, me, { ...page, limit: page.limit + 1 }), page.limit),
    );
  }

  /** Once for each decision; somebody else than the one who decided reads it. */
  object(context: ActorContext, decisionId: string, body: string): Promise<void> {
    this.assertOn();
    return this.db.withActor(context, async (tx) => {
      if (!(await repo.object(tx, actorPersonId(context), decisionId, body))) {
        throw new DomainError("forum_objection_closed");
      }
      await audit.record(tx, {
        action: "forum.objection.made",
        resourceType: "forum_decision",
        resourceId: decisionId,
      });
      await outbox.publish(tx, "forum.decision.objected", { decisionId });
    });
  }
}

export function threadSummary(row: repo.ThreadRow): ForumThreadSummary {
  const { muted, author, ...rest } = row;
  return {
    ...rest,
    title: muted ? null : row.title,
    author: row.official || muted ? null : PersonPresenter.forumAuthor(author),
  };
}
