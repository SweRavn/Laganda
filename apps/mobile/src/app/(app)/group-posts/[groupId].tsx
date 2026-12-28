// SPDX-License-Identifier: AGPL-3.0-only
// A team's match reports and posts (P3.11 part C): write one, what waits for
// those who may publish, what is on this phone, and what has been sent.
import { router } from "expo-router";
import { useTranslations } from "use-intl";

import { messageId } from "../../../api/chat-ids.ts";
import { useGroupPosts, useLocalPosts } from "../../../api/public-posts.ts";
import { useGroup, useMyPermissions } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { WaitingPosts } from "../../../components/post-list.tsx";
import { editHref, LocalPostRow, PostRow } from "../../../components/post-status.tsx";
import { holds } from "../../../components/roles.ts";
import { useIdParam } from "../../../components/route-id.ts";
import { Button, EmptyState, Loading, Muted, Screen, Section } from "../../../components/ui.tsx";
import { useSession } from "../../../state/session.tsx";
import NotFound from "../../+not-found.tsx";

export default function GroupPostsScreen() {
  const groupId = useIdParam("groupId");
  const { viewingAs } = useSession();
  if (!groupId || viewingAs) return <NotFound />;
  return <GroupPosts groupId={groupId} />;
}

function GroupPosts({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const group = useGroup(groupId).data;
  const permissions = useMyPermissions(group?.clubId ?? "").data;
  const publishes =
    holds(permissions, "group.public_posts.publish", groupId) ||
    holds(permissions, "club.public_posts.publish");
  const posts = useGroupPosts(groupId);
  const local = useLocalPosts(groupId);
  const unsent = new Set(local.posts.map((p) => p.id));
  const sent = posts.data?.pages.flatMap((p) => p.items).filter((p) => !unsent.has(p.id)) ?? [];
  const kinds = posts.data?.pages[0]?.kinds ?? [];
  // Inside the club one may write also where the public page has no posts (P3.29).
  const writes = kinds.includes("blog") || (posts.data?.pages[0]?.reaches ?? []).length > 0;
  return (
    <Screen
      testID="group-posts"
      refreshing={posts.isRefetching && !posts.isFetchingNextPage}
      onRefresh={() => void posts.refetch()}
    >
      {group ? <Muted>{t("publicPosts.groupIntro", { group: group.name })}</Muted> : null}
      {writes ? (
        <Button
          label={t("publicPosts.new.blog")}
          onPress={() =>
            router.push(editHref(groupId, { id: messageId(), kind: "blog", activityId: null }))
          }
          testID="new-blog"
        />
      ) : null}
      {posts.data && !writes && kinds.length === 0 ? (
        <Muted>{t("publicPosts.nothingOn")}</Muted>
      ) : null}
      {publishes ? <WaitingPosts scope={{ groupId }} /> : null}
      {local.posts.length > 0 ? (
        <Section title={t("publicPosts.app.onThisPhone")} testID="posts-local">
          {local.posts.map((post, i) => (
            <LocalPostRow
              key={post.id}
              groupId={groupId}
              post={post}
              last={i === local.posts.length - 1}
            />
          ))}
        </Section>
      ) : null}
      <Section title={t(publishes ? "publicPosts.all" : "publicPosts.mine")} testID="posts-sent">
        {!posts.data ? (
          posts.isError ? (
            <ErrorView error={posts.error} onRetry={() => void posts.refetch()} />
          ) : (
            <Loading label={t("common.loading")} />
          )
        ) : sent.length === 0 ? (
          <EmptyState title={t("publicPosts.none")} />
        ) : (
          sent.map((post, i) => <PostRow key={post.id} post={post} last={i === sent.length - 1} />)
        )}
        {posts.hasNextPage ? (
          <Button
            kind="secondary"
            label={t("publicPosts.older")}
            onPress={() => void posts.fetchNextPage()}
            busy={posts.isFetchingNextPage}
            testID="posts-older"
          />
        ) : null}
      </Section>
    </Screen>
  );
}
