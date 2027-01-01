// SPDX-License-Identifier: AGPL-3.0-only
// Whoever runs the service looks after the forum (P3.42 part B,
// docs/dpia-forum.md R1, R4, R7, R8): what is reported, hiding a post,
// shutting somebody out, objections, news, whom it is open for and the yearly
// look at the answers that helped.
// - Row-level security shows no moderator a report or a decision about
//   themselves; an objection is answered by somebody else than who decided.
// - A person is meant by a post of theirs: no ID of a person comes in or out.
// - A forum on another subject (part C1) is looked after by its own moderators
//   with the same decisions: `subjectForumId` in the context makes the queue
//   that forum's, and row-level security keeps it there. Without it the caller
//   is an operator, and the queue is what is for the operators.
// - The reason goes to the person and is on the decision only; the audit log
//   and the operators' own log say that it was done.

import {
  type ActorContext,
  audit,
  type Database,
  operatorActions,
  outbox,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import { isSwitchedOn, type Switch } from "@laganda/server-kit/features";
import {
  type AnswerForumObjectionInput,
  type AuditAction,
  FORUM_MODERATORS_MIN,
  type ForumWritten,
  type HideForumPostInput,
  type OpsForum,
  type OpsForumAnswerPage,
  type OpsForumClubChange,
  type OpsForumClubs,
  type OpsForumDecisionPage,
  type OpsForumDecisionsQuery,
  type OpsForumReportPage,
  type OpsForumReportsQuery,
  type OpsForumUpdate,
  type PictureUploadStarted,
  type ShutOutOfForumInput,
  type StartForumPictureInput,
  uuidv7,
  type WriteForumNewsInput,
  WriteForumNewsSchema,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import { PersonPresenter } from "../authorization/index.ts";
import * as repo from "./forum.repository.ts";
import { FORUM_POST, type ForumContext, type ForumService, inForum } from "./forum.service.ts";

const AS_MODERATOR = { moderates: true } as const;
const queueOf = (context: ForumContext): repo.Queue => context.subjectForumId ?? null;

export class ForumModerationService {
  private readonly db: Database;
  private readonly forum: ForumService;
  private readonly switch: Switch;

  constructor(db: Database, deps: { forum: ForumService; switchedOn: Switch }) {
    this.db = db;
    this.forum = deps.forum;
    this.switch = deps.switchedOn;
  }

  /** Asked each time: the operators turn it on and off (ADR 0107). */
  private get switchedOn(): boolean {
    return isSwitchedOn(this.switch);
  }

  private run<T>(context: ForumContext, act: (tx: Tx, me: string) => Promise<T>): Promise<T> {
    if (!this.switchedOn) throw new DomainError("not_found");
    return inForum(this.db, context, (tx) => act(tx, actorPersonId(context)));
  }

  /** The operators have a log of their own; in the others' forums the audit log is enough. */
  private async record(
    tx: Tx,
    context: ForumContext,
    action: AuditAction,
    resourceType: string,
    resourceId: string,
    reason: string | null = null,
  ): Promise<void> {
    await audit.record(tx, { action, resourceType, resourceId });
    if (context.actorKind === "operator") {
      await operatorActions.record(tx, { action, resourceType, resourceId, reason });
    }
  }

  overview(operator: ActorContext): Promise<OpsForum> {
    return this.run(operator, async (tx) => {
      const forum = await repo.opsForum(tx);
      if (!forum) throw new DomainError("not_found");
      const { urgent, answers, unmoderated, ...rest } = forum;
      return {
        ...rest,
        urgentReports: urgent,
        answersToLookAt: answers,
        subjectsWithoutModerator: unmoderated,
      };
    });
  }

  update(operator: ActorContext, { reach, reason }: OpsForumUpdate): Promise<void> {
    return this.run(operator, async (tx) => {
      const forum = await repo.opsForum(tx);
      if (!forum) throw new DomainError("not_found");
      if (reach === "everyone" && forum.moderators < FORUM_MODERATORS_MIN) {
        throw new DomainError("forum_moderators_too_few");
      }
      if (await repo.setReach(tx, forum.id, reach)) {
        await this.record(tx, operator, "forum.reach.changed", "forum", forum.id, reason);
      }
    });
  }

  findClubs(operator: ActorContext, q: string): Promise<OpsForumClubs> {
    return this.run(operator, async (tx) => ({
      items: await repo.findClubs(tx, await repo.productForum(tx), q),
    }));
  }

  /** In the club's own log too, with the explanation. */
  async changeClub(operator: TenantContext, change: OpsForumClubChange): Promise<void> {
    if (!this.switchedOn) throw new DomainError("not_found");
    const { tries, reason, explanation } = change;
    await this.db.withTenant(operator, async (tx) => {
      const forumId = await repo.productForum(tx);
      await operatorActions.explain(tx, change);
      if (!(await repo.setClub(tx, forumId, operator.clubId, tries))) return;
      const done = {
        action: "forum.clubs.changed",
        resourceType: "forum",
        resourceId: forumId,
      } as const;
      await audit.record(tx, done);
      await operatorActions.record(tx, { ...done, reason, explanation });
    });
  }

  // --- Reports ------------------------------------------------------------------------------

  /** Posts as the moderators read them, with the question they are under. */
  private async moderated(tx: Tx, me: string, ids: readonly (string | null)[]) {
    const rows = await repo.postsById(
      tx,
      me,
      ids.filter((id) => id !== null),
    );
    const titles = new Map(
      (await repo.postsById(tx, me, [...new Set(rows.map((r) => r.threadId))])).map((t) => [
        t.id,
        t.title,
      ]),
    );
    return new Map(
      rows
        .filter((r) => !r.deleted)
        .map((r) => [
          r.id,
          {
            ...this.forum.post(r, AS_MODERATOR),
            threadId: r.threadId,
            threadTitle: titles.get(r.threadId) ?? null,
            chat: r.chat,
          },
        ]),
    );
  }

  reports(operator: ForumContext, query: OpsForumReportsQuery): Promise<OpsForumReportPage> {
    return this.run(operator, async (tx, me) => {
      const { cursor, limit } = query;
      const closed = query.closed !== undefined;
      const rows = await repo.reports(tx, queueOf(operator), { closed, cursor, limit: limit + 1 });
      const items = rows.slice(0, limit);
      const posts = await this.moderated(
        tx,
        me,
        items.map((r) => r.postId),
      );
      return {
        items: items.map(({ postId, ...r }) => ({
          ...r,
          post: (postId && posts.get(postId)) || null,
        })),
        nextCursor: rows.length > limit ? items.at(-1)!.id : null,
      };
    });
  }

  /** Nothing is wrong with the post, or it is gone already: every report of it is closed. */
  closeReport(operator: ForumContext, reportId: string): Promise<void> {
    return this.run(operator, async (tx, me) => {
      const report = await repo.reportPost(tx, queueOf(operator), reportId);
      if (!report) throw new DomainError("not_found");
      const post = report.postId ? await repo.postState(tx, me, report.postId) : null;
      const which = post ? { postId: post.id } : { reportId };
      const outcome = !post || post.deleted ? "gone" : post.hidden ? "hidden" : "kept";
      await this.closed(tx, await repo.closeReports(tx, me, which, outcome));
    });
  }
  private async closed(tx: Tx, reportIds: readonly string[]): Promise<void> {
    await audit.recordMany(
      tx,
      reportIds.map((resourceId) => ({
        action: "forum.report.closed" as const,
        resourceType: "forum_report",
        resourceId,
        changedFields: ["outcome"],
      })),
    );
  }

  // --- Decisions ---------------------------------------------------------------------------------

  /** Somebody's post that is there: nobody decides about themselves. */
  private async somebodysPost(tx: Tx, me: string, postId: string): Promise<repo.PostState> {
    let post = await repo.postState(tx, me, postId);
    if (!post) {
      // An operator, about a post in an open forum that nobody has reported.
      const forumId = await repo.forumOfPost(tx, postId);
      if (forumId) await repo.aboutForum(tx, forumId);
      post = await repo.postState(tx, me, postId);
    }
    if (!post || post.deleted) throw new DomainError("not_found");
    if (post.official) throw new DomainError("forum_no_author");
    if (post.mine) throw new DomainError("forum_other_moderator");
    return post;
  }

  private async decide(
    tx: Tx,
    context: ForumContext,
    postId: string,
    values: {
      kind: "hidden" | "shut_out";
      ground: HideForumPostInput["ground"];
      reason: string;
      days: number | null;
    },
  ): Promise<void> {
    const id = uuidv7();
    await repo.insertDecision(tx, actorPersonId(context), { id, postId, ...values });
    await this.record(
      tx,
      context,
      values.kind === "hidden" ? "forum.post.hidden" : "forum.person.shut_out",
      "forum_decision",
      id,
    );
    await outbox.publish(tx, "forum.decision.made", { decisionId: id });
  }

  /** At once, for everybody but its author and the moderators; what is reported about it is closed. */
  async hidePost(operator: ForumContext, postId: string, input: HideForumPostInput): Promise<void> {
    const hidden = await this.run(operator, async (tx, me) => {
      const post = await this.somebodysPost(tx, me, postId);
      if (!post.hidden) {
        if (!(await repo.setHidden(tx, postId, input.ground))) throw new DomainError("not_found");
        await this.decide(tx, operator, postId, { kind: "hidden", ...input, days: null });
      }
      await this.closed(tx, await repo.closeReports(tx, me, { postId }, "hidden"));
      return post;
    });
    await this.forum.messageChanged(hidden);
  }

  /** Shows a hidden post again without an objection: a moderator sees that it was a mistake. */
  async showPost(operator: ForumContext, postId: string): Promise<void> {
    const shown = await this.run(operator, async (tx, me) => {
      const post = await this.somebodysPost(tx, me, postId);
      if (!post.hidden) return null;
      const decisionId = await repo.hidingDecision(tx, postId);
      // Without a decision that the caller sees it is an old one, which is gone,
      // or one between the forum's own moderators and an operator: whoever hid it.
      const theirs =
        !decisionId &&
        operator.subjectForumId === undefined &&
        post.forumId !== (await repo.productForum(tx));
      if (theirs || !(await repo.setHidden(tx, postId, null))) {
        throw new DomainError("forum_other_moderator");
      }
      if (decisionId) await repo.endDecision(tx, decisionId);
      await this.record(tx, operator, "forum.post.shown", FORUM_POST, postId);
      return post;
    });
    await this.forum.messageChanged(shown);
  }

  /** The author of the post no longer writes or votes there; they still read, and may object. */
  shutOut(operator: ForumContext, postId: string, input: ShutOutOfForumInput): Promise<void> {
    return this.run(operator, async (tx, me) => {
      await this.somebodysPost(tx, me, postId);
      // A moderator among themselves: an operator decides about that.
      if (operator.subjectForumId !== undefined && (await repo.byModerator(tx, postId))) {
        throw new DomainError("forum_is_moderator");
      }
      await this.decide(tx, operator, postId, { kind: "shut_out", ...input });
    });
  }

  letIn(operator: ForumContext, decisionId: string): Promise<void> {
    return this.run(operator, async (tx, me) => {
      const decision = await repo.lockDecision(tx, me, queueOf(operator), decisionId);
      if (!decision || decision.kind === "hidden" || decision.ended)
        throw new DomainError("not_found");
      await repo.endDecision(tx, decisionId);
      await this.record(tx, operator, "forum.person.let_in", "forum_decision", decisionId);
    });
  }

  decisions(operator: ForumContext, query: OpsForumDecisionsQuery): Promise<OpsForumDecisionPage> {
    return this.run(operator, async (tx, me) => {
      const { cursor, limit } = query;
      const objections = query.objections !== undefined;
      const page = { objections, cursor, limit: limit + 1 };
      const rows = await repo.decisions(tx, me, queueOf(operator), page);
      const items = rows.slice(0, limit);
      const posts = await this.moderated(
        tx,
        me,
        items.map((d) => d.postId),
      );
      // Whoever was taken away has no post that says who it was: the forum's own moderators are told.
      const removed = items.filter((d) => d.kind === "removed").map((d) => d.id);
      const away =
        operator.subjectForumId !== undefined && removed.length > 0
          ? await repo.takenAway(tx, removed)
          : new Map<string, null>();
      return {
        items: items.map((d) => {
          const post = (d.postId && posts.get(d.postId)) || null;
          const author = post?.author ?? PersonPresenter.forumAuthor(away.get(d.id) ?? null);
          return { ...d, post, author };
        }),
        nextCursor: rows.length > limit ? items.at(-1)!.id : null,
      };
    });
  }

  /** By somebody else than the one who decided (section 7); undone, the post is shown again. */
  async answerObjection(
    operator: ForumContext,
    decisionId: string,
    { outcome, answer }: AnswerForumObjectionInput,
  ): Promise<void> {
    const shown = await this.run(operator, async (tx, me) => {
      const decision = await repo.lockDecision(tx, me, queueOf(operator), decisionId);
      if (!decision) throw new DomainError("not_found");
      if (!decision.objected || decision.answered) throw new DomainError("forum_objection_closed");
      if (decision.mine) throw new DomainError("forum_other_moderator");
      const undone = outcome === "undone";
      await repo.answerObjection(tx, me, decisionId, { answer, undone });
      const again =
        undone && !decision.ended && decision.kind === "hidden" && decision.postId
          ? await repo.setHidden(tx, decision.postId, null)
          : null;
      if (undone && !decision.ended && decision.kind === "removed") {
        await repo.restoreMember(tx, decisionId);
      }
      await this.record(tx, operator, "forum.objection.answered", "forum_decision", decisionId);
      await outbox.publish(tx, "forum.decision.answered", { decisionId });
      return again;
    });
    await this.forum.messageChanged(shown);
  }

  // --- The answers that helped, looked through each year (F3, section 6) ---------------------------

  answers(
    operator: ActorContext,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<OpsForumAnswerPage> {
    return this.run(operator, async (tx, me) => {
      const rows = await repo.answersToLookAt(tx, { ...page, limit: page.limit + 1 });
      const items = rows.slice(0, page.limit);
      const posts = new Map(
        (
          await repo.postsById(
            tx,
            me,
            items.map((r) => r.postId),
          )
        ).map((p) => [p.id, this.forum.post(p, AS_MODERATOR)]),
      );
      return {
        items: items.flatMap(({ postId, ...row }) => {
          const post = posts.get(postId);
          return post ? [{ ...row, post }] : [];
        }),
        nextCursor: rows.length > page.limit ? items.at(-1)!.threadId : null,
      };
    });
  }

  lookedAt(operator: ActorContext, threadId: string, outcome: "right" | "outdated"): Promise<void> {
    return this.run(operator, async (tx) => {
      const done =
        outcome === "right"
          ? await repo.lookedAt(tx, threadId)
          : await repo.clearHelped(tx, threadId);
      if (!done) throw new DomainError("not_found");
      await this.record(tx, operator, "forum.answer.looked_at", "forum_thread", threadId);
    });
  }

  // --- News, and answers from whoever runs the service -------------------------------------------------

  write(operator: ActorContext, input: WriteForumNewsInput): Promise<ForumWritten> {
    const { clientId, threadId, title, body, pictures } = parseInput(WriteForumNewsSchema, input);
    return this.run(operator, async (tx, me) => {
      await repo.lockWriter(tx, clientId);
      const sent = await repo.officialSent(tx, clientId);
      if (sent) return sent;
      if (threadId !== undefined) {
        return this.forum.writeAnswer(tx, me, threadId, { author: null, clientId, body, pictures });
      }
      const forumId = await repo.productForum(tx);
      const id = uuidv7();
      await repo.insertThread(tx, { id, forumId, kind: "news" });
      await repo.insertPost(tx, {
        id,
        forumId,
        threadId: id,
        author: null,
        clientId,
        title: title ?? null,
        body,
      });
      if (!(await repo.setPictures(tx, me, { postId: id, forumId }, pictures))) {
        throw new DomainError("forum_picture_unknown");
      }
      await audit.record(tx, {
        action: "forum.post.created",
        resourceType: FORUM_POST,
        resourceId: id,
      });
      return { id, threadId: id };
    });
  }

  async startPicture(
    operator: ActorContext,
    input: StartForumPictureInput,
  ): Promise<PictureUploadStarted> {
    const forumId = await this.run(operator, (tx) => repo.productForum(tx));
    return this.forum.startPicture(operator, forumId, input);
  }
}
