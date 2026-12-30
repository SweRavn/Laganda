// SPDX-License-Identifier: AGPL-3.0-only
// One block of a help page's or a solution's text (P3.14, P3.45): the tree
// from the shared parser as the app's own elements.

import { type HelpPageBlock, helpPicture } from "@laganda/help";
import type { HelpInline } from "@laganda/shared";
import { Image } from "expo-image";
import { router } from "expo-router";
import { Fragment, type ReactNode } from "react";
import { Linking, View } from "react-native";
import { useLocale, useTranslations } from "use-intl";

import { useTheme } from "../theme.ts";
import { webUrl } from "../web-url.ts";
import { helpHref } from "./help-href.ts";
import { Text } from "./text.tsx";

/** The size help is read in: larger than elsewhere. */
export function useHelpText() {
  const theme = useTheme();
  const size = theme.type.body + 1;
  return { color: theme.colors.fg, fontSize: size, lineHeight: size + 8 };
}

export function HelpBlock({
  block: b,
  onSection,
}: {
  block: HelpPageBlock;
  /** A link to a section of the same page. */
  onSection?: (section: string) => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const theme = useTheme();
  const text = useHelpText();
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
                else if (n.section) onSection?.(n.section);
              }}
              style={{ color: theme.colors.accent, textDecorationLine: "underline" }}
            >
              {inline(n.children)}
            </Text>
          );
      }
    });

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
}
