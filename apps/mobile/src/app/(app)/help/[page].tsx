// SPDX-License-Identifier: AGPL-3.0-only
// One help page inside the app (P3.14 part C), from the phone when it is
// kept there. `section` is where the reader wants to begin.

import type { HelpPageBlock } from "@laganda/help";
import { helpPicture } from "@laganda/help";
import type { HelpInline } from "@laganda/shared";
import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { Fragment, type ReactNode, useRef } from "react";
import { Linking, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocale, useTranslations } from "use-intl";

import { helpPageQuery, NoSuchHelp } from "../../../api/help.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { helpHref, HelpLink } from "../../../components/help.tsx";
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
import { webUrl } from "../../../web-url.ts";

export default function HelpPageScreen() {
  const t = useTranslations();
  const format = useFormatter();
  const locale = useLocale();
  const { page: id, section } = useLocalSearchParams<{ page: string; section?: string }>();
  const page = useQuery(helpPageQuery(locale, id));
  const theme = useTheme();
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
  const size = theme.type.body + 1;
  const text = { color: theme.colors.fg, fontSize: size, lineHeight: size + 8 };

  const inline = (nodes: readonly HelpInline[]): ReactNode =>
    nodes.map((n, i) => {
      switch (n.type) {
        case "text":
          return <Fragment key={i}>{n.text}</Fragment>;
        case "break":
          return <Fragment key={i}>{"\n"}</Fragment>;
        case "strong":
          return (
            <Text key={i} style={{ fontWeight: "700" }}>
              {inline(n.children)}
            </Text>
          );
        case "em":
          return (
            <Text key={i} style={{ fontStyle: "italic" }}>
              {inline(n.children)}
            </Text>
          );
        case "link":
        case "help":
          return (
            <Text
              key={i}
              accessibilityRole="link"
              onPress={() => {
                if (n.type === "link") void Linking.openURL(n.href);
                else if (n.page) router.push(helpHref(n.page, n.section));
                else if (n.section) go(n.section);
              }}
              style={{ color: theme.colors.accent, textDecorationLine: "underline" }}
            >
              {inline(n.children)}
            </Text>
          );
      }
    });

  const block = (b: HelpPageBlock): ReactNode => {
    switch (b.type) {
      case "heading":
        return (
          <Text
            accessibilityRole="header"
            style={{
              ...text,
              fontSize: b.level === 3 ? theme.type.h2 : theme.type.title,
              lineHeight: (b.level === 3 ? theme.type.h2 : theme.type.title) + 6,
              fontWeight: "700",
              paddingTop: theme.space(2),
            }}
          >
            {inline(b.children)}
          </Text>
        );
      case "paragraph":
        return <Text style={text}>{inline(b.children)}</Text>;
      case "list":
        return (
          <View style={{ gap: theme.space(1) }}>
            {b.items.map((item, i) => (
              <View key={i} style={{ flexDirection: "row", gap: theme.space(2) }}>
                <Text style={text}>{b.ordered ? `${i + 1}.` : "•"}</Text>
                <Text style={{ ...text, flex: 1 }}>{inline(item)}</Text>
              </View>
            ))}
          </View>
        );
      case "note":
        return (
          <View
            style={{
              borderLeftWidth: 4,
              borderLeftColor: theme.colors.accent,
              backgroundColor: theme.colors.accentSoft,
              borderRadius: 6,
              padding: theme.space(3),
              gap: theme.space(1),
            }}
          >
            <Text style={{ ...text, fontWeight: "700" }}>{t("help.note")}</Text>
            <Text style={text}>{inline(b.children)}</Text>
          </View>
        );
      case "picture":
        return (
          <Image
            source={webUrl(helpPicture(locale, b.id))}
            alt={b.alt}
            cachePolicy="disk"
            contentFit="contain"
            style={{
              width: "100%",
              maxWidth: b.width,
              aspectRatio: b.width / b.height,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: theme.colors.border,
            }}
          />
        );
    }
  };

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
          {block(b)}
        </View>
      ))}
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
