// SPDX-License-Identifier: AGPL-3.0-only
// Reading a team's, a section's and the club's own posts (P3.29, ADR 0094).
// Everything here runs as the reader, never as the post desk, so the database
// gives nobody a post that is not for them; the one exception is opening (or
// reporting) a post one manages (`manages`), which its policy has allowed. Links to
// pictures are made only for those app.post_pictures says are shown now.
import { audit, type Database, outbox, type TenantContext } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  mentionedIds,
  mentionToken,
  POST_PICTURE_LINK_SECONDS,
  PUBLIC_POST_PICTURE_SIZES,
  publicPictureKey,
  type ReportPostInput,
  ReportPostSchema,
  withPicturesOf,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import * as inside from "./inside-posts.repository.ts";
import * as posts from "./posts.repository.ts";
import { REPORTS_THAT_HIDE_PER_DAY } from "./public-pages.service.ts";

const [SMALL, LARGE] = [PUBLIC_POST_PICTURE_SIZES[0], PUBLIC_POST_PICTURE_SIZES[1]];

export interface ShownPicture {
  id: string;
  alt: string;
  width: number;
  height: number;
  url: string;
}
export type ListedPost = inside.ReadPostRow & { picture: ShownPicture | null };
export interface ListedPosts {
  items: ListedPost[];
  nextCursor: string | null;
}
export interface GroupPosts extends ListedPosts {
  lastSeenAt: string | null;
  notify: boolean | null;
  canWrite: boolean;
  memberPosts: boolean | null;
}
export type OpenedPost = inside.ReadPostRow & {
  body: string;
  mentionedIds: string[];
  pictures: ShownPicture[];
};

interface Page {
  cursor: string | null;
  limit: number;
}

export class InsidePostsService {
  private readonly db: Database;
  private readonly storage: ObjectStorage | null;

  constructor(db: Database, deps: { storage: ObjectStorage | null }) {
    this.db = db;
    this.storage = deps.storage;
  }

  private pictures(rows: readonly inside.ReadPictureRow[], px: number) {
    const { storage } = this;
    if (!storage) return [];
    return rows.map(({ postId, ...picture }) => ({
      postId,
      picture: {
        ...picture,
        url: storage.presignView(publicPictureKey(picture.id, px), {
          expiresSeconds: POST_PICTURE_LINK_SECONDS,
          signedAt: new Date(),
        }),
      },
    }));
  }

  private async listed(
    tx: Parameters<typeof inside.readPost>[0],
    clubId: string,
    rows: inside.ReadPostRow[],
    limit: number,
  ): Promise<ListedPosts> {
    const items = rows.slice(0, limit);
    const ids = items.map((p) => p.id);
    const pictures = this.pictures(await inside.shownPictures(tx, clubId, ids, true), SMALL);
    return {
      items: items.map((p) => ({
        ...p,
        picture: pictures.find((k) => k.postId === p.id)?.picture ?? null,
      })),
      nextCursor: rows.length > limit ? items.at(-1)!.id : null,
    };
  }

  /** `publishes`: the caller's permissions say so; else it is the team's setting for its members. */
  ofGroup(
    context: TenantContext,
    groupId: string,
    page: Page,
    publishes: boolean,
  ): Promise<GroupPosts> {
    const who = { clubId: context.clubId, personId: actorPersonId(context) };
    return this.db.withTenant(context, async (tx) => {
      const rows = await inside.groupPosts(tx, who, groupId, { ...page, limit: page.limit + 1 });
      const writer = await posts.writerFacts(tx, who.clubId, groupId, who.personId);
      const reads = await inside.isReaderOf(tx, who, groupId);
      const follow = await inside.followOf(tx, who.personId, groupId);
      return {
        ...(await this.listed(tx, who.clubId, rows, page.limit)),
        lastSeenAt: follow?.lastSeenAt ?? null,
        notify: reads ? (follow?.notify ?? false) : null,
        canWrite: publishes || (writer.member && writer.memberPosts),
        memberPosts: publishes ? writer.memberPosts : null,
      };
    });
  }

  ofClub(context: TenantContext, page: Page): Promise<ListedPosts> {
    const who = { clubId: context.clubId, personId: actorPersonId(context) };
    return this.db.withTenant(context, async (tx) => {
      const rows = await inside.clubPosts(tx, who, { ...page, limit: page.limit + 1 });
      return this.listed(tx, who.clubId, rows, page.limit);
    });
  }

