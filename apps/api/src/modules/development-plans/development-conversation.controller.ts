// SPDX-License-Identifier: AGPL-3.0-only
// The conversation in a plan for one person's development (P3.41 part B). It
// has its own addresses: it is in no list of chats and in no search. To write
// needs the club's chat; to read, take back and report never does.
import {
  type ChangeDevelopmentMessageInput,
  ChangeDevelopmentMessageSchema,
  ChatReportCreatedSchema,
  type DevelopmentConversation,
  type DevelopmentConversationQuery,
  DevelopmentConversationQuerySchema,
  DevelopmentConversationSchema,
  type DevelopmentId,
  DevelopmentIdSchema,
  DevelopmentMessageParamsSchema,
  DevelopmentPlanParamsSchema,
  ReadDevelopmentConversationSchema,
  type ReportDevelopmentMessageInput,
  ReportDevelopmentMessageSchema,
  type WriteDevelopmentMessageInput,
  WriteDevelopmentMessageSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  PersonPresenter,
  type RequestAuthorization,
} from "../authorization/index.ts";
import { RequiresEntitlement } from "../entitlements/index.ts";
import { TrainingNames } from "../my-training/index.ts";
import { PeopleService } from "../people/index.ts";
import { DevelopmentConversationService } from "./development-conversation.service.ts";
import { DevelopmentPlansService } from "./development-plans.service.ts";
import { of, plan, TAGS } from "./plan-access.ts";

const BASE = "development-plans/:planId/conversation";
type MessageParams = z.infer<typeof DevelopmentMessageParamsSchema>;

@Controller()
export class DevelopmentConversationController {
  private readonly service: DevelopmentConversationService;
  private readonly plans: DevelopmentPlansService;
  private readonly names: TrainingNames;

  constructor(
    service: DevelopmentConversationService,
    plans: DevelopmentPlansService,
    people: PeopleService,
    presenter: PersonPresenter,
  ) {
    this.service = service;
    this.plans = plans;
    this.names = new TrainingNames(people, presenter);
  }

  @Endpoint({
    method: "GET",
    path: BASE,
    summary: "The conversation in a plan, newest first; a leader's from the day they came",
    tags: TAGS,
    access: plan("read"),
    request: { params: DevelopmentPlanParamsSchema, query: DevelopmentConversationQuerySchema },
    response: DevelopmentConversationSchema,
  })
  async read(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: DevelopmentConversationQuery,
  ): Promise<DevelopmentConversation> {
    const [context, access] = of(authz);
    const { clubId, personId } = access.plan;
    const view = await this.conversation.read(context, access, query);
    const people = await this.names.inClub(authz, clubId, [
      personId,
      ...view.items.map((m) => m.senderId),
    ]);
    // A protected person whose name the leader may not see: the plan is not there.
    if (!people.has(personId)) throw new DomainError("not_found");
    return {
      items: view.items.map(({ senderId, createdAt, editedAt, earlier, ...m }) => ({
        ...m,
        author: people.get(senderId) ?? null,
        earlier: earlier.map((v) => ({ text: v.text, writtenAt: v.writtenAt.toISOString() })),
        createdAt: createdAt.toISOString(),
        editedAt: editedAt?.toISOString() ?? null,
      })),
      nextCursor: view.nextCursor,
      unread: view.unread,
      closed: view.closed,
      canWrite: view.closed === null && access.rights.converse !== null,
      readsFrom: access.rights.readsFrom?.toISOString() ?? null,
    };
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/messages`,
    summary: "Write to everybody who reads the plan; the same clientId again is the same message",
    tags: TAGS,
    access: plan("converse"),
    request: { params: DevelopmentPlanParamsSchema, body: WriteDevelopmentMessageSchema },
    response: DevelopmentIdSchema,
    status: 201,
  })
  @RequiresEntitlement("chat")
  async write(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: WriteDevelopmentMessageInput,
  ): Promise<DevelopmentId> {
    return { id: await this.conversation.write(...of(authz), body) };
  }

  @Endpoint({
    method: "PUT",
    path: `${BASE}/messages/:messageId`,
    summary: "Change my message; what it said before stays with it",
    tags: TAGS,
    access: plan("converse"),
    request: { params: DevelopmentMessageParamsSchema, body: ChangeDevelopmentMessageSchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("chat")
  async change(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { messageId }: MessageParams,
    @Body() { text }: ChangeDevelopmentMessageInput,
  ): Promise<null> {
    await this.conversation.change(...of(authz), messageId, text);
    return null;
  }

  @Endpoint({
    method: "DELETE",
    path: `${BASE}/messages/:messageId`,
    summary: "Take my message back: nobody sees it any more",
    tags: TAGS,
    access: plan("read"),
    request: { params: DevelopmentMessageParamsSchema },
    response: z.null(),
    status: 204,
  })
  async remove(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { messageId }: MessageParams,
  ): Promise<null> {
    await this.conversation.remove(...of(authz), messageId);
    return null;
  }

  @Endpoint({
    method: "PUT",
    path: `${BASE}/read`,
    summary: "I have read up to this message",
    tags: TAGS,
    access: plan("read"),
    request: { params: DevelopmentPlanParamsSchema, body: ReadDevelopmentConversationSchema },
    response: z.null(),
    status: 204,
  })
  async markRead(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() { messageId }: z.infer<typeof ReadDevelopmentConversationSchema>,
  ): Promise<null> {
    await this.conversation.markRead(...of(authz), messageId);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: `${BASE}/messages/:messageId/report`,
    summary: "Report a message to the club's safeguarding officers, but for the one it is about",
    tags: TAGS,
    access: plan("read"),
    request: { params: DevelopmentMessageParamsSchema, body: ReportDevelopmentMessageSchema },
    response: ChatReportCreatedSchema,
    status: 201,
  })
  async report(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { messageId }: MessageParams,
    @Body() body: ReportDevelopmentMessageInput,
  ): Promise<DevelopmentId> {
    return { id: await this.conversation.report(...of(authz), messageId, body) };
  }

  private get conversation(): DevelopmentConversationService {
    if (!this.plans.switchedOn) throw new DomainError("not_found");
    return this.service;
  }
}
