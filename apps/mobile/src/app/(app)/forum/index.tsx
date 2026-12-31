// SPDX-License-Identifier: AGPL-3.0-only
// The forum (P3.42 part B): questions, wishes and news, a search, and the way
// to ask. What was read last is there at once, also without coverage.
import { FORUM_THREAD_KINDS } from "@laganda/shared";
import { router } from "expo-router";
import { useTranslations } from "use-intl";

import { useForum } from "../../../api/forum.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { ForumStopped, openMyForum } from "../../../components/forum.tsx";
import { ForumThreads, useThreadList } from "../../../components/forum-threads.tsx";
import { Button, LinkButton, Loading, Muted, Screen } from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

export default function ForumScreen() {
  const t = useTranslations("forum");
  const loading = useTranslations("common")("loading");
  const own = useForum();
  const forum = own.data;
  const threads = useThreadList(forum);
  const { list } = threads;
  if (forum === null) return <NotFound />;
  const failed = [own, list].find((q) => q.isError && !q.data);
  if (failed) {
    return (
      <Screen>
        <ErrorView error={failed.error} onRetry={() => void failed.refetch()} />
      </Screen>
    );
  }
  if (!forum) return <Loading label={loading} />;
  return (
    <Screen
      testID="forum-screen"
      refreshing={list.isRefetching && !list.isFetchingNextPage}
      onRefresh={() => void Promise.all([own.refetch(), list.refetch()])}
    >
      <Muted>{t("intro")}</Muted>
      <ForumStopped forum={forum} />
      {forum.stop ? null : (
        <Button
          label={t("new.title")}
          onPress={() => router.push("/forum/new")}
          testID="forum-new"
        />
      )}
      <ForumThreads forum={forum} kinds={FORUM_THREAD_KINDS} threads={threads} />
      <LinkButton label={t("mine.title")} onPress={openMyForum} testID="forum-mine" />
      <Muted>{t("mine.onWeb")}</Muted>
    </Screen>
  );
}
