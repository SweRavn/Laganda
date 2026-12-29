// SPDX-License-Identifier: AGPL-3.0-only
// The club asks a group's leaders whether somebody is still there (P3.40 B,
// ADR 0102): opened from the notice or the group's attendance. Never why.
import { MEMBER_QUESTION_ANSWERS, personLabel } from "@laganda/shared";
import { Stack } from "expo-router";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useAnswerMemberQuestion, useMemberQuestions } from "../../../api/member-questions.ts";
import { useGroup } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { Choice, FormError, formErrorsOf, useOnline } from "../../../components/form.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { Body, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

export default function MemberQuestionsScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <OfGroup groupId={groupId} />;
}

function OfGroup({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const group = useGroup(groupId);
  if (group.data) return <Questions clubId={group.data.clubId} groupId={groupId} />;
  return group.isError ? (
    <Screen>
      <ErrorView error={group.error} onRetry={() => void group.refetch()} />
    </Screen>
  ) : (
    <Loading label={t("common.loading")} />
  );
}

function Questions({ clubId, groupId }: { clubId: string; groupId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const questions = useMemberQuestions(clubId, groupId);
  const answer = useAnswerMemberQuestion(clubId, groupId);
  if (!questions.data) {
    return questions.isError ? (
      <Screen>
        <ErrorView error={questions.error} onRetry={() => void questions.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  const { items } = questions.data;
  return (
    <Screen
      refreshing={questions.isRefetching}
      onRefresh={() => void questions.refetch()}
      testID="member-questions-screen"
    >
      <Stack.Screen options={{ title: t("fees.memberQuestions.title") }} />
      <FormError errors={formErrorsOf(answer.error)} />
      {items.length === 0 ? (
        <Muted>{t("fees.memberQuestions.none")}</Muted>
      ) : (
        <Section title={t("fees.memberQuestions.title")}>
          <Body>{t("fees.memberQuestions.intro")}</Body>
          {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
          {items.map((q, i) => (
            <Row key={q.id} last={i === items.length - 1} testID={`member-question-${q.id}`}>
              <View style={{ gap: theme.space(2) }}>
                <PersonName person={q.person} />
                <Choice
                  name={`member-answer-${q.id}`}
                  label={t("fees.memberQuestions.answerFor", {
                    name: personLabel(q.person),
                  })}
                  value={q.answer ?? ""}
                  options={MEMBER_QUESTION_ANSWERS.map((value) => ({
                    value,
                    label: t(`fees.memberQuestions.${value}`),
                  }))}
                  onChange={(value) => {
                    if (online && value) answer.mutate({ id: q.id, answer: value });
                  }}
                />
              </View>
            </Row>
          ))}
        </Section>
      )}
    </Screen>
  );
}
