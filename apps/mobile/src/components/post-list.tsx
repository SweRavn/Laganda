// SPDX-License-Identifier: AGPL-3.0-only
// What waits for somebody who may publish (P3.11 part C): a team's, or the
// whole club's. It is kept to be read without coverage; deciding needs it.
import { useTranslations } from "use-intl";

import { type PostScope, useWaitingPosts } from "../api/public-posts.ts";
import { ErrorView } from "./error-view.tsx";
import { PostRow } from "./post-status.tsx";
import { Button, Loading, Muted, Section } from "./ui.tsx";

export function WaitingPosts({ scope }: { scope: PostScope }) {
  const t = useTranslations();
  const waiting = useWaitingPosts(scope);
  const posts = waiting.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Section title={t("publicPosts.waiting")} testID="posts-waiting">
      {!waiting.data ? (
        waiting.isError ? (
          <ErrorView error={waiting.error} onRetry={() => void waiting.refetch()} />
        ) : (
          <Loading label={t("common.loading")} />
        )
      ) : posts.length === 0 ? (
        <Muted testID="posts-waiting-none">{t("publicPosts.waitingNone")}</Muted>
      ) : (
        posts.map((post, i) => (
          <PostRow key={post.id} post={post} last={i === posts.length - 1} team />
        ))
      )}
      {waiting.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("common.loadMore")}
          onPress={() => void waiting.fetchNextPage()}
          busy={waiting.isFetchingNextPage}
          testID="posts-waiting-more"
        />
      ) : null}
    </Section>
  );
}
