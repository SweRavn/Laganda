// SPDX-License-Identifier: AGPL-3.0-only
// The blog's rows (P3.29 part D, ADR 0094): a group's and the club's posts,
// and the way in to them from the group's and the club's own screens.
import { personLabel, type ReadPost, type ReadPostSummary } from "@laganda/shared";
import type { InfiniteData, UseInfiniteQueryResult } from "@tanstack/react-query";
import { Image } from "expo-image";
import { type Href, router } from "expo-router";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { hasNew, isGone, useClubBlog, useGroupBlog, usePrefetchPosts } from "../api/group-blog.ts";
import { useFormatter } from "../i18n/use-formatter.ts";
import { useSession } from "../state/session.tsx";
import { useTheme } from "../theme.ts";
import { ErrorView } from "./error-view.tsx";
import { useReadBy } from "./post-status.tsx";
import { Body, Button, EmptyState, Loading, Muted, Row, Section } from "./ui.tsx";

/** "Matchreferat · Skrivet av Bo · 3 maj 2026 · För F2017". */
export function usePostFacts() {
  const t = useTranslations();
  const format = useFormatter();
  const readBy = useReadBy();
  return (post: ReadPostSummary | ReadPost): string =>
    [
      ...(post.kind === "match_report" ? [t("publicSite.kinds.match_report")] : []),
      ...(post.author ? [t("posts.by", { name: personLabel(post.author) })] : []),
      format.dateTime(new Date(post.publishedAt), { dateStyle: "medium" }),
      readBy(post) ?? t("posts.readBy.public"),
    ].join(" · ");
}

/** A picture's link is new at every answer; the file behind it is the same. */
export const pictureKey = (url: string): string => url.split("?")[0] ?? url;

export function BlogRow({
  post,
  group,
  isNew,
  last,
}: {
  post: ReadPostSummary;
  /** The screen is this group's: only posts from others say from whom. */
  group: string | null;
  isNew: boolean;
  last: boolean;
}) {
  const t = useTranslations("posts");
  const theme = useTheme();
  const facts = [
    ...(isNew ? [t("new")] : []),
    ...(post.group && post.group.id !== group ? [post.group.name] : []),
    usePostFacts()(post),
  ].join(" · ");
  return (
    <Row
      last={last}
      onPress={() => router.push(`/posts/${post.id}`)}
      accessibilityLabel={`${post.title}. ${facts}`}
      testID={`blog-post-${post.id}`}
    >
      <View style={{ flexDirection: "row", gap: theme.space(3) }}>
        <View style={{ flex: 1 }}>
          <Body style={{ fontWeight: "600" }}>{post.title}</Body>
          <Muted>{facts}</Muted>
        </View>
        {post.picture ? (
          // The post itself has the picture with its description.
          <Image
            source={{ uri: post.picture.url, cacheKey: pictureKey(post.picture.url) }}
            // In memory only: who may see it can change, and it is not public.
            cachePolicy="memory"
            contentFit="cover"
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            style={{ width: 84, height: 60, borderRadius: 6 }}
          />
        ) : null}
      </View>
    </Row>
  );
}

type Blog = UseInfiniteQueryResult<InfiniteData<{ items: ReadPostSummary[] }>>;

export function BlogList({
  blog,
  group,
  seenAt,
}: {
  blog: Blog;
  group: string | null;
  /** When the reader last looked; undefined: nothing is marked as new here. */
  seenAt?: string | null;
}) {
  const t = useTranslations();
  const posts = blog.data?.pages.flatMap((page) => page.items) ?? [];
  usePrefetchPosts(posts);
  if (!blog.data || isGone(blog.error)) {
    return blog.isError ? (
      <ErrorView error={blog.error} onRetry={() => void blog.refetch()} />
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  if (posts.length === 0) return <EmptyState title={t("posts.none")} />;
  return (
    <Section testID="blog-list">
      {posts.map((post, i) => (
        <BlogRow
          key={post.id}
          post={post}
          group={group}
          isNew={
            seenAt !== undefined &&
            (seenAt === null || Date.parse(seenAt) < Date.parse(post.publishedAt))
          }
          last={i === posts.length - 1}
        />
      ))}
      {blog.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("posts.older")}
          onPress={() => void blog.fetchNextPage()}
          busy={blog.isFetchingNextPage}
          testID="blog-older"
        />
      ) : null}
    </Section>
  );
}

/** The newest post's title as the way in; nothing where there is nothing to read or write. */
function BlogEntry({
  posts,
  canWrite,
  isNew,
  href,
}: {
  posts: readonly ReadPostSummary[];
  canWrite: boolean;
  isNew: boolean;
  href: Href;
}) {
  const t = useTranslations("posts");
  usePrefetchPosts(posts);
  const newest = posts[0];
  if (!newest && !canWrite) return null;
  return (
    <Section title={t("title")}>
      <Row onPress={() => router.push(href)} accessibilityLabel={t("title")} last testID="blog">
        <Body>{newest?.title ?? t("write")}</Body>
        {isNew ? <Muted testID="blog-new">{t("new")}</Muted> : null}
      </Row>
    </Section>
  );
}

export function GroupBlogEntry({ groupId }: { groupId: string }) {
  const { personId, viewingAs } = useSession();
  const blog = useGroupBlog(groupId);
  const first = blog.data?.pages[0];
  if (!first || isGone(blog.error)) return null;
  return (
    <BlogEntry
      posts={first.items}
      canWrite={first.canWrite && viewingAs === null}
      isNew={hasNew(first, personId)}
      href={`/group-blog/${groupId}`}
    />
  );
}

export function ClubBlogEntry({ clubId }: { clubId: string }) {
  const blog = useClubBlog(clubId);
  const first = blog.data?.pages[0];
  if (!first || isGone(blog.error)) return null;
  return (
    <BlogEntry posts={first.items} canWrite={false} isNew={false} href={`/clubs/${clubId}/blog`} />
  );
}
