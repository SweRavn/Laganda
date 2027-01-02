// SPDX-License-Identifier: AGPL-3.0-only
// "Nytt i Laganda" (P3.49, ADR 0112): what has come to the product, the
// newest first, chosen by the server for this reader. What the phone has is
// shown at once; when the server has answered, what was new is marked as
// seen on the account, so the number goes on every device. The marks stay
// while the screen is open.

import { router } from "expo-router";
import { useEffect } from "react";
import { useTranslations } from "use-intl";

import { useForgetNewNews, useNews, useSeeNews } from "../../api/queries.ts";
import { ErrorView } from "../../components/error-view.tsx";
import { helpHref } from "../../components/help-href.ts";
import {
  Body,
  EmptyState,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../components/ui.tsx";
import { useFormatter } from "../../i18n/use-formatter.ts";

export default function News() {
  const t = useTranslations();
  const format = useFormatter();
  const list = useNews();
  const { mutate: see } = useSeeNews();
  const items = list.data?.items;
  // Only what the server has just said is new: what the phone kept may be seen already.
  const newest = list.isFetchedAfterMount
    ? Math.max(0, ...(items ?? []).filter((n) => n.new).map((n) => n.number))
    : 0;
  useEffect(() => {
    if (newest > 0) see(newest);
  }, [newest, see]);
  const forget = useForgetNewNews();
  useEffect(() => forget, [forget]);

  if (!items) {
    if (list.isError)
      return (
        <Screen>
          <ErrorView error={list.error} onRetry={() => void list.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  return (
    <Screen
      refreshing={list.isRefetching}
      onRefresh={() => void list.refetch()}
      testID="news-screen"
    >
      <Muted>{t("whatsNew.intro")}</Muted>
      <Section title={t("whatsNew.title")}>
        {items.length === 0 ? (
          <EmptyState title={t("whatsNew.empty")} />
        ) : (
          items.map((n, index) => (
            <Row key={n.number} last={index === items.length - 1} testID={`news-${n.number}`}>
              <Body style={{ fontWeight: "700" }}>
                {n.new ? `${t("whatsNew.newMark")}: ${n.title}` : n.title}
              </Body>
              <Body>{n.text}</Body>
              <Muted>
                {format.dateTime(new Date(`${n.date}T12:00:00Z`), {
                  dateStyle: "medium",
                  timeZone: "UTC",
                })}
              </Muted>
              {n.help ? (
                <LinkButton
                  label={t("whatsNew.readMore")}
                  accessibilityLabel={t("whatsNew.readMoreAbout", { title: n.title })}
                  onPress={() => router.push(helpHref(n.help!.page, n.help!.section))}
                  testID={`news-${n.number}-help`}
                />
              ) : null}
            </Row>
          ))
        )}
      </Section>
    </Screen>
  );
}