  /** For the group's tab; new: the newest the caller reads came after their last look. */
  glance(
    context: TenantContext,
    groupId: string,
    publishes: boolean,
  ): Promise<{ isNew: boolean; hasPosts: boolean; canWrite: boolean }> {
    const who = { clubId: context.clubId, personId: actorPersonId(context) };
    return this.db.withTenant(context, async (tx) => {
      const [newest] = await inside.groupPosts(tx, who, groupId, { cursor: null, limit: 1 });
      const seen = newest && (await inside.followOf(tx, who.personId, groupId))?.lastSeenAt;
      const writer = publishes
        ? null
        : await posts.writerFacts(tx, who.clubId, groupId, who.personId);
      return {
        isNew:
          newest !== undefined &&
          newest.authorPersonId !== who.personId &&
          (!seen || new Date(seen) < new Date(newest.publishedAt)),
        hasPosts: newest !== undefined,
        canWrite: writer === null || (writer.member && writer.memberPosts),
      };
    });
  }

  open(context: TenantContext, postId: string, manages: boolean): Promise<OpenedPost> {
    const { clubId } = context;
    return this.db.withTenant({ ...context, postDesk: manages }, async (tx) => {
      const post = await inside.readPost(tx, clubId, postId);
      if (!post) throw new DomainError("not_found");
      const people = new Map(
        (await posts.mentionsOf(tx, [postId])).map((m) => [m.token, m.personId]),
      );
      const pictures = this.pictures(
        await inside.shownPictures(tx, clubId, [postId], false),
        LARGE,
      );
      // A merged person's old token becomes who they are now; a picture that is
      // not shown (any more) is not in the text either.
      const body = mentionedIds(post.body).reduce(
        (text, token) =>
          text.replaceAll(mentionToken(token), mentionToken(people.get(token) ?? "")),
        withPicturesOf(
          post.body,
          pictures.map((p) => p.picture.id),
        ),
      );
      return {
        ...post,
        body,
        mentionedIds: mentionedIds(body),
        pictures: pictures.map((p) => p.picture),
      };
    });
  }

  /**
   * A reader says that something should not be there. Who it was is told to
   * nobody and kept with nothing, as on the public page (ADR 0077, 13).
   */
  async report(
    context: TenantContext,
    postId: string,
    input: ReportPostInput,
    manages: boolean,
  ): Promise<boolean> {
    const { pictureId, reason, message } = parseInput(ReportPostSchema, input);
    const { clubId } = context;
    // Only what they can see, as when they open it.
    await this.db.withTenant({ ...context, postDesk: manages }, async (tx) => {
      const post = await inside.readPost(tx, clubId, postId);
      const shown = pictureId ? await inside.shownPictures(tx, clubId, [postId], false) : [];
      if (!post || (pictureId && !shown.some((p) => p.id === pictureId))) {
        throw new DomainError("not_found");
      }
    });
    return this.db.withSystem("posts:report", { clubId }, async (tx) => {
      const post = await posts.lockPost(tx, clubId, postId);
      const picture = pictureId ? await posts.lockPicture(tx, clubId, postId, pictureId) : null;
      if (!post || (pictureId && !picture)) throw new DomainError("not_found");
      const hid =
        pictureId !== null &&
        (await posts.hiddenByReports(tx, clubId)) < REPORTS_THAT_HIDE_PER_DAY &&
        (await posts.hideReported(tx, pictureId));
      const reportId = await posts.insertReport(tx, {
        ...{ clubId, postId, pictureId, reason, message },
        hid,
      });
      await audit.record(tx, {
        action: pictureId ? "public_picture.reported" : "public_post.reported",
        resourceType: pictureId ? "public_picture" : "public_post",
        resourceId: pictureId ?? postId,
      });
      await outbox.publish(tx, "public_post.reported", { clubId, postId, reportId });
      // The same picture is gone from the public page.
      if (hid && post.reach === "public") {
        await outbox.publish(tx, "club.public_site.changed", { clubId });
      }
      return hid;
    });
  }

  /** They have looked at the group's posts: nothing there is new now. */
  seen(context: TenantContext, groupId: string): Promise<void> {
    const row = { clubId: context.clubId, personId: actorPersonId(context), groupId };
    return this.db.withTenant(context, (tx) => inside.putFollow(tx, row, { seen: true }));
  }

  /** To be told about new posts in the group; off for everybody until they ask. */
  setNotices(context: TenantContext, groupId: string, notify: boolean): Promise<void> {
    const row = { clubId: context.clubId, personId: actorPersonId(context), groupId };
    return this.db.withTenant(context, async (tx) => {
      if (notify && !(await inside.isReaderOf(tx, row, groupId))) {
        throw new DomainError("not_allowed");
      }
      await inside.putFollow(tx, row, { notify });
    });
  }

  /** The team's members may write; the same switch as on the public page's settings. */
  setMemberPosts(context: TenantContext, groupId: string, on: boolean): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      if (await inside.setMemberPosts(tx, { clubId: context.clubId, groupId, on })) {
        await audit.record(tx, {
          action: "public_post.member_posts_changed",
          resourceType: "group",
          resourceId: groupId,
        });
      }
    });
  }
}
