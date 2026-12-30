// SPDX-License-Identifier: AGPL-3.0-only
// The conversation in a plan for one person's development (P3.41 part B,
// ADR 0103 decision 7; docs/dpia-development-plan.md).
// - Nobody is added and nobody joins: who reads it follows from the plan and is
//   asked at every request, by the endpoint's policy (developmentRights) and by
//   row-level security. A leader reads from the day they began to lead the team.
// - Somebody under 18 is never alone in it with an adult: without a guardian
//   nobody writes. Nor when the plan is closed or waits for a yes.
// - It is the chat's messages, sealed, with the chat's rules on who may write to
//   a child, on what is changed or taken back, and with "Anmäl".
// - Events, notices, the audit log, the history and the logs hold IDs, never words.

import { audit, type Database, outbox, type TenantContext, type Tx } from "@laganda/db";
import {
  type AuditAction,
  DEVELOPMENT_PLAN_AGES,
  type DevelopmentConversationClosed,
  type ReportDevelopmentMessageInput,
  type WriteDevelopmentMessageInput,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId } from "../../platform/domain/run.ts";
import type { DevelopmentPlanResource } from "../authorization/index.ts";
import {
  type ChatService,
  type OpenedMessage,
  type SafeguardingService,
  SealedMessages,
} from "../chat/index.ts";
import type { RealtimePublisher } from "../realtime/index.ts";
import * as repo from "./development-plans.repository.ts";
import type { PlanAccess } from "./plan-access.ts";

export interface MessageView extends Omit<OpenedMessage, "as"> {
  writtenAs: string;
  mine: boolean;
}
export interface ConversationView {
  items: MessageView[];
  nextCursor: string | null;
  unread: number;
  closed: DevelopmentConversationClosed | "chat" | null;
}

/** How many are read at a time for a copy. */
const COPY_PAGE = 500;

export class DevelopmentConversationService {
  private readonly db: Database;
  private readonly chat: ChatService;
  private readonly safeguarding: SafeguardingService;
  private readonly publisher: RealtimePublisher;
  private readonly messages: SealedMessages;
  /** Whether the club has the chat, as the request's guard has read it. */
  private readonly hasChat: (clubId: string) => boolean;

  constructor(
    db: Database,
    deps: {
      encryption: FieldEncryption;
      chat: ChatService;
      safeguarding: SafeguardingService;
      publisher: RealtimePublisher;
      hasChat: (clubId: string) => boolean;
    },
  ) {
    this.db = db;
    this.chat = deps.chat;
    this.safeguarding = deps.safeguarding;
    this.publisher = deps.publisher;
    this.messages = new SealedMessages(deps.encryption);
    this.hasChat = deps.hasChat;
  }

