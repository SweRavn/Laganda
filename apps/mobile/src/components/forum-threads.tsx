// SPDX-License-Identifier: AGPL-3.0-only
// The threads of a forum (P3.42): a search, a choice of kind and the list, the
// same in the forum about the product and in those on other subjects. What was
// read last is there at once, also without coverage.
import { useState } from "react";
import { useTranslations } from "use-intl";

import {
  type AnyForum,
  type ForumKind,
  useForumSearch,
  useForumThreads,
  usePrefetchThreads,
} from "../api/forum.ts";
import { DataAge } from "./data-age.tsx";
import { ErrorView } from "./error-view.tsx";
import { Choice, TextField } from "./form.tsx";
import { ThreadRow } from "./forum.tsx";
import { Body, Button, Loading, Muted, Section } from "./ui.tsx";

/** For the screen, which refreshes the list with the rest. */
export function useThreadList(forum: AnyForum | null | undefined) {
  const [kind, setKind] = useState<ForumKind | null>(null);
  const list = useForumThreads(forum, kind);
  const threads = list.data?.pages.flatMap((page) => page?.items ?? []) ?? [];
  usePrefetchThreads(threads);
  return { kind, setKind, list, threads };
}

export function ForumThreads({
  forum,
  kinds,
  threads: { kind, setKind, list, threads },
}: {
  forum: AnyForum;
  kinds: readonly ForumKind[];
  threads: ReturnType<typeof useThreadList>;
}) {
  const t = useTranslations("forum");
  const app = useTranslations("appForums");
  const loading = useTranslations("common")("loading");
  const [words, setWords] = useState("");
  // The words are looked for when the person says so: not at every letter.
  const [asked, setAsked] = useState("");
  const found = useForumSearch(forum.id, asked);
  const searching = asked.trim().length > 1;
  const shown = searching ? found.data?.items : list.data && threads;
  return (
    <>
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
            ...kinds.map((k) => ({
              value: k,
              label: k === "conversation" ? app("conversations") : t(`list.${k}`),
            })),
          ]}
          value={kind ?? ""}
          onChange={(value) => setKind(value === "" ? null : value)}
        />
      )}
      {searching && found.isError ? (
        <ErrorView error={found.error} onRetry={() => void found.refetch()} />
      ) : !searching && list.isError && !list.data ? (
        <ErrorView error={list.error} onRetry={() => void list.refetch()} />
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
      {searching ? null : <DataAge updatedAt={list.dataUpdatedAt} />}
    </>
  );
}
