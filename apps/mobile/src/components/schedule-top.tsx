// SPDX-License-Identifier: AGPL-3.0-only
// The top of My schedule (P3.34 part B): help and the bell as symbols in the
// header, where words do not fit on a small phone with large text, and the row
// that says how many activities wait for an answer and shows only those.

import { router, Tabs } from "expo-router";
import { Platform, Pressable, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { useTranslations } from "use-intl";

import { useClientInfo, useUnreadCount } from "../api/queries.ts";
import { hasFeature } from "../state/client-info.ts";
import { useTheme } from "../theme.ts";
import { HelpButton } from "./help.tsx";
import { Text } from "./text.tsx";

/** The inbox in one tap, with the number of unread notices (hidden without an inbox on the server). */
export function BellButton() {
  const t = useTranslations("notifications");
  const theme = useTheme();
  const inbox = hasFeature(useClientInfo().data, "notifications.inbox");
  const unread = useUnreadCount(inbox).data ?? 0;
  if (!inbox) return null;
  return (
    <Pressable
      onPress={() => router.push("/notifications")}
      accessibilityRole="button"
      accessibilityLabel={t("bell", { count: unread })}
      testID="open-inbox"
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
        <Path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z" />
        <Path d="M10 21h4M12 3v2" />
      </Svg>
      {unread > 0 ? (
        <Text
          // On the symbol there is room for no larger text; screen readers have the label.
          maxFontSizeMultiplier={1.2}
          numberOfLines={1}
          testID="inbox-unread"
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
          {unread > 99 ? "99+" : unread}
        </Text>
      ) : null}
    </Pressable>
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
  const buttons = 2 * theme.touch;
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
            <HelpButton page="answer-activity" />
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
