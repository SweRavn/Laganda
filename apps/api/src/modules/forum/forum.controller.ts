// SPDX-License-Identifier: AGPL-3.0-only
// The forum (P3.42 part B, ADR 0104). Every address answers 404 while
// FEATURE_FORUM is off, and to everybody it is not for: under 18, without a
// birth date, or of clubs it is not open to. Nothing here is public, and
// nothing is kept by a proxy.

import {
  type CreateForumPostInput,
  CreateForumPostSchema,
  type CreateForumThreadInput,
  CreateForumThreadSchema,
  type Forum,
  type ForumDecisionPage,
  ForumDecisionPageSchema,
  ForumDecisionParamsSchema,
  type ForumHiddenAuthorPage,
  ForumHiddenAuthorPageSchema,
  ForumHiddenAuthorParamsSchema,
  ForumObjectionSchema,
  ForumParamsSchema,
  ForumPictureParamsSchema,
  ForumPostParamsSchema,
  type ForumPostsQuery,
  ForumPostsQuerySchema,
  type ForumSearchQuery,
  ForumSearchQuerySchema,
  ForumsSchema,
  type ForumThread,
  type ForumThreadPage,
  ForumThreadPageSchema,
  ForumThreadParamsSchema,
  ForumThreadSchema,
  type ForumThreadsQuery,
  ForumThreadsQuerySchema,
  type ForumWritten,
  ForumWrittenSchema,
  MarkForumAnswerSchema,
  OkSchema,
  type OwnForumPostPage,
  OwnForumPostPageSchema,
  type OwnForumPostsQuery,
  OwnForumPostsQuerySchema,
  type PictureUploadStarted,
  PictureUploadStartedSchema,
  type ReportForumPostInput,
  ReportForumPostSchema,
  type StartForumPictureInput,
  StartForumPictureSchema,
  type UpdateForumPostInput,
  UpdateForumPostSchema,
} from "@laganda/shared";
import { Body, Controller, Header, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  operatorActor,
  type RequestAuthorization,
} from "../authorization/index.ts";
import { ForumService } from "./forum.service.ts";

const TAGS = ["forum"];
const OK = { ok: true } as const;
const NO_STORE = ["Cache-Control", "no-store"] as const;
const READ = { permission: "forum.read", resource: "forum" } as const;
const WRITE = { permission: "forum.write", resource: "forum" } as const;
const OWN = { permission: "forum.own_posts", resource: "forum" } as const;
const ME = { authenticated: true } as const;
/** Writing is done by hand: the limits of a day are in FORUM_DAILY. */
const BY_HAND = { max: 20, timeWindowMs: 60_000 };
const SEARCHES = { max: 60, timeWindowMs: 60_000 };

/** With the capability and a second factor, a moderator reads as an operator. */
const moderates = ({ actor }: RequestAuthorization) => actor.hasCapability("forum") && actor.mfa;
const reader = (authz: RequestAuthorization) =>
  moderates(authz) ? operatorActor(authz.context) : authz.context;

@Controller()
export class ForumController {
  private readonly forum: ForumService;

  constructor(forum: ForumService) {
    this.forum = forum;
  }

  @Endpoint({
    method: "GET",
    path: "me/forums",
    summary: "The forums I read, whether I can write, and from which of my clubs",
    tags: TAGS,
    access: ME,
    response: ForumsSchema,
  })
  @Header(...NO_STORE)
  forums(@CurrentAuthorization() authz: RequestAuthorization): Promise<{ items: Forum[] }> {
    return this.forum.forums(authz.context);
  }

  @Endpoint({
    method: "GET",
    path: "forums/:forumId/threads",
    summary: "Questions, wishes and news, the latest first; or the wishes with the most votes",
    tags: TAGS,
    access: READ,
    request: { params: ForumParamsSchema, query: ForumThreadsQuerySchema },
    response: ForumThreadPageSchema,
  })
  @Header(...NO_STORE)
  threads(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Query() query: ForumThreadsQuery,
  ): Promise<ForumThreadPage> {
    return this.forum.threads(reader(authz), forumId, query);
  }

  @Endpoint({
    method: "GET",
    path: "forums/:forumId/search",
    summary: "Threads with the words, the best first; `alike`: like a question being written",
    tags: TAGS,
    access: READ,
    request: { params: ForumParamsSchema, query: ForumSearchQuerySchema },
    response: ForumThreadPageSchema,
    rateLimit: SEARCHES,
  })
  @Header(...NO_STORE)
  search(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Query() query: ForumSearchQuery,
  ): Promise<ForumThreadPage> {
    return this.forum.search(reader(authz), forumId, query);
  }

