// SPDX-License-Identifier: AGPL-3.0-only
// What both sides of moving a match show (P3.42 part D): a time, what is in
// the way in one's own calendar, and "can" or "cannot", which are always
// written out and read out, never only a colour or a sign.
import type { InTheWay } from "@laganda/shared";
import { Alert, Pressable, View } from "react-native";
import { useTimeZone, useTranslations } from "use-intl";

import { useFormatter } from "../i18n/use-formatter.ts";
import { useTheme } from "../theme.ts";
import { Text } from "./text.tsx";
import { Body, Muted } from "./ui.tsx";

type Span = { startsAt: string; endsAt?: string };

/** "lördag 10 januari 2027 14:00–15:30" at the club, with the zone when it is not the reader's. */
export function useMoveTime(timeZone: string) {
  const format = useFormatter();
  const mine = useTimeZone() ?? timeZone;
  return ({ startsAt, endsAt }: Span): string => {
    const start = new Date(startsAt);
    const day = (at: Date) => format.dateTime(at, { dateStyle: "full", timeZone });
    const clock = (at: Date, zone = timeZone) =>
      format.dateTime(at, { timeStyle: "short", timeZone: zone });
    const differs =
      clock(start) !== clock(start, mine) ||
      day(start) !== format.dateTime(start, { dateStyle: "full", timeZone: mine });
    const last = (at: Date) =>
      differs
        ? format.dateTime(at, {
            hour: "2-digit",
            minute: "2-digit",
            timeZone,
            timeZoneName: "short",
          })
        : clock(at);
    if (!endsAt) return `${day(start)} ${last(start)}`;
    const end = new Date(endsAt);
    const sameDay = day(end) === day(start);
    return `${day(start)} ${clock(start)}–${sameDay ? "" : `${day(end)} `}${last(end)}`;
  };
}

/** What the team has in its own calendar then; nobody else sees it. */
export function InTheWayList({
  items,
  timeZone,
}: {
  items: readonly InTheWay[];
  timeZone: string;
}) {
  const t = useTranslations("appMatchMoves.inTheWay");
  const time = useMoveTime(timeZone);
  if (items.length === 0) return <Muted testID="nothing-in-the-way">{t("none")}</Muted>;
  return (
    <View testID="in-the-way">
      <Muted style={{ fontWeight: "600" }}>{t("title")}</Muted>
      {items.map((a) => (
        <Muted key={a.activityId}>
          {a.allDay ? t("allDay", { title: a.title }) : `${a.title}, ${time(a)}`}
        </Muted>
      ))}
    </View>
  );
}

/** One of a few, under each other, so that long texts and large letters have room. */
export function Radio({
  label,
  selected,
  disabled = false,
  accessibilityLabel,
  onPress,
  testID,
}: {
  label: string;
  selected: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  onPress: () => void;
  testID: string;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled }}
      accessibilityLabel={accessibilityLabel ?? label}
      testID={testID}
      style={{
        flexGrow: 1,
        minHeight: theme.touch,
        paddingHorizontal: theme.space(3),
        paddingVertical: theme.space(2),
        justifyContent: "center",
        borderRadius: 8,
        borderWidth: 1,
        borderColor: selected ? theme.colors.accent : theme.colors.border,
        backgroundColor: selected ? theme.colors.accent : "transparent",
        opacity: disabled && !selected ? 0.5 : 1,
      }}
    >
      <Text
        style={{
          color: selected ? theme.colors.accentFg : theme.colors.fg,
          fontSize: theme.type.body,
          fontWeight: "600",
        }}
      >
        {selected ? `✓ ${label}` : label}
      </Text>
    </Pressable>
  );
}

/** "Kan" or "Kan inte" for a time. */
export function CanChoice({
  time,
  value,
  onChange,
  testID,
}: {
  /** The time in words, read out with each of the two. */
  time: string;
  value: boolean | null;
  onChange: (can: boolean) => void;
  testID: string;
}) {
  const t = useTranslations("appMatchMoves.answer");
  const theme = useTheme();
  return (
    <View
      accessibilityRole="radiogroup"
      style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}
    >
      {([true, false] as const).map((can) => {
        const answer = t(can ? "can" : "cannot");
        return (
          <Radio
            key={answer}
            label={answer}
            selected={value === can}
            accessibilityLabel={t("said", { time, answer })}
            onPress={() => onChange(can)}
            testID={`${testID}-${can ? "can" : "cannot"}`}
          />
        );
      })}
    </View>
  );
}

/** An answer to read: a sign for the eye, the words for everybody. */
export function Said({ can, text, testID }: { can: boolean | null; text: string; testID: string }) {
  return (
    <View accessible accessibilityRole="text" accessibilityLabel={text} testID={testID}>
      <Body>{`${can === null ? "–" : can ? "✓" : "✗"} ${text}`}</Body>
    </View>
  );
}

/** Asks before something that others are told of, or that cannot be taken back. */
export function useAsk() {
  const cancel = useTranslations("mobile")("cancelAction");
  return (title: string, text: string, yes: string, onYes: () => void, destructive = false) =>
    Alert.alert(title, text, [
      { text: cancel, style: "cancel" },
      { text: yes, style: destructive ? "destructive" : "default", onPress: onYes },
    ]);
}

export function Problem({ children, testID }: { children: string; testID?: string }) {
  const theme = useTheme();
  return (
    <Text
      accessibilityRole="alert"
      testID={testID}
      style={{ color: theme.colors.danger, fontWeight: "600" }}
    >
      {children}
    </Text>
  );
}
