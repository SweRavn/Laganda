// SPDX-License-Identifier: AGPL-3.0-only
// Forums on any subject (P3.42 part C1): one's own, those one's club is
// invited to, those for what it does, and the rest, with a search by name.
import { profileName } from "@laganda/i18n";
import { FORUM_PLACES } from "@laganda/shared";
import { router } from "expo-router";
import { useState } from "react";
import { Linking } from "react-native";
import { useTranslations } from "use-intl";

import { type ForumSummary, useForums } from "../../../api/forums.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { TextField } from "../../../components/form.tsx";
import {
  Body,
  Button,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { webUrl } from "../../../web-url.ts";
import NotFound from "../../+not-found.tsx";

export default function ForumsScreen() {
  const t = useTranslations("appForums");
  const loading = useTranslations("common")("loading");
  const [words, setWords] = useState("");
  // The name is looked for when the person says so: not at every letter.
  const [asked, setAsked] = useState("");
  const all = useForums();
  const searching = asked.trim().length > 1;
  const query = useForums(asked);
  const first = all.data?.pages[0];
  if (first === null && !all.isFetching) return <NotFound />;
  if (!first) {
    return all.isError ? (
      <Screen>
        <ErrorView error={all.error} onRetry={() => void all.refetch()} />
      </Screen>
    ) : (
      <Loading label={loading} />
    );
  }
  const items = query.data?.pages.flatMap((page) => page?.items ?? []);
  return (
    <Screen
      testID="forums-screen"
      refreshing={query.isRefetching && !query.isFetchingNextPage}
      onRefresh={() => void query.refetch()}
    >
      <Muted>{t("intro")}</Muted>
      <Section>
        <TextField label={t("search.label")} name="forums-name" value={words} onChange={setWords} />
        <Button
          kind="secondary"
          label={t("search.submit")}
          onPress={() => setAsked(words)}
          testID="forums-search"
        />
        <Muted> </Muted>
      </Section>
      {!items ? (
        query.isError ? (
          <ErrorView error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <Loading label={loading} />
        )
      ) : items.length === 0 ? (
        <Body testID="forums-none">{t(searching ? "search.none" : "empty")}</Body>
      ) : (
        FORUM_PLACES.map((place) => {
          const here = items.filter((forum) => forum.place === place);
          return here.length === 0 ? null : (
            <Section key={place} title={t(`places.${place}`)} testID={`forums-${place}`}>
              {here.map((forum, i) => (
                <ForumRow key={forum.id} forum={forum} last={i === here.length - 1} />
              ))}
            </Section>
          );
        })
      )}
      {query.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("more")}
          busy={query.isFetchingNextPage}
          onPress={() => void query.fetchNextPage()}
          testID="forums-more"
        />
      ) : null}
      {first.startFrom.length > 0 ? (
        <>
          <LinkButton
            label={t("start")}
            onPress={() => void Linking.openURL(webUrl("/forums/new"))}
            testID="forums-start"
          />
          <Muted>{t("startHint")}</Muted>
        </>
      ) : null}
      {searching ? null : <DataAge updatedAt={all.dataUpdatedAt} />}
    </Screen>
  );
}

function ForumRow({ forum, last }: { forum: ForumSummary; last: boolean }) {
  const all = useTranslations();
  const t = useTranslations("appForums");
  const { activity } = forum;
  const facts = [
    ...(activity ? [profileName(all, { key: activity, name: activity })] : []),
    ...(forum.district ? [forum.district] : []),
    t(`entries.${forum.entry}`),
  ].join(" · ");
  // What it wants of one, or why it is quiet.
  const marks = [
    ...(forum.askedToModerate ? [t("marks.asked")] : []),
    ...(forum.moderates ? [t("marks.moderates")] : []),
    ...(forum.requested ? [t("marks.requested")] : []),
    ...(forum.closed ? [t("marks.closed")] : forum.waiting ? [t("marks.waiting")] : []),
  ].join(" · ");
  return (
    <Row
      last={last}
      onPress={() => router.push(`/forums/${forum.id}`)}
      accessibilityLabel={[forum.name, facts, marks].filter(Boolean).join(". ")}
      testID={`forums-${forum.id}`}
    >
      <Body style={{ fontWeight: "600" }}>{forum.name}</Body>
      <Muted>{facts}</Muted>
      {marks ? <Body>{marks}</Body> : null}
    </Row>
  );
}
