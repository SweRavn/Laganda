// SPDX-License-Identifier: AGPL-3.0-only
// The blog inside the club (P3.29, ADR 0094): a group's posts, the club's,
// and one post, for those it is for. Writing them is posts.controller.ts.
import {
  ClubParamsSchema,
  type ClubPostList,
  ClubPostListSchema,
  GroupParamsSchema,
  type GroupPostList,
  GroupPostListSchema,
  type GroupPostsNew,
  GroupPostsNewSchema,
  type PersonSummary,
  PostParamsSchema,
  type PostsQuery,
  PostsQuerySchema,
  type PublicReportReceipt,
  PublicReportReceiptSchema,
  type PutGroupPostSettingsInput,
  PutGroupPostSettingsSchema,
  type PutPostNoticesInput,
  PutPostNoticesSchema,
  type ReadPost,
  ReadPostSchema,
  type ReadPostSummary,
  type ReportPostInput,
  ReportPostSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  canReadPublicPost,
  CurrentAuthorization,
  PersonPresenter,
  publishesAs,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { PeopleService } from "../people/index.ts";
import { InsidePostsService, type ListedPost } from "./inside-posts.service.ts";

const TAGS = ["posts"];
const EmptySchema = z.object({}).openapi("Empty");
type Row = Pick<
  ListedPost,
  | "id"
  | "clubId"
  | "groupId"
  | "groupName"
  | "kind"
  | "reach"
  | "sectionId"
  | "sectionName"
  | "title"
  | "authorPersonId"
  | "publishedAt"
>;

@Controller()
export class InsidePostsController {
  private readonly posts: InsidePostsService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(posts: InsidePostsService, people: PeopleService, presenter: PersonPresenter) {
    this.posts = posts;
    this.people = people;
    this.presenter = presenter;
  }

  /** People only as the caller may see them. */
  private async shown(
    authz: RequestAuthorization,
    clubId: string,
    ids: readonly (string | null)[],
  ): Promise<Map<string, PersonSummary>> {
    const wanted = [...new Set(ids.flatMap((id) => (id ? [id] : [])))];
    if (wanted.length === 0) return new Map();
    const rows = await this.people.summaries(tenantContext(authz, clubId), wanted);
    return new Map((await this.presenter.present(authz, clubId, rows)).map((p) => [p.id, p]));
  }

  private head(post: Row, people: Map<string, PersonSummary>) {
    return {
      id: post.id,
      clubId: post.clubId,
      group: post.groupId ? { id: post.groupId, name: post.groupName ?? "" } : null,
      kind: post.kind,
      reach: post.reach,
      section: post.sectionId ? { id: post.sectionId, name: post.sectionName ?? "" } : null,
      title: post.title,
      author: (post.authorPersonId && people.get(post.authorPersonId)) || null,
      publishedAt: new Date(post.publishedAt).toISOString(),
    };
  }

  private async summaries(
    authz: RequestAuthorization,
    clubId: string,
    items: readonly ListedPost[],
  ): Promise<ReadPostSummary[]> {
    const people = await this.shown(
      authz,
      clubId,
      items.map((p) => p.authorPersonId),
    );
    return items.map((p) => ({ ...this.head(p, people), picture: p.picture }));
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/posts",
    summary: "A group's posts inside the club, newest first: those that are for the caller",
    tags: TAGS,
    access: { permission: "group.read", resource: "group" },
    request: { params: GroupParamsSchema, query: PostsQuerySchema },
    response: GroupPostListSchema,
  })
  async ofGroup(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PostsQuery,
  ): Promise<GroupPostList> {
    const group = resourceOf(authz, "group");
    const { items, lastSeenAt, ...rest } = await this.posts.ofGroup(
      tenantContext(authz, group.clubId),
      group.groupId,
      { cursor: query.cursor ?? null, limit: query.limit },
      publishesAs(authz.actor, group.clubId, group) !== null,
    );
    return {
      ...rest,
      items: await this.summaries(authz, group.clubId, items),
      lastSeenAt: lastSeenAt && new Date(lastSeenAt).toISOString(),
      canWrite: rest.canWrite && !authz.actor.onBehalfOf,
    };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/posts",
    summary: "The posts inside the club that are for the caller: the club's, sections' and teams'",
    tags: TAGS,
    access: { permission: "club.read", resource: "club" },
    request: { params: ClubParamsSchema, query: PostsQuerySchema },
    response: ClubPostListSchema,
  })
  async ofClub(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PostsQuery,
  ): Promise<ClubPostList> {
    const { clubId } = resourceOf(authz, "club");
    const { items, nextCursor } = await this.posts.ofClub(tenantContext(authz, clubId), {
      cursor: query.cursor ?? null,
      limit: query.limit,
    });
    return { items: await this.summaries(authz, clubId, items), nextCursor };
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/posts/new",
    summary: "Whether there is something new for the caller in the group's posts",
    tags: TAGS,
    access: { permission: "group.read", resource: "group" },
    request: { params: GroupParamsSchema },
    response: GroupPostsNewSchema,
  })
  async isNew(@CurrentAuthorization() authz: RequestAuthorization): Promise<GroupPostsNew> {
    const group = resourceOf(authz, "group");
    const publishes = publishesAs(authz.actor, group.clubId, group) !== null;
    const context = tenantContext(authz, group.clubId);
    const { canWrite, ...rest } = await this.posts.glance(context, group.groupId, publishes);
    // A temporary group has no blog (ADR 0101).
    const blog = group.groupKind !== "occasion";
    return { ...rest, canWrite: canWrite && blog && !authz.actor.onBehalfOf };
  }

  @Endpoint({
    method: "POST",
    path: "groups/:groupId/posts/seen",
    summary: "The caller has looked at the group's posts",
    tags: TAGS,
    access: { permission: "group.read", resource: "group" },
    request: { params: GroupParamsSchema },
    response: EmptySchema,
    status: 200,
  })
  async seen(@CurrentAuthorization() authz: RequestAuthorization): Promise<Record<string, never>> {
    const group = resourceOf(authz, "group");
    await this.posts.seen(tenantContext(authz, group.clubId), group.groupId);
    return {};
  }

  @Endpoint({
    method: "PUT",
    path: "groups/:groupId/posts/notices",
    summary: "Be told, or not, about new posts in a group one is in",
    tags: TAGS,
    access: { permission: "group.read", resource: "group" },
    request: { params: GroupParamsSchema, body: PutPostNoticesSchema },
    response: EmptySchema,
  })
  async notices(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: PutPostNoticesInput,
  ): Promise<Record<string, never>> {
    const group = resourceOf(authz, "group");
    const context = tenantContext(authz, group.clubId);
    await this.posts.setNotices(context, group.groupId, body.notify);
    return {};
  }

  @Endpoint({
    method: "PUT",
    path: "groups/:groupId/posts/settings",
    summary: "Whether the group's members may write posts",
    tags: TAGS,
    access: { permission: "group.public_posts.publish", resource: "group" },
    request: { params: GroupParamsSchema, body: PutGroupPostSettingsSchema },
    response: EmptySchema,
  })
  async settings(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: PutGroupPostSettingsInput,
  ): Promise<Record<string, never>> {
    const group = resourceOf(authz, "group");
    const context = tenantContext(authz, group.clubId);
    await this.posts.setMemberPosts(context, group.groupId, body.memberPosts);
    return {};
  }

  @Endpoint({
    method: "GET",
    path: "posts/:postId",
    summary: "A published post, as those in the club it is for read it",
    tags: TAGS,
    access: { permission: "post.read", resource: "public_post" },
    request: { params: PostParamsSchema },
    response: ReadPostSchema,
  })
  async one(@CurrentAuthorization() authz: RequestAuthorization): Promise<ReadPost> {
    const resource = resourceOf(authz, "public_post");
    const { clubId, postId } = resource;
    const manage = canReadPublicPost(authz.actor, resource);
    const post = await this.posts.open(tenantContext(authz, clubId), postId, manage);
    const people = await this.shown(authz, clubId, [post.authorPersonId, ...post.mentionedIds]);
    return {
      ...this.head(post, people),
      body: post.body,
      mentions: post.mentionedIds.flatMap((id) => people.get(id) ?? []),
      pictures: post.pictures,
      can: { manage },
    };
  }

  @Endpoint({
    method: "POST",
    path: "posts/:postId/reports",
    summary: "Report a post, or a picture in it, to those who publish; who did is not kept",
    tags: TAGS,
    access: { permission: "post.read", resource: "public_post" },
    request: { params: PostParamsSchema, body: ReportPostSchema },
    response: PublicReportReceiptSchema,
    status: 200,
    clubAccess: "exempt",
  })
  async report(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: ReportPostInput,
  ): Promise<PublicReportReceipt> {
    const resource = resourceOf(authz, "public_post");
    const { clubId, postId } = resource;
    const manages = canReadPublicPost(authz.actor, resource);
    return {
      hidden: await this.posts.report(tenantContext(authz, clubId), postId, body, manages),
    };
  }
}