  @Endpoint({
    method: "POST",
    path: "forums/:forumId/threads",
    summary: "Ask a question or wish for something; the same `clientId` again is the same post",
    tags: TAGS,
    access: WRITE,
    request: { params: ForumParamsSchema, body: CreateForumThreadSchema },
    response: ForumWrittenSchema,
    status: 201,
    rateLimit: BY_HAND,
  })
  createThread(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Body() body: CreateForumThreadInput,
  ): Promise<ForumWritten> {
    return this.forum.createThread(authz.context, forumId, body);
  }

  @Endpoint({
    method: "GET",
    path: "forum-threads/:threadId",
    summary: "A question, a wish or news with its answers; an author is a name and a club",
    tags: TAGS,
    access: READ,
    request: { params: ForumThreadParamsSchema, query: ForumPostsQuerySchema },
    response: ForumThreadSchema,
  })
  @Header(...NO_STORE)
  thread(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("threadId") threadId: string,
    @Query() query: ForumPostsQuery,
  ): Promise<ForumThread> {
    return this.forum.thread(reader(authz), threadId, query, { moderates: moderates(authz) });
  }

  @Endpoint({
    method: "POST",
    path: "forum-threads/:threadId/posts",
    summary: "Answer; the same `clientId` again is the same post",
    tags: TAGS,
    access: WRITE,
    request: { params: ForumThreadParamsSchema, body: CreateForumPostSchema },
    response: ForumWrittenSchema,
    status: 201,
    rateLimit: BY_HAND,
  })
  answer(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("threadId") threadId: string,
    @Body() body: CreateForumPostInput,
  ): Promise<ForumWritten> {
    return this.forum.answer(authz.context, threadId, body);
  }

  @Endpoint({
    method: "PUT",
    path: "forum-threads/:threadId/vote",
    summary: "Vote for a wish: once for each person, and nobody is told who voted",
    tags: TAGS,
    access: WRITE,
    request: { params: ForumThreadParamsSchema },
    response: OkSchema,
    rateLimit: SEARCHES,
  })
  async vote(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("threadId") threadId: string,
  ): Promise<{ ok: true }> {
    await this.forum.vote(authz.context, threadId, true);
    return OK;
  }

  @Endpoint({
    method: "DELETE",
    path: "forum-threads/:threadId/vote",
    summary: "Take my vote back",
    tags: TAGS,
    access: READ,
    request: { params: ForumThreadParamsSchema },
    response: OkSchema,
    rateLimit: SEARCHES,
  })
  async takeVoteBack(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("threadId") threadId: string,
  ): Promise<{ ok: true }> {
    await this.forum.vote(authz.context, threadId, false);
    return OK;
  }

  @Endpoint({
    method: "PUT",
    path: "forum-threads/:threadId/helped",
    summary: "Mark the answer that helped, or none: whoever asked",
    tags: TAGS,
    access: OWN,
    request: { params: ForumThreadParamsSchema, body: MarkForumAnswerSchema },
    response: OkSchema,
  })
  async markHelped(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("threadId") threadId: string,
    @Body() { postId }: { postId: string | null },
  ): Promise<{ ok: true }> {
    await this.forum.markHelped(authz.context, threadId, postId);
    return OK;
  }

  // --- A post ---------------------------------------------------------------------------------

  @Endpoint({
    method: "PATCH",
    path: "forum-posts/:postId",
    summary: "Change my post, at any time; `pictures` are all it shall have",
    tags: TAGS,
    access: OWN,
    request: { params: ForumPostParamsSchema, body: UpdateForumPostSchema },
    response: OkSchema,
    rateLimit: BY_HAND,
  })
  async update(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("postId") postId: string,
    @Body() body: UpdateForumPostInput,
  ): Promise<{ ok: true }> {
    await this.forum.updatePost(authz.context, postId, body);
    return OK;
  }

  @Endpoint({
    method: "DELETE",
    path: "forum-posts/:postId",
    summary: "Delete my post with its pictures, at any time",
    tags: TAGS,
    access: OWN,
    request: { params: ForumPostParamsSchema },
    response: OkSchema,
  })
  async remove(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("postId") postId: string,
  ): Promise<{ ok: true }> {
    await this.forum.deletePost(authz.context, postId);
    return OK;
  }