  read(
    context: TenantContext,
    { plan, rights }: PlanAccess,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<ConversationView> {
    const me = actorPersonId(context);
    const from = rights.readsFrom;
    const closed = rights.conversationClosed ?? (this.hasChat(plan.clubId) ? null : "chat");
    return this.db.withTenant(context, async (tx) => {
      const { chatId } = plan;
      if (!chatId) return { items: [], nextCursor: null, unread: 0, closed };
      const { items, nextCursor } = await this.messages.pageInTx(tx, chatId, {
        from,
        cursor: page.cursor ?? null,
        limit: page.limit,
      });
      const after = await repo.lastRead(tx, plan.planId, me);
      return {
        items: await this.views(tx, plan, me, items),
        nextCursor,
        unread: await this.messages.unreadInTx(tx, chatId, { personId: me, after, from }),
        closed,
      };
    });
  }

  private async views(
    tx: Tx,
    plan: DevelopmentPlanResource,
    me: string,
    items: readonly OpenedMessage[],
  ): Promise<MessageView[]> {
    const goals = await repo.goalsThere(
      tx,
      plan.planId,
      items.flatMap((m) => m.goalId ?? []),
    );
    return items.map(({ as, ...m }) => ({
      ...m,
      text: m.hidden ? "" : m.text,
      goalId: m.goalId && !m.hidden && goals.has(m.goalId) ? m.goalId : null,
      writtenAs: as,
      mine: m.senderId === me,
    }));
  }

  /** The first message opens the conversation. */
  async write(
    context: TenantContext,
    { plan, rights }: PlanAccess,
    input: WriteDevelopmentMessageInput,
  ): Promise<string> {
    const me = actorPersonId(context);
    const as = rights.converse;
    if (!as) throw new DomainError("not_allowed");
    const { id, tell } = await this.db.withTenant(context, async (tx) => {
      // Those who write to a child follow the chat's rules; nobody who is muted writes.
      await this.chat.requireMayWriteToInTx(
        tx,
        plan.clubId,
        me,
        as === "leader" ? [plan.personId] : [],
      );
      const goalId = input.goalId ?? null;
      if (goalId && !(await repo.goalsThere(tx, plan.planId, [goalId])).has(goalId)) {
        throw new DomainError("not_found");
      }
      const written = await this.messages.writeInTx(
        tx,
        {
          clubId: plan.clubId,
          chatId: await this.chatOf(tx, plan),
          hasChildren: plan.age === null || plan.age < DEVELOPMENT_PLAN_AGES.adult,
        },
        me,
        { id: input.clientId, text: input.text.trim(), as, goalId },
      );
      if (!written.created) return { id: written.id, tell: [] };
      const at = { clubId: plan.clubId, planId: plan.planId };
      await repo.setLastRead(tx, { ...at, personId: me, messageId: written.id });
      await repo.touchPlan(tx, plan.planId);
      await this.record(tx, "development_plan.message_written", plan.planId);
      await outbox.publish(tx, "development_plan.message_written", {
        ...at,
        messageId: written.id,
        byPersonId: me,
      });
      return { id: written.id, tell: await this.readers(tx, plan) };
    });
    await this.tell(plan, tell);
    return id;
  }

  private async chatOf(tx: Tx, plan: DevelopmentPlanResource): Promise<string> {
    if (plan.chatId) return plan.chatId;
    const there = await repo.lockChat(tx, plan.planId);
    if (there) return there;
    const chatId = await this.messages.createInTx(tx, plan.clubId);
    await repo.setChat(tx, plan.planId, chatId);
    return chatId;
  }

  /** One's own. What it said before is kept, and shown with it. */
  async change(
    context: TenantContext,
    { plan, rights }: PlanAccess,
    messageId: string,
    text: string,
  ): Promise<void> {
    const me = actorPersonId(context);
    const tell = await this.db.withTenant(context, async (tx) => {
      await this.chat.requireMayWriteToInTx(
        tx,
        plan.clubId,
        me,
        rights.converse === "leader" ? [plan.personId] : [],
      );
      const message = { id: messageId, from: rights.readsFrom, writerId: me, text: text.trim() };
      if (!(await this.messages.changeInTx(tx, plan.chatId, message))) return [];
      await this.record(tx, "development_plan.message_changed", plan.planId);
      return this.readers(tx, plan);
    });
    await this.tell(plan, tell);
  }

  /** One's own: nobody sees it any more. It is kept as long as the rest (ADR 0047). */
  async remove(
    context: TenantContext,
    { plan, rights }: PlanAccess,
    messageId: string,
  ): Promise<void> {
    const me = actorPersonId(context);
    const tell = await this.db.withTenant(context, async (tx) => {
      const message = { id: messageId, from: rights.readsFrom, writerId: me };
      if (!(await this.messages.hideInTx(tx, plan.chatId, message))) return [];
      await this.record(tx, "development_plan.message_removed", plan.planId);
      return this.readers(tx, plan);
    });
    await this.tell(plan, tell);
  }

  /** Everything up to a message that the caller can read. */
  markRead(context: TenantContext, { plan, rights }: PlanAccess, messageId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      await this.messages.findInTx(tx, plan.chatId, messageId, rights.readsFrom);
      await repo.setLastRead(tx, {
        clubId: plan.clubId,
        planId: plan.planId,
        personId: actorPersonId(context),
        messageId,
      });
    });
  }

  /** To the safeguarding officers, but for the one it is about, who is told nothing. */
  report(
    context: TenantContext,
    { plan, rights }: PlanAccess,
    messageId: string,
    input: ReportDevelopmentMessageInput,
  ): Promise<string> {
    return this.db.withTenant(context, async (tx) => {
      const message = await this.messages.findInTx(tx, plan.chatId, messageId, rights.readsFrom);
      return this.safeguarding.reportInTx(tx, context, message.chatId, message, input);
    });
  }

  /** All of it, oldest first, for a copy. Of what is hidden only `ownerId`'s own is there. */
  async copyInTx(tx: Tx, chatId: string | null, ownerId?: string): Promise<OpenedMessage[]> {
    const all: OpenedMessage[] = [];
    let cursor: string | null = null;
    while (chatId) {
      const page = await this.messages.pageInTx(tx, chatId, {
        from: null,
        cursor,
        limit: COPY_PAGE,
      });
      all.push(...page.items);
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    return all.filter((m) => !m.hidden || m.senderId === ownerId).reverse();
  }

  /** What somebody has written in others' plans that they still read. For a job. */
  async writtenInTx(tx: Tx, clubId: string, personId: string): Promise<OpenedMessage[]> {
    return this.messages.openInTx(tx, await repo.messagesWrittenBy(tx, clubId, personId));
  }

  private async readers(tx: Tx, plan: DevelopmentPlanResource): Promise<string[]> {
    return (await repo.conversationReaders(tx, plan.planId)).map((r) => r.personId);
  }

  /** Their open pages fetch it again, through the API. */
  private async tell(plan: DevelopmentPlanResource, readers: readonly string[]): Promise<void> {
    if (readers.length === 0) return;
    await this.publisher.toPeople(readers, {
      type: "development_plan.changed",
      clubId: plan.clubId,
      planId: plan.planId,
    });
  }

  private record(tx: Tx, action: AuditAction, planId: string): Promise<void> {
    return audit.record(tx, { action, resourceType: "development_plan", resourceId: planId });
  }
}
