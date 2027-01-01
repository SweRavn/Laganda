// SPDX-License-Identifier: AGPL-3.0-only
// Forums on any subject (P3.42 part C1, ADR 0104, docs/dpia-forum.md): finding
// and starting one, who moderates it, its members and the clubs it invites.
// What is written there is in forum.service.ts, and its reports and decisions
// are in forum-moderation.service.ts, as for the forum about the service.
// - Who may do what is decided by the endpoint's policy and, on its own, by the
//   functions of migration 0227: 'not_found' wherever the caller is not to know more.
// - Who is a member, has asked or has left is told to the moderators only, and
//   is neither audited nor in any history.

import {
  type ActorContext,
  audit,
  type Database,
  operatorActions,
  outbox,
  type Tx,
} from "@laganda/db";
import { isSwitchedOn, type Switch } from "@laganda/server-kit/features";
import {
  type AuditAction,
  type ChangeForumInput,
  ChangeForumSchema,
  type ClubForumInvitationPage,
  type FindForumsQuery,
  FORUM_LIMITS,
  FORUM_RULES_VERSION,
  type ForumChatStop,
  type ForumClubsToInvite,
  type ForumInvitedClubPage,
  type ForumJoined,
  type ForumList,
  type ForumMemberPage,
  type ForumModeration,
  type ForumPageQuery,
  type ForumRequestPage,
  type NameForumModeratorInput,
  type OpsSubjectForumPage,
  type OpsSubjectForumsQuery,
  type StartForumInput,
  StartForumSchema,
  type SubjectForum,
  type TakeAwayForumMemberInput,
  uuidv7,
} from "@laganda/shared";

import { DomainError, type DomainErrorCode } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import { PersonPresenter } from "../authorization/index.ts";
import { lockWriter } from "./forum.repository.ts";
import { type ForumContext, inForum, pageOf } from "./forum.service.ts";
import * as repo from "./forum-subjects.repository.ts";

/** So many at most are found by a name. */
const FOUND = 20;

/** What the database answers instead of 'ok'. */
const REFUSED: Record<string, DomainErrorCode> = {
  not_found: "not_found",
  gone: "not_found",
  protected: "forum_name_protected",
  shut_out: "forum_shut_out",
  too_many: "forum_too_many",
  closed: "forum_not_open",
  person_unknown: "forum_person_unknown",
  already: "forum_asked_already",
  club_unknown: "forum_club_unknown",
  taken_away: "forum_taken_away",
  refused: "forum_request_refused",
  moderator: "forum_is_moderator",
  declined: "forum_club_declined",
  daily_limit: "forum_invite_limit",
};
const refuse = (result: string, other: Record<string, DomainErrorCode> = {}): never => {
  throw new DomainError(other[result] ?? REFUSED[result] ?? "not_found");
};

/** What stops somebody from writing in the chat: first what they can do nothing about. */
const chatStop = (
  stop: ForumChatStop | null,
  { on, joined }: { on: boolean; joined: boolean },
): ForumChatStop | null =>
  stop === "protected" ? stop : !on ? "chat_off" : !joined ? "not_in_chat" : stop;

export class SubjectForumService {
  private readonly db: Database;
  private readonly switch: Switch;

  constructor(db: Database, deps: { switchedOn: Switch }) {
    this.db = db;
    this.switch = deps.switchedOn;
  }

  /** Asked each time: the operators turn it on and off (ADR 0107). */
  private get switchedOn(): boolean {
    return isSwitchedOn(this.switch);
  }

  private run<T>(
    context: ActorContext,
    forumId: string | null,
    act: (tx: Tx, me: string) => Promise<T>,
  ): Promise<T> {
    if (!this.switchedOn) throw new DomainError("not_found");
    const about: ForumContext = { ...context, subjectForumId: forumId ?? undefined };
    return inForum(this.db, about, (tx) => act(tx, actorPersonId(context)));
  }

  private async record(
    tx: Tx,
    context: ActorContext,
    action: AuditAction,
    [resourceType, resourceId]: readonly [string, string],
    reason: string | null = null,
  ): Promise<void> {
    await audit.record(tx, { action, resourceType, resourceId });
    if (context.actorKind === "operator") {
      await operatorActions.record(tx, { action, resourceType, resourceId, reason });
    }
  }

  // --- Finding and reading ------------------------------------------------------------------

