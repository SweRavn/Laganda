// SPDX-License-Identifier: AGPL-3.0-only
// A group's blog (P3.29 part D, ADR 0094): the posts there that are for the
// reader. Opening it marks them as seen; whoever may write starts here.
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslations } from "use-intl";

import { messageId } from "../../../api/chat-ids.ts";
import { useGroupBlog, useMarkPostsSeen, useSetPostNotices } from "../../../api/group-blog.ts";
import { useLocalPosts } from "../../../api/public-posts.ts";
import { BlogList } from "../../../components/blog.tsx";
import { DataAge } from "../../../components/data-age.tsx";
import { FormError, formErrorsOf, SwitchField, useOnline } from "../../../components/form.tsx";
import { editHref, LocalPostRow } from "../../../components/post-status.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { Button, LinkButton, Muted, Screen, Section } from "../../../components/ui.tsx";
import { useSession } from "../../../state/session.tsx";
import NotFound from "../../+not-found.tsx";

export default function GroupBlogScreen() {
  const groupId = useIdParam("groupId");
  return groupId ? <GroupBlog key={groupId} groupId={groupId} /> : <NotFound />;
}

function GroupBlog({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const { viewingAs } = useSession();
  const online = useOnline();
  const blog = useGroupBlog(groupId);
  const local = useLocalPosts(groupId).posts;
  const notices = useSetPostNotices(groupId);
  const { mutate: markSeen } = useMarkPostsSeen(groupId);
  const first = blog.data?.pages[0];
  // As it was when the screen opened: what is new stays marked while one reads.
  const [seenAt, setSeenAt] = useState<string | null | undefined>(undefined);
  if (first && seenAt === undefined) setSeenAt(first.lastSeenAt);
  const newest = first?.items[0]?.id;
  // A look with coverage, and never on a ward's behalf.
  const looks = viewingAs === null && online && newest !== undefined;
  useEffect(() => {
    if (looks) markSeen();
  }, [looks, newest, markSeen]);
  const writes = viewingAs === null && first?.canWrite === true;
  return (
    <Screen
      testID="group-blog"
      refreshing={blog.isRefetching && !blog.isFetchingNextPage}
      onRefresh={() => void blog.refetch()}
    >
      <Muted>{t("posts.groupIntro")}</Muted>
      <DataAge updatedAt={blog.dataUpdatedAt} />
      {writes ? (
        <>
          <Button
            label={t("posts.write")}
            onPress={() =>
              router.push(editHref(groupId, { id: messageId(), kind: "blog", activityId: null }))
            }
            testID="blog-write"
          />
          <LinkButton
            label={t("posts.mine")}
            onPress={() => router.push(`/group-posts/${groupId}`)}
            testID="blog-mine"
          />
        </>
      ) : null}
      {viewingAs === null && local.length > 0 ? (
        <Section title={t("publicPosts.app.onThisPhone")} testID="posts-local">
          {local.map((post, i) => (
            <LocalPostRow
              key={post.id}
              groupId={groupId}
              post={post}
              last={i === local.length - 1}
            />
          ))}
        </Section>
      ) : null}
      <BlogList blog={blog} group={groupId} {...(seenAt === undefined ? {} : { seenAt })} />
      {viewingAs === null && first && first.notify !== null ? (
        <Section title={t("posts.notices.title")}>
          <SwitchField
            label={t("posts.notices.on")}
            value={first.notify}
            onChange={(on) => notices.mutate(on)}
            name="post-notices"
          />
          {notices.isError ? <FormError errors={formErrorsOf(notices.error)} /> : null}
        </Section>
      ) : null}
    </Screen>
  );
}
