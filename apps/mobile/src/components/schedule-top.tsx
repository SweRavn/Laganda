// SPDX-License-Identifier: AGPL-3.0-only
// The top of My schedule (P3.34 part B): help, what is new (P3.49) and the
// bell as symbols in the header, where words do not fit on a small phone with large text, and the row
// that says how many activities wait for an answer and shows only those.

import { router, Tabs } from "expo-router";
import type { ReactNode } from "react";
import { Platform, Pressable, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { useTranslations } from "use-intl";

import { useClientInfo, useMe, useUnreadCount } from "../api/queries.ts";
import { hasFeature } from "../state/client-info.ts";
import { useTheme } from "../theme.ts";
import { HelpButton } from "./help.tsx";
import { Text } from "./text.tsx";

/** A symbol in the header: what is pressed is one touch wide and high. The number on it: `Count`. */
function Symbol({
  label,
  testID,
  onPress,
  icon,
  children,
}: {
  label: string;
  testID: string;
  onPress: () => void;
  /** The paths of the symbol, in a square of 24. */
  icon: ReactNode;
  children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      style={({ pressed }) => ({
        width: theme.touch,
        height: theme.touch,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Svg
        width={24}
        height={24}
        viewBox="0 0 24 24"
        fill="none"
        stroke={theme.colors.accent}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {icon}
      </Svg>
      {children}
    </Pressable>
  );
}

/** The number on a symbol; nothing for none. */
function Count({ count, testID }: { count: number; testID: string }) {
  const theme = useTheme();
  if (count <= 0) return null;
  return (
    <Text
      // On the symbol there is room for no larger text; screen readers have the label.
      maxFontSizeMultiplier={1.2}
      numberOfLines={1}
      testID={testID}
      style={{
        position: "absolute",
        top: 2,
        right: 0,
        minWidth: 18,
        borderRadius: 9,
        overflow: "hidden",
        paddingHorizontal: 4,
        textAlign: "center",
        backgroundColor: theme.colors.accent,
        color: theme.colors.accentFg,
        fontSize: theme.type.tiny,
        fontWeight: "700",
      }}
    >
      {count > 99 ? "99+" : count}
    </Text>
  );
}

/** The inbox in one tap, with the number of unread notices (hidden without an inbox on the server). */
export function BellButton() {
  const t = useTranslations("notifications");
  const inbox = hasFeature(useClientInfo().data, "notifications.inbox");
  const unread = useUnreadCount(inbox).data ?? 0;
  if (!inbox) return null;
  return (
    <Symbol
      label={t("bell", { count: unread })}
      testID="open-inbox"
      onPress={() => router.push("/notifications")}
      icon={
        <>
          <Path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z" />
          <Path d="M10 21h4M12 3v2" />
        </>
      }
    >
      <Count count={unread} testID="inbox-unread" />
    </Symbol>
  );
}

/**
 * What is new in the product (P3.49, ADR 0112): a star beside the bell, with
 * the number of news not seen. Hidden while the server says nothing of it (an
 * older server, or no answer yet and nothing kept).
 */
export function NewsButton() {
  const t = useTranslations("whatsNew");
  const unseen = useMe().data?.unseenNews;
  if (unseen === undefined) return null;
  return (
    <Symbol
      label={t("button", { count: unseen })}
      testID="open-news"
      onPress={() => router.push("/news")}
      icon={<Path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z" />}
    >
      <Count count={unseen} testID="news-unseen" />
    </Symbol>
  );
}

/**
 * The schedule's header. The navigation gives the title all the width but one
 * button's, so with large text it would lie under the second one: it gets what
 * is left beside the club's mark and the two symbols, and is cut there.
 */
export function ScheduleHeader() {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // Help, what is new and the bell.
  const buttons = 3 * theme.touch;
  const across = width - insets.left - insets.right;
  // Android: after the club's mark. iPhone: in the middle, with 16 on each side.
  const title =
    Platform.OS === "ios"
      ? across - 2 * buttons - 32
      : across - buttons - (theme.layout.screen + 28 + 4);
  return (
    <Tabs.Screen
      options={{
        headerRight: () => (
          <View style={{ flexDirection: "row" }}>
            <HelpButton topic="schedule.mine" />
            <NewsButton />
            <BellButton />
          </View>
        ),
        headerTitleContainerStyle: { maxWidth: title },
      }}
    />
  );
}

/** "3 activities in the list are waiting for your answer": a tap shows only them, the next all. */
export function WaitingRow({
  count,
  filtered,
  onPress,
}: {
  count: number;
  filtered: boolean;
  onPress: () => void;
}) {
  const t = useTranslations("mobile.easier.waiting");
  const theme = useTheme();
  if (count === 0 && !filtered) return null;
  const text = t("count", { count });
  const action = filtered ? t("showAll") : t("showOnly");
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${text}. ${action}`}
      accessibilityState={{ selected: filtered }}
      testID="schedule-waiting"
      style={({ pressed }) => ({
        minHeight: theme.touch,
        justifyContent: "center",
        backgroundColor: theme.colors.accentSoft,
        borderRadius: 8,
        paddingHorizontal: theme.space(3),
        paddingVertical: theme.space(2),
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Text style={{ color: theme.colors.fg, fontSize: theme.type.body, fontWeight: "700" }}>
        {text}
      </Text>
      <Text style={{ color: theme.colors.fg, fontSize: theme.type.small }}>{action}</Text>
    </Pressable>
  );
}