  @Endpoint({
    method: "POST",
    path: "forum-posts/:postId/reports",
    summary: "Report a post to whoever runs the service; nobody is told who reported",
    tags: TAGS,
    access: READ,
    request: { params: ForumPostParamsSchema, body: ReportForumPostSchema },
    response: OkSchema,
    status: 201,
    rateLimit: BY_HAND,
  })
  async report(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("postId") postId: string,
    @Body() body: ReportForumPostInput,
  ): Promise<{ ok: true }> {
    await this.forum.report(authz.context, postId, body);
    return OK;
  }

  @Endpoint({
    method: "PUT",
    path: "forum-posts/:postId/hidden-author",
    summary: "Do not show me what the author of this post writes; they are not told",
    tags: TAGS,
    access: READ,
    request: { params: ForumPostParamsSchema },
    response: OkSchema,
  })
  async hideAuthor(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("postId") postId: string,
  ): Promise<{ ok: true }> {
    await this.forum.hideAuthor(authz.context, postId);
    return OK;
  }

  // --- Pictures ----------------------------------------------------------------------------------

  @Endpoint({
    method: "POST",
    path: "forums/:forumId/pictures",
    summary: "Start uploading a picture for a post that is being written",
    tags: TAGS,
    access: WRITE,
    request: { params: ForumParamsSchema, body: StartForumPictureSchema },
    response: PictureUploadStartedSchema,
    status: 201,
    rateLimit: BY_HAND,
  })
  startPicture(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumId") forumId: string,
    @Body() body: StartForumPictureInput,
  ): Promise<PictureUploadStarted> {
    return this.forum.startPicture(authz.context, forumId, body);
  }

  @Endpoint({
    method: "POST",
    path: "forum-pictures/:forumPictureId/uploaded",
    summary: "My picture is uploaded: check it, take place data away and make its images",
    tags: TAGS,
    access: ME,
    request: { params: ForumPictureParamsSchema },
    response: OkSchema,
    status: 200,
  })
  async completePicture(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("forumPictureId") pictureId: string,
  ): Promise<{ ok: true }> {
    await this.forum.completePicture(authz.context, pictureId);
    return OK;
  }

  // --- One's own, for oneself only ------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "me/forum-posts",
    summary: "What I have written in the forum, the newest first; nobody else has such a page",
    tags: TAGS,
    access: ME,
    request: { query: OwnForumPostsQuerySchema },
    response: OwnForumPostPageSchema,
  })
  @Header(...NO_STORE)
  ownPosts(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: OwnForumPostsQuery,
  ): Promise<OwnForumPostPage> {
    return this.forum.ownPosts(authz.context, query);
  }

  @Endpoint({
    method: "GET",
    path: "me/forum-decisions",
    summary: "What a moderator has decided about me, and why",
    tags: TAGS,
    access: ME,
    request: { query: ForumPostsQuerySchema },
    response: ForumDecisionPageSchema,
  })
  @Header(...NO_STORE)
  ownDecisions(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: ForumPostsQuery,
  ): Promise<ForumDecisionPage> {
    return this.forum.ownDecisions(authz.context, query);
  }

  @Endpoint({
    method: "POST",
    path: "me/forum-decisions/:decisionId/objection",
    summary: "Object, once; somebody else than the one who decided answers",
    tags: TAGS,
    access: ME,
    request: { params: ForumDecisionParamsSchema, body: ForumObjectionSchema },
    response: OkSchema,
    status: 201,
    rateLimit: BY_HAND,
  })
  async object(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("decisionId") decisionId: string,
    @Body() { body }: { body: string },
  ): Promise<{ ok: true }> {
    await this.forum.object(authz.context, decisionId, body);
    return OK;
  }

  @Endpoint({
    method: "GET",
    path: "me/forum-hidden-authors",
    summary: "Those whose posts I have hidden for myself",
    tags: TAGS,
    access: ME,
    request: { query: ForumPostsQuerySchema },
    response: ForumHiddenAuthorPageSchema,
  })
  @Header(...NO_STORE)
  hiddenAuthors(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: ForumPostsQuery,
  ): Promise<ForumHiddenAuthorPage> {
    return this.forum.hiddenAuthors(authz.context, query);
  }

  @Endpoint({
    method: "DELETE",
    path: "me/forum-hidden-authors/:hiddenAuthorId",
    summary: "Show me what they write again",
    tags: TAGS,
    access: ME,
    request: { params: ForumHiddenAuthorParamsSchema },
    response: OkSchema,
  })
  async showAuthor(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param("hiddenAuthorId") id: string,
  ): Promise<{ ok: true }> {
    await this.forum.showAuthor(authz.context, id);
    return OK;
  }
}
