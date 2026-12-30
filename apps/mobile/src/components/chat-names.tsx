// SPDX-License-Identifier: AGPL-3.0-only
// People named with "@" in a chat (P3.44): the names in a message, which lead
// to the people, one's own in bold with "(you)" after it, not marked by colour
// alone; and the suggestions while writing, from
// what the phone already has, so also without coverage.

import { type MentionLabel, mentionLabels, suggestNames, textParts } from "@laganda/shared";
import { router } from "expo-router";
import { useEffect } from "react";
import { AccessibilityInfo, Pressable, ScrollView, View } from "react-native";
import { useTranslations } from "use-intl";

import type { ChatDetail, ChatMessage } from "../api/queries.ts";
import { useSession } from "../state/session.tsx";
import { useTheme } from "../theme.ts";
import { Text } from "./text.tsx";
import { Body, Muted } from "./ui.tsx";

const personPath = (personId: string, clubId: string) =>
  `/people/${personId}?clubId=${clubId}` as const;

/** Whom one can name: the active members one sees, not oneself, never protected people. */
export function useNameable(detail: ChatDetail, nameOf: (id: string) => string): MentionLabel[] {
  const { personId: me } = useSession();
  return detail.members.flatMap((m) =>
    m.status === "active" &&
    m.personId &&
    m.personId !== me &&
    m.person?.kind === "person" &&
    !m.person.person.protected
      ? { id: m.personId, label: nameOf(m.personId) }
      : [],
  );
}

export function ChatText({
  message,
  clubId,
  opens,
}: {
  message: ChatMessage;
  clubId: string;
  /** Whose page a name leads to. */
  opens: readonly string[];
}) {
  const t = useTranslations("chat.names");
  const theme = useTheme();
  const { personId: me } = useSession();
  return (
    <Body>
      {textParts(message.body, message.mentions).map(({ text, mention }, i) => {
        const personId = mention?.personId;
        if (!personId) return text;
        if (personId === me) {
          return (
            <Text
              key={i}
              style={{ fontWeight: "700", backgroundColor: theme.colors.bg }}
              testID="chat-me"
            >
              {`${text} ${t("you")}`}
            </Text>
          );
        }
        if (!opens.includes(personId)) {
          return (
            <Text key={i} style={{ fontWeight: "600" }}>
              {text}
            </Text>
          );
        }
        return (
          <Text
            key={i}
            accessibilityRole="link"
            onPress={() => router.push(personPath(personId, clubId))}
            style={{ color: theme.colors.accent, textDecorationLine: "underline" }}
            testID={`chat-name-${personId}`}
          >
            {text}
          </Text>
        );
      })}
    </Body>
  );
}

/**
 * A message is one thing to a screen reader, which cannot reach the names in
 * it: opening each person is an action of the message.
 */
export function useNameActions(clubId: string, opens: readonly string[]) {
  const t = useTranslations("chat.names");
  const { personId: me } = useSession();
  return (message: ChatMessage) => {
    const people = new Map(
      (message.mentions ?? []).flatMap((m) =>
        m.personId && m.personId !== me && opens.includes(m.personId)
          ? [[m.personId, message.body.slice(m.start + 1, m.start + m.length)]]
          : [],
      ),
    );
    if (people.size === 0) return {};
    return {
      accessibilityActions: [...people].map(([id, name]) => ({
        name: id,
        label: t("open", { name }),
      })),
      onAccessibilityAction: (event: { nativeEvent: { actionName: string } }) => {
        const id = event.nativeEvent.actionName;
        if (people.has(id)) router.push(personPath(id, clubId));
      },
    };
  };
}

export function NameSuggestions({
  text,
  cursor,
  people,
  onChoose,
}: {
  text: string;
  cursor: number;
  people: readonly MentionLabel[];
  onChoose: (text: string, cursor: number) => void;
}) {
  const t = useTranslations("chat.names");
  const theme = useTheme();
  const found = suggestNames(text, cursor, mentionLabels(people));
  const count = found?.people.length ?? 0;
  const title = t("suggest");
  useEffect(() => {
    if (count > 0) AccessibilityInfo.announceForAccessibility(`${title}: ${count}`);
  }, [count, title]);
  if (!found) return null;
  return (
    <View testID="name-suggestions">
      <Muted>{title}</Muted>
      <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: theme.touch * 4 }}>
        {found.people.map((person) => (
          <Pressable
            key={person.id}
            accessibilityRole="button"
            onPress={() =>
              onChoose(
                `${text.slice(0, found.from)}${person.label} ${text.slice(found.to)}`,
                found.from + person.label.length + 1,
              )
            }
            style={{ minHeight: theme.touch, justifyContent: "center" }}
            testID={`name-suggestion-${person.id}`}
          >
            <Body>{person.label}</Body>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}