  /** One's own first, then those one's clubs are invited to, those for their activities, the rest. */
  find(context: ActorContext, query: FindForumsQuery): Promise<ForumList> {
    return this.run(context, null, async (tx) => {
      const startFrom = await repo.home(tx);
      if (!startFrom) throw new DomainError("not_found");
      const { q, cursor, limit } = query;
      const alike = query.alike !== undefined && q !== undefined;
      const rows = await repo.find(tx, { q, alike, cursor, limit: limit + 1 });
      // The most alike have no order to go on from.
      const { items, nextCursor } = pageOf(rows, limit);
      return { items, nextCursor: alike ? null : nextCursor, startFrom };
    });
  }

  read(context: ActorContext, forumId: string): Promise<SubjectForum> {
    return this.run(context, forumId, async (tx, me) => {
      const { forum, accepted, shutOut } = await repo.about(tx, me, forumId);
      if (!forum) throw new DomainError("not_found");
      return {
        ...forum,
        moderators: forum.moderators.flatMap((m) => PersonPresenter.forumAuthor(m) ?? []),
        shutOut,
        rulesVersion: FORUM_RULES_VERSION,
        rulesAccepted: accepted >= FORUM_RULES_VERSION,
        chat: forum.chat && { ...forum.chat, stop: chatStop(forum.stop, forum.chat) },
      };
    });
  }

  // --- Starting one -----------------------------------------------------------------------------

  start(context: ActorContext, clubId: string, input: StartForumInput): Promise<{ id: string }> {
    const { moderatorPersonId, ...forum } = parseInput(StartForumSchema, input);
    return this.run(context, null, async (tx) => {
      const id = uuidv7();
      const result = await repo.start(tx, id, clubId, forum);
      if (result !== "ok") refuse(result);
      await this.record(tx, context, "forum.started", ["forum", id]);
      if (moderatorPersonId) {
        await this.ask(tx, context, id, { clubId, personId: moderatorPersonId });
      }
      return { id };
    });
  }

  change(context: ActorContext, forumId: string, input: ChangeForumInput): Promise<void> {
    const data = parseInput(ChangeForumSchema, input);
    return this.run(context, forumId, async (tx) => {
      const { entry, written, chat } = await this.own(tx, forumId);
      if (data.entry === "open" && entry !== "open" && (chat || written)) {
        throw new DomainError(chat ? "forum_has_chat" : "forum_written_for_members");
      }
      if (!(await repo.change(tx, forumId, data))) return;
      await audit.record(tx, {
        action: "forum.changed",
        resourceType: "forum",
        resourceId: forumId,
        changedFields: Object.keys(data),
      });
    });
  }
  /** The moderators' own; what an operator has closed is as the operator left it. */
  private async own(tx: Tx, forumId: string): Promise<repo.ForumState> {
    const state = await repo.state(tx, forumId);
    if (!state) throw new DomainError("not_found");
    if (state.closedByOperator) throw new DomainError("forum_closed_by_operator");
    return state;
  }

  close(context: ActorContext, forumId: string): Promise<void> {
    return this.run(context, forumId, async (tx) => {
      await this.own(tx, forumId);
      if (await repo.close(tx, forumId, null)) {
        await this.record(tx, context, "forum.closed", ["forum", forumId]);
      }
    });
  }
  open(context: ActorContext, forumId: string): Promise<void> {
    return this.run(context, forumId, async (tx, me) => {
      const { closed } = await this.own(tx, forumId);
      if (!closed) return;
      await lockWriter(tx, me);
      if ((await repo.moderatedNow(tx)) >= FORUM_LIMITS.perPerson) {
        throw new DomainError("forum_too_many");
      }
      if (await repo.open(tx, forumId)) {
        await this.record(tx, context, "forum.opened", ["forum", forumId]);
      }
    });
  }
  /** While only the caller has written in it. */
  remove(context: ActorContext, forumId: string): Promise<void> {
    return this.run(context, forumId, async (tx) => {
      if (!(await repo.remove(tx, forumId))) throw new DomainError("forum_has_posts");
      await this.record(tx, context, "forum.deleted", ["forum", forumId]);
    });
  }

  // --- Who moderates ---------------------------------------------------------------------------------

  /** Adults in the club that the caller sees there; the caller presents them. */
  moderatorsToAsk(context: ActorContext, clubId: string, q: string | undefined): Promise<string[]> {
    return this.run(context, null, async (tx) => {
      const startFrom = await repo.home(tx);
      if (!startFrom?.some((c) => c.id === clubId)) throw new DomainError("not_found");
      return repo.forumModeratorsToAsk(tx, clubId, q ?? null, FOUND);
    });
  }

