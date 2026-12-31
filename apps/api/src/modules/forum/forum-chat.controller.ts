// SPDX-License-Identifier: AGPL-3.0-only
// The chat for a forum's members (P3.42 part C2, ADR 0104). For everybody but
// the forum's members the addresses answer as the forum itself does: 404 when
// it is not there for them, and 403 with the same words whether or not there
// is a chat. A message is changed, deleted and reported at /forum-posts/:postId.
import {
  type ForumChatMessage,
  type ForumChatMessagePage,
  ForumChatMessagePageSchema,
  ForumChatMessageSchema,
  type ForumChatMessagesQuery,
  ForumChatMessagesQuerySchema,
  ForumChatNoticesSchema,
  ForumChatReadSchema,
  ForumParamsSchema,
  OkSchema,
  type SendForumChatMessageInput,
  SendForumChatMessageSchema,
  TurnForumChatSchema,
} from "@laganda/shared";
import { Body, Controller, Header, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { CurrentAuthorization, type RequestAuthorization } from "../authorization/index.ts";
import { moderatesHere } from "./forum.context.ts";
import { ForumChatService } from "./forum-chat.service.ts";

const TAGS = ["forum"];
const OK = { ok: true } as const;
const NO_STORE = ["Cache-Control", "no-store"] as const;
const MODERATE = { permission: "forum.moderate", resource: "forum" } as const;
const JOIN = { permission: "forum.chat.join", resource: "forum" } as const;
const READ = { permission: "forum.chat.read", resource: "forum" } as const;
const WRITE = { permission: "forum.chat.write", resource: "forum" } as const;
const BY_HAND = { max: 20, timeWindowMs: 60_000 };
/** As fast as somebody writes; how much in a day is in FORUM_DAILY. */
const SEND_LIMIT = { max: 30, timeWindowMs: 60_000 };

@Controller()
export class ForumChatController {
  private readonly chat: ForumChatService;

  constructor(chat: ForumChatService) {
    this.chat = chat;
  }

  @Endpoint({
    method: "PUT",
    path: "forums/:forumId/chat",
    summary: "Turn the chat for the forum's members on or off",
    tags: TAGS,
    access: MODERATE,
    request: { params: ForumParamsSchema, body: TurnForumChatSchema },
    response: OkSchema,
    rateLimit: BY_HAND,
  })
  async turn(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Body() { on }: { on: boolean },
  ): Promise<{ ok: true }> {
    await this.chat.turn(authz.context, forumId, on);
    return OK;
  }

  @Endpoint({
    method: "PUT",
    path: "forums/:forumId/chat/membership",
    summary: "Join the chat; nobody is told",
    tags: TAGS,
    access: JOIN,
    request: { params: ForumParamsSchema },
    response: OkSchema,
    rateLimit: BY_HAND,
  })
  async join(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
  ): Promise<{ ok: true }> {
    await this.chat.join(authz.context, forumId);
    return OK;
  }

  @Endpoint({
    method: "DELETE",
    path: "forums/:forumId/chat/membership",
    summary: "Leave the chat, and stay in the forum; nobody is told",
    tags: TAGS,
    access: JOIN,
    request: { params: ForumParamsSchema },
    response: OkSchema,
  })
  async leave(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
  ): Promise<{ ok: true }> {
    await this.chat.leave(authz.context, forumId);
    return OK;
  }

  @Endpoint({
    method: "PUT",
    path: "forums/:forumId/chat/notices",
    summary: "Tell me when something is written, once until I have read it; off from the start",
    tags: TAGS,
    access: READ,
    request: { params: ForumParamsSchema, body: ForumChatNoticesSchema },
    response: OkSchema,
  })
  async setNotices(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Body() { on }: { on: boolean },
  ): Promise<{ ok: true }> {
    await this.chat.setNotices(authz.context, forumId, on);
    return OK;
  }

  @Endpoint({
    method: "PUT",
    path: "forums/:forumId/chat/read",
    summary: "I have read as far as this message; nobody else is told",
    tags: TAGS,
    access: READ,
    request: { params: ForumParamsSchema, body: ForumChatReadSchema },
    response: OkSchema,
  })
  async markRead(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Body() { messageId }: { messageId: string },
  ): Promise<{ ok: true }> {
    await this.chat.markRead(authz.context, forumId, messageId);
    return OK;
  }

  @Endpoint({
    method: "GET",
    path: "forums/:forumId/chat/messages",
    summary: "The latest messages, the newest last; those before `cursor`, or those since `after`",
    tags: TAGS,
    access: READ,
    request: { params: ForumParamsSchema, query: ForumChatMessagesQuerySchema },
    response: ForumChatMessagePageSchema,
  })
  @Header(...NO_STORE)
  messages(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Query() query: ForumChatMessagesQuery,
  ): Promise<ForumChatMessagePage> {
    return this.chat.messages(authz.context, forumId, query, { moderates: moderatesHere(authz) });
  }

  @Endpoint({
    method: "POST",
    path: "forums/:forumId/chat/messages",
    summary: "Write in the chat: text only; sent twice with the same `clientId` it is one message",
    tags: TAGS,
    access: WRITE,
    request: { params: ForumParamsSchema, body: SendForumChatMessageSchema },
    response: ForumChatMessageSchema,
    status: 201,
    rateLimit: SEND_LIMIT,
  })
  send(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Body() body: SendForumChatMessageInput,
  ): Promise<ForumChatMessage> {
    return this.chat.send(authz.context, forumId, body);
  }
}
