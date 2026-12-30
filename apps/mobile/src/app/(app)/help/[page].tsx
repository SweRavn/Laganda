// SPDX-License-Identifier: AGPL-3.0-only
// One help page inside the app (P3.14 part C), from the phone when it is
// kept there. `section` is where the reader wants to begin.

import { HELP_TOPICS, type HelpTopic } from "@laganda/help";
import { useQuery } from "@tanstack/react-query";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useRef } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocale, useTranslations } from "use-intl";

import { helpPageQuery, NoSuchHelp } from "../../../api/help.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { helpHref, HelpLink } from "../../../components/help.tsx";
import { HelpBlock, useHelpText } from "../../../components/help-blocks.tsx";
import { SolutionRows, useSolutions } from "../../../components/solutions.tsx";
import { Text } from "../../../components/text.tsx";
import {
  Body,
  EmptyState,
  Heading,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { useFormatter } from "../../../i18n/use-formatter.ts";
import { useTheme } from "../../../theme.ts";

export default function HelpPageScreen() {
  const t = useTranslations();
  const format = useFormatter();
  const locale = useLocale();
  const { page: id, section } = useLocalSearchParams<{ page: string; section?: string }>();
  const page = useQuery(helpPageQuery(locale, id));
  // Those whose first topic is this page's: the ones that belong to it.
  const problems = useSolutions().filter(
    ({ topics }) => HELP_TOPICS[topics[0] as HelpTopic]?.page === id,
  );
  const theme = useTheme();
  const text = useHelpText();
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollView>(null);
  const places = useRef(new Map<string, number>());
  const go = (to: string) => {
    const y = places.current.get(to);
    if (y !== undefined) scroll.current?.scrollTo({ y: Math.max(0, y - 8), animated: false });
  };
  if (!page.data) {
    if (page.error instanceof NoSuchHelp)
      return (
        <Screen testID="help-missing">
          <EmptyState title={t("errors.notFound.title")} />
          <HelpLink />
        </Screen>
      );
    if (page.isError)
      return (
        <Screen>
          <ErrorView error={page.error} onRetry={() => void page.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const { title, summary, permissions, blocks, related, updated } = page.data;

  return (
    <ScrollView
      ref={scroll}
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        padding: theme.layout.screen,
        paddingBottom: theme.layout.screen + insets.bottom,
        gap: theme.space(3),
      }}
      testID="help-page"
    >
      <Stack.Screen options={{ title: t("help.title") }} />
      <Heading>{title}</Heading>
      <Text style={{ ...text, color: theme.colors.muted }}>{summary}</Text>
      {permissions.length > 0 ? (
        <View testID="help-permissions">
          <Muted>{t("help.permissions", { count: permissions.length })}</Muted>
          {permissions.map((p) => (
            <Body key={p.id}>• {p.name}</Body>
          ))}
        </View>
      ) : null}
      {blocks.map((b, i) => (
        <View
          key={i}
          {...(b.type === "heading" && b.section
            ? {
                onLayout: ({ nativeEvent }: { nativeEvent: { layout: { y: number } } }) => {
                  places.current.set(b.section!, nativeEvent.layout.y);
                  if (b.section === section) go(section);
                },
              }
            : {})}
        >
          <HelpBlock block={b} onSection={go} />
        </View>
      ))}
      <SolutionRows
        title={t("help.problems.common")}
        solutions={problems}
        testID="help-page-problems"
      />
      {related.length > 0 ? (
        <Section title={t("help.related")}>
          {related.map((r, i) => (
            <Row
              key={r.id}
              onPress={() => router.push(helpHref(r.id))}
              last={i === related.length - 1}
            >
              <Body style={{ color: theme.colors.accent }}>{r.title}</Body>
            </Row>
          ))}
        </Section>
      ) : null}
      <HelpLink />
      <Muted>
        {t("help.updated", {
          date: format.dateTime(new Date(`${updated}T00:00:00Z`), {
            dateStyle: "medium",
            timeZone: "UTC",
          }),
        })}
      </Muted>
    </ScrollView>
  );
}