  private async ask(
    tx: Tx,
    context: ActorContext,
    forumId: string,
    who: NameForumModeratorInput,
  ): Promise<void> {
    const { result, id } = await repo.nameModerator(tx, forumId, who);
    if (result !== "ok" || !id) return refuse(result, { too_many: "forum_moderators_enough" });
    await this.record(tx, context, "forum.moderator.asked", ["forum", forumId]);
    await outbox.publish(tx, "forum.moderator.asked", { namingId: id });
  }
  askToModerate(
    context: ActorContext,
    forumId: string,
    who: NameForumModeratorInput,
  ): Promise<void> {
    return this.run(context, forumId, (tx) => this.ask(tx, context, forumId, who));
  }
  takeQuestionBack(context: ActorContext, forumId: string, namingId: string): Promise<void> {
    return this.run(context, forumId, async (tx) => {
      if (!(await repo.withdrawNaming(tx, forumId, namingId))) throw new DomainError("not_found");
      await this.record(tx, context, "forum.moderator.ask_withdrawn", ["forum", forumId]);
    });
  }
  /** The one who is asked: a yes makes them a member too, and the second one opens the forum. */
  answerQuestion(context: ActorContext, forumId: string, accept: boolean): Promise<void> {
    return this.run(context, forumId, async (tx) => {
      const result = await repo.answerNaming(tx, forumId, accept);
      if (result !== "ok") refuse(result);
      if (accept) {
        await this.record(tx, context, "forum.moderator.accepted", ["forum", forumId]);
      }
    });
  }
  stepDown(context: ActorContext, forumId: string): Promise<void> {
    return this.run(context, forumId, async (tx) => {
      if (!(await repo.stepDown(tx, forumId))) throw new DomainError("not_found");
      await this.record(tx, context, "forum.moderator.stepped_down", ["forum", forumId]);
    });
  }

  // --- Members ---------------------------------------------------------------------------------------------

  join(context: ActorContext, forumId: string, clubId: string): Promise<ForumJoined> {
    return this.run(context, forumId, async (tx, me) => {
      const result = await repo.join(tx, forumId, clubId);
      if (result === "member") return { result };
      if (result === "asked") {
        const requestId = await repo.myRequest(tx, me, forumId);
        await outbox.publish(tx, "forum.request.written", { requestId });
      } else if (result !== "asked_before") {
        refuse(result, { too_many: "forum_joined_many" });
      }
      return { result: "asked" };
    });
  }
  /** Or takes a request back; again it is the same. */
  leave(context: ActorContext, forumId: string): Promise<void> {
    return this.run(context, forumId, async (tx) => {
      await repo.leave(tx, forumId);
    });
  }

  moderation(context: ActorContext, forumId: string): Promise<ForumModeration> {
    return this.run(context, forumId, async (tx, me) => {
      const row = await repo.moderation(tx, me, forumId);
      if (!row) throw new DomainError("not_found");
      return { ...row, asked: row.asked.map(named) };
    });
  }
  members(
    context: ActorContext,
    forumId: string,
    { cursor, limit }: ForumPageQuery,
  ): Promise<ForumMemberPage> {
    return this.run(context, forumId, async (tx) => {
      const { items, nextCursor } = pageOf(
        await repo.members(tx, forumId, { cursor, limit: limit + 1 }),
        limit,
      );
      return { items: items.map(named), nextCursor };
    });
  }
  requests(
    context: ActorContext,
    forumId: string,
    { cursor, limit }: ForumPageQuery,
  ): Promise<ForumRequestPage> {
    return this.run(context, forumId, async (tx) => {
      const { items, nextCursor } = pageOf(
        await repo.requests(tx, forumId, { cursor, limit: limit + 1 }),
        limit,
      );
      return { items: items.map(named), nextCursor };
    });
  }
  answerRequest(
    context: ActorContext,
    forumId: string,
    requestId: string,
    letIn: boolean,
  ): Promise<void> {
    return this.run(context, forumId, async (tx) => {
      const { result, id } = await repo.answerRequest(tx, forumId, requestId, letIn);
      // Somebody who has left the club meanwhile: the request is gone, and that is all.
      if (result === "gone") return;
      if (result !== "ok") refuse(result);
      const action = letIn ? "forum.member.let_in" : "forum.member.refused";
      await this.record(tx, context, action, ["forum", forumId]);
      if (letIn && id) await outbox.publish(tx, "forum.member.let_in", { memberId: id });
    });
  }
  takeAway(
    context: ActorContext,
    forumId: string,
    memberId: string,
    input: TakeAwayForumMemberInput,
  ): Promise<void> {
    return this.run(context, forumId, async (tx) => {
      const id = uuidv7();
      const result = await repo.takeAway(tx, forumId, memberId, { id, ...input });
      if (result !== "ok") refuse(result);
      await this.record(tx, context, "forum.member.taken_away", ["forum_decision", id]);
      await outbox.publish(tx, "forum.decision.made", { decisionId: id });
    });
  }

