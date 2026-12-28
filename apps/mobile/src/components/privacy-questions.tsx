// SPDX-License-Identifier: AGPL-3.0-only
// Questions about one's personal data in the app (P3.31, ADR 0091): the way
// in from "Integritet och skydd", a question in the list, and the
// conversation. What people write is plain text, never links or markup.
import { enumKey } from "@laganda/i18n";
import { personLabel } from "@laganda/shared";
import { router } from "expo-router";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import type { MyQuestion, QuestionMessage } from "../api/privacy-questions.ts";
import { useFormatter } from "../i18n/use-formatter.ts";
import { useTheme } from "../theme.ts";
import { Body, Muted, Row, Section } from "./ui.tsx";

export function AskAboutMyData() {
  const t = useTranslations("dataProtection.ask");
  return (
    <Section title={t("title")}>
      <Muted>{t("short")}</Muted>
      <Row last onPress={() => router.push("/privacy-questions")} testID="open-questions">
        <Body>{t("open")}</Body>
      </Row>
    </Section>
  );
}

/** What it is about, how far it has come and the last day. */
export function QuestionRow({
  question: q,
  last,
  onPress,
}: {
  question: MyQuestion;
  last: boolean;
  onPress: () => void;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const day = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium" });
  return (
    <Row last={last} onPress={onPress} testID={`question-${q.id}`}>
      <Body style={{ fontWeight: "600" }}>{t(enumKey("dataProtection.kinds", q.kind))}</Body>
      <Muted>
        {[
          t(enumKey("dataProtection.myStates", q.state)),
          q.club.name,
          ...(q.subject ? [personLabel(q.subject)] : []),
        ].join(" · ")}
      </Muted>
      <Muted>
        {q.state === "waiting"
          ? t("dataProtection.answerBy", { date: day(q.dueAt) })
          : t("dataProtection.askedOn", { date: day(q.askedAt) })}
      </Muted>
    </Row>
  );
}

/** Who has the question and when the answer comes; or how it ended. */
export function QuestionStatus({ question: q }: { question: MyQuestion }) {
  const t = useTranslations("dataProtection");
  const all = useTranslations();
  const format = useFormatter();
  const day = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium" });
  const lines =
    q.state === "waiting"
      ? [
          t(q.handledBy === "managers" ? "ask.waitsManagers" : "ask.waits", { date: day(q.dueAt) }),
          ...(q.extended ? [t("extended")] : []),
        ]
      : q.outcome
        ? [all(enumKey("dataProtection.outcomes", q.outcome))]
        : [];
  if (q.openedAt) lines.push(t("ask.opened", { date: day(q.openedAt) }));
  return (
    <View testID="question-status">
      <Body style={{ fontWeight: "600" }}>{all(enumKey("dataProtection.myStates", q.state))}</Body>
      {lines.map((line) => (
        <Muted key={line}>{line}</Muted>
      ))}
    </View>
  );
}

/** Oldest first; `messages` come latest first. */
export function Conversation({ messages }: { messages: readonly QuestionMessage[] }) {
  const t = useTranslations("dataProtection");
  const format = useFormatter();
  const theme = useTheme();
  return (
    <View style={{ gap: theme.space(3) }} testID="question-messages">
      {[...messages].reverse().map((m) => (
        <View
          key={m.id}
          style={{
            padding: theme.space(3),
            borderRadius: theme.space(2),
            borderWidth: 1,
            borderColor: theme.colors.border,
            backgroundColor: m.from === "club" ? theme.colors.surface : theme.colors.bg,
          }}
        >
          <Muted>
            {[
              m.from === "asker"
                ? t("you")
                : m.author
                  ? t("contactNamed", { name: personLabel(m.author) })
                  : t("theClub"),
              format.dateTime(new Date(m.createdAt), { dateStyle: "medium", timeStyle: "short" }),
            ].join(" · ")}
          </Muted>
          <Body>{m.text}</Body>
        </View>
      ))}
    </View>
  );
}
