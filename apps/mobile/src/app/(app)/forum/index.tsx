// SPDX-License-Identifier: AGPL-3.0-only
// The forum (P3.42 part B): questions, wishes and news, a search, and the way
// to ask. What was read last is there at once, also without coverage.
import { FORUM_THREAD_KINDS } from "@laganda/shared";
import { router } from "expo-router";
import { useState } from "react";
import { useTranslations } from "use-intl";

import {
  type ForumKind,
  useForum,
  useForumSearch,
  useForumThreads,
  usePrefetchThreads,
} from "../../../api/forum.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { Choice, TextField } from "../../../components/form.tsx";
import { ForumStopped, openMyForum, ThreadRow } from "../../../components/forum.tsx";
import {
  Body,
  Button,
  LinkButton,
  Loading,
  Muted,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

export default function ForumScreen() {
  const t = useTranslations("forum");
  const loading = useTranslations("common")("loading");
  const own = useForum();
  const forum = own.data;
  const [kind, setKind] = useState<ForumKind | null>(null);
  const [words, setWords] = useState("");
  // The words are looked for when the person says so: not at every letter.
  const [asked, setAsked] = useState("");
  const list = useForumThreads(forum?.id, kind);
  const found = useForumSearch(forum?.id, asked);
  const threads = list.data?.pages.flatMap((page) => page.items) ?? [];
  usePrefetchThreads(threads);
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
  const searching = asked.trim().length > 1;
  const shown = searching ? found.data?.items : list.data && threads;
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
      <Section>
        <TextField label={t("search.label")} name="search" value={words} onChange={setWords} />
        <Button
          kind="secondary"
          label={t("search.submit")}
          onPress={() => setAsked(words)}
          testID="forum-search"
        />
        <Muted> </Muted>
      </Section>
      {searching ? null : (
        <Choice
          label={t("title")}
          name="forum-kind"
          options={[
            { value: "", label: t("list.all") },
            ...FORUM_THREAD_KINDS.map((k) => ({ value: k, label: t(`list.${k}`) })),
          ]}
          value={kind ?? ""}
          onChange={(value) => setKind(value === "" ? null : value)}
        />
      )}
      {searching && found.isError ? (
        <ErrorView error={found.error} onRetry={() => void found.refetch()} />
      ) : !shown ? (
        <Loading label={loading} />
      ) : shown.length === 0 ? (
        <Body>{t(searching ? "search.none" : "list.empty")}</Body>
      ) : (
        <Section
          testID="forum-threads"
          {...(searching
            ? { title: t("search.found", { count: shown.length, words: asked.trim() }) }
            : {})}
        >
          {shown.map((thread, i) => (
            <ThreadRow key={thread.id} thread={thread} last={i === shown.length - 1} />
          ))}
        </Section>
      )}
      {!searching && list.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("list.more")}
          busy={list.isFetchingNextPage}
          onPress={() => void list.fetchNextPage()}
          testID="forum-more"
        />
      ) : null}
      <LinkButton label={t("mine.title")} onPress={openMyForum} testID="forum-mine" />
      <Muted>{t("mine.onWeb")}</Muted>
      {searching ? null : <DataAge updatedAt={list.dataUpdatedAt} />}
    </Screen>
  );
}
