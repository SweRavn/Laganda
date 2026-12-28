// SPDX-License-Identifier: AGPL-3.0-only
// How a match report or a post is doing, in one line (P3.11 part C), and the
// rows of a team's posts: those on this phone first, then the server's.
import type { Post } from "@laganda/shared";
import { type Href, router } from "expo-router";
import { useTranslations } from "use-intl";

import type { UnsentPost } from "../api/public-posts.ts";
import { useOnline } from "./form.tsx";
import { localStatus, postStatus } from "./post-logic.ts";
import { Body, Muted, Row } from "./ui.tsx";

export const postHref = (id: string): Href => `/public-posts/${id}`;
export const editHref = (
  groupId: string,
  post: Pick<UnsentPost, "id" | "kind" | "activityId">,
): Href =>
  `/post-edit/${post.id}?groupId=${groupId}&kind=${post.kind}${
    post.activityId ? `&activityId=${post.activityId}` : ""
  }`;

export function LocalPostRow({
  groupId,
  post,
  last,
}: {
  groupId: string;
  post: UnsentPost;
  last: boolean;
}) {
  const t = useTranslations();
  const online = useOnline();
  const title = post.title || t(`publicSite.kinds.${post.kind}`);
  const status = localStatus(t, post, online);
  return (
    <Row
      last={last}
      onPress={() => router.push(editHref(groupId, post))}
      accessibilityLabel={`${title}. ${status}`}
      testID={`local-post-${post.id}`}
    >
      <Body style={{ fontWeight: "600" }}>{title}</Body>
      <Muted testID="local-post-status">{status}</Muted>
    </Row>
  );
}

/** Who reads a post inside the club (P3.29); null: everyone, on the website. */
export function useReadBy() {
  const t = useTranslations("posts.readBy");
  return (post: Pick<Post, "reach" | "group" | "section">): string | null =>
    !post.reach || post.reach === "public"
      ? null
      : t(post.reach === "section" && !post.section ? "group" : post.reach, {
          group: post.group?.name ?? "",
          section: post.section?.name ?? "",
        });
}

export function PostRow({ post, last, team }: { post: Post; last: boolean; team?: boolean }) {
  const t = useTranslations();
  const title = (post.pending ?? post).title;
  const status = postStatus(t, post);
  const readBy = useReadBy()(post);
  return (
    <Row
      last={last}
      onPress={() => router.push(postHref(post.id))}
      accessibilityLabel={`${title}. ${status}`}
      testID={`post-${post.id}`}
    >
      <Body style={{ fontWeight: "600" }}>{title}</Body>
      <Muted>
        {[
          t(`publicSite.kinds.${post.kind}`),
          ...(team && post.group ? [post.group.name] : []),
          ...(readBy ? [readBy] : []),
        ].join(" · ")}
      </Muted>
      <Muted testID="post-status">{status}</Muted>
    </Row>
  );
}