  // --- Inviting clubs ------------------------------------------------------------------------------------------

  invitedClubs(
    context: ActorContext,
    forumId: string,
    { cursor, limit }: ForumPageQuery,
  ): Promise<ForumInvitedClubPage> {
    return this.run(context, forumId, async (tx) =>
      pageOf(await repo.invitedClubs(tx, forumId, { cursor, limit: limit + 1 }), limit),
    );
  }
  clubsToInvite(context: ActorContext, forumId: string, q: string): Promise<ForumClubsToInvite> {
    return this.run(context, forumId, async (tx) => ({
      items: await repo.clubsToInvite(tx, forumId, q, FOUND),
    }));
  }
  invite(context: ActorContext, forumId: string, clubId: string): Promise<void> {
    return this.run(context, forumId, async (tx) => {
      const { result, id } = await repo.invite(tx, forumId, clubId);
      if (result !== "ok" || !id) {
        return refuse(result, {
          club_unknown: "forum_club_not_found",
          already: "forum_club_invited",
        });
      }
      await this.record(tx, context, "forum.club.invited", ["forum_invitation", id]);
      await outbox.publish(tx, "forum.club.invited", { invitationId: id });
    });
  }

  clubInvitations(
    context: ActorContext,
    clubId: string,
    { cursor, limit }: ForumPageQuery,
  ): Promise<ClubForumInvitationPage> {
    return this.run(context, null, async (tx) => {
      const startFrom = await repo.home(tx);
      if (!startFrom?.some((c) => c.id === clubId)) throw new DomainError("not_found");
      return pageOf(await repo.clubInvitations(tx, clubId, { cursor, limit: limit + 1 }), limit);
    });
  }
  /** For the club: the same forum does not ask it again. */
  decline(context: ActorContext, clubId: string, invitationId: string): Promise<void> {
    return this.run(context, null, async (tx) => {
      if (!(await repo.decline(tx, clubId, invitationId))) throw new DomainError("not_found");
      await this.record(tx, context, "forum.invitation.declined", [
        "forum_invitation",
        invitationId,
      ]);
    });
  }

  // --- Whoever runs the service ----------------------------------------------------------------------------------

  /** Off: nothing is deleted, and nobody but the operators finds any of them. */
  setSubjects(operator: ActorContext, on: boolean, reason: string): Promise<void> {
    return this.run(operator, null, async (tx) => {
      const id = await repo.setSubjects(tx, on);
      if (id) await this.record(tx, operator, "forum.subjects.changed", ["forum", id], reason);
    });
  }
  all(operator: ActorContext, query: OpsSubjectForumsQuery): Promise<OpsSubjectForumPage> {
    const { q, cursor, limit } = query;
    const unmoderated = query.unmoderated !== undefined;
    return this.run(operator, null, async (tx) =>
      pageOf(await repo.allForums(tx, { q, unmoderated, cursor, limit: limit + 1 }), limit),
    );
  }
  /** The moderators read the reason. */
  closeAsOperator(operator: ActorContext, forumId: string, reason: string): Promise<void> {
    return this.run(operator, forumId, async (tx) => {
      const state = await repo.state(tx, forumId);
      if (!state) throw new DomainError("not_found");
      if (await repo.close(tx, forumId, reason)) {
        await this.record(tx, operator, "forum.closed", ["forum", forumId]);
      }
    });
  }
  openAsOperator(operator: ActorContext, forumId: string): Promise<void> {
    return this.run(operator, forumId, async (tx) => {
      const state = await repo.state(tx, forumId);
      if (!state) throw new DomainError("not_found");
      if (state.closedByOperator && (await repo.open(tx, forumId))) {
        await this.record(tx, operator, "forum.opened", ["forum", forumId]);
      }
    });
  }
}

const named = <T extends { person: Parameters<typeof PersonPresenter.forumAuthor>[0] }>(
  row: T,
) => ({
  ...row,
  person: PersonPresenter.forumAuthor(row.person),
});
