// SPDX-License-Identifier: AGPL-3.0-only
// A chat for a forum's members (P3.42 part C2, ADR 0104, docs/dpia-forum.md
// section 10, G1 to G9). Its messages are posts in the forum's own tables, so
// changing, deleting, reporting, hiding and objecting are in forum.service.ts
// and forum-moderation.service.ts, by the message's ID.
// - Who is in the chat is told to nobody, the moderators included: joining and
//   leaving are neither audited nor announced, and no answer has a number.
// - What is written goes live to those who have the chat open, with IDs only;
//   `readers` is asked before each event, so that whoever has lost the right
//   to read is told nothing more (the gateway is in the chat module).
import { type ActorContext, audit, type Database, outbox, type Tx } from "@laganda/db";
import { isSwitchedOn, type Switch } from "@laganda/server-kit/features";
import {
  FORUM_DAILY,
  type ForumChatMessage,
  type ForumChatMessagePage,
  type ForumChatMessagesQuery,
  type SendForumChatMessageInput,
  SendForumChatMessageSchema,
  uuidv7,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { RealtimePublisher } from "../realtime/index.ts";
import { insertPost, lockWriter, type PostRow } from "./forum.repository.ts";
import { type ForumContext, type ForumService, inForum } from "./forum.service.ts";
import * as repo from "./forum-chat.repository.ts";
import { state } from "./forum-subjects.repository.ts";

export class ForumChatService {
  private readonly db: Database;
  private readonly forum: ForumService;
  private readonly publisher: RealtimePublisher | undefined;
  private readonly switch: Switch;

  constructor(
    db: Database,
    deps: {
      forum: ForumService;
      publisher?: RealtimePublisher | undefined;
      switchedOn: Switch;
    },
  ) {
    this.db = db;
    this.forum = deps.forum;
    this.publisher = deps.publisher;
    this.switch = deps.switchedOn;
  }

  /** Asked each time: the operators turn it on and off (ADR 0107). */
  private get switchedOn(): boolean {
    return isSwitchedOn(this.switch);
  }

  private run<T>(
    context: ActorContext,
    forumId: string,
    act: (tx: Tx, me: string) => Promise<T>,
  ): Promise<T> {
    if (!this.switchedOn) throw new DomainError("not_found");
    const about: ForumContext = { ...context, subjectForumId: forumId };
    return inForum(this.db, about, (tx) => act(tx, actorPersonId(context)));
  }

  /** A moderator: off, nobody reads it, and what is written is kept until its time is out (G2). */
  async turn(context: ActorContext, forumId: string, on: boolean): Promise<void> {
    const turned = await this.run(context, forumId, async (tx) => {
      const forum = await state(tx, forumId);
      if (!forum) throw new DomainError("not_found");
      if (forum.closedByOperator) throw new DomainError("forum_closed_by_operator");
      const result = await repo.turn(tx, forumId, on);
      if (result === "same") return false;
      if (result === "open") throw new DomainError("forum_chat_open_forum");
      if (result === "closed") throw new DomainError("forum_not_open");
      if (result !== "ok") throw new DomainError("not_found");
      await audit.record(tx, {
        action: on ? "forum.chat.turned_on" : "forum.chat.turned_off",
        resourceType: "forum",
        resourceId: forumId,
      });
      return true;
    });
    // Turned off, nobody reads it: the gateway tells those who have it open that it is closed.
    if (turned && !on)
      await this.publisher?.toForumChat(forumId, { type: "forum_chat.changed", forumId });
  }

  // --- One's own place in it -----------------------------------------------------------------

  /** By one's own choice (G2); again it is the same. */
  join(context: ActorContext, forumId: string): Promise<void> {
    return this.run(context, forumId, async (tx, me) => {
      const { on, may } = await repo.place(tx, forumId);
      if (!on) throw new DomainError("forum_chat_off");
      if (!may) throw new DomainError("forum_name_protected");
      await repo.join(tx, me, forumId);
    });
  }
  leave(context: ActorContext, forumId: string): Promise<void> {
    return this.run(context, forumId, (tx, me) => repo.leave(tx, me, forumId));
  }
  /** Off from the start; on, one is told once until one has read. */
  setNotices(context: ActorContext, forumId: string, on: boolean): Promise<void> {
    return this.run(context, forumId, (tx, me) => repo.setNotices(tx, me, forumId, on));
  }
  markRead(context: ActorContext, forumId: string, messageId: string): Promise<void> {
    return this.run(context, forumId, async (tx, me) => {
      if (!(await repo.markRead(tx, me, forumId, messageId))) throw new DomainError("not_found");
    });
  }

  // --- Messages ----------------------------------------------------------------------------------

  messages(
    context: ActorContext,
    forumId: string,
    query: ForumChatMessagesQuery,
    options: { moderates: boolean },
  ): Promise<ForumChatMessagePage> {
    const { limit, after } = query;
    return this.run(context, forumId, async (tx, me) => {
      const rows = await repo.messages(tx, me, forumId, { ...query, limit: limit + 1 });
      const more = rows.length > limit;
      // One too many is the farthest away: the first of those before, the last of those after.
      const page = !more ? rows : after ? rows.slice(0, limit) : rows.slice(-limit);
      return {
        items: page.map((r) => this.message(r, options)),
        nextCursor: more ? (after ? page.at(-1)! : page[0]!).id : null,
      };
    });
  }
  private message(row: PostRow, options: { moderates: boolean }): ForumChatMessage {
    const { pictures: _, official: __, ...message } = this.forum.post(row, options);
    return message;
  }

  /** The same message sent twice is one: the answer is the one that is there. */
  async send(
    context: ActorContext,
    forumId: string,
    input: SendForumChatMessageInput,
  ): Promise<ForumChatMessage> {
    const { clientId, body, acceptRules } = parseInput(SendForumChatMessageSchema, input);
    const { message, created } = await this.run(context, forumId, async (tx, me) => {
      await lockWriter(tx, me);
      const writer = await repo.writer(tx, me, forumId, clientId);
      if (writer.sent && !writer.sent.here) throw new DomainError("invalid_input");
      const id = writer.sent?.id ?? uuidv7();
      if (!writer.sent) {
        if (!writer.clubId) throw new DomainError("forum_club_unknown");
        if (writer.messagesToday >= FORUM_DAILY.messages) {
          throw new DomainError("forum_daily_limit");
        }
        await this.forum.acceptRules(tx, me, writer.accepted, { acceptRules });
        const author = { personId: me, clubId: writer.clubId };
        const post = { id, forumId, threadId: forumId, author, clientId, title: null, body };
        await insertPost(tx, post);
        // Whoever writes has read what was there.
        await repo.markRead(tx, me, forumId, id);
        await outbox.publish(tx, "forum.chat.written", { postId: id });
      }
      const [row] = await repo.messages(tx, me, forumId, { id, limit: 1 });
      if (!row) throw new DomainError("not_found");
      return { message: this.message(row, { moderates: false }), created: !writer.sent };
    });
    if (created) {
      await this.publisher?.toForumChat(forumId, {
        type: "forum_chat.message.created",
        forumId,
        messageId: message.id,
      });
    }
    return message;
  }

  // --- Live ------------------------------------------------------------------------------------------

  /** Of these people, those who read the chat now (G8): one question for each event. */
  async readers(forumId: string, personIds: readonly string[]): Promise<ReadonlySet<string>> {
    if (!this.switchedOn || personIds.length === 0) return new Set();
    return new Set(
      await this.db.withSystem("forum:chat_readers", {}, (tx) =>
        repo.readers(tx, forumId, personIds),
      ),
    );
  }
}
