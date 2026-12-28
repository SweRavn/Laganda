// SPDX-License-Identifier: AGPL-3.0-only
// Other teams that ask to film a match against the group (P4.1 part A), for
// its leaders. The other settings of film are on the web.
import { Stack } from "expo-router";
import { Linking, View } from "react-native";
import { useTranslations } from "use-intl";

import { useAnswerFilmQuestion, useFilmQuestions } from "../../../api/films.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { Choice, FormError, formErrorsOf, useOnline } from "../../../components/form.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { Body, LinkButton, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";
import { useFormatter } from "../../../i18n/use-formatter.ts";
import { useTheme } from "../../../theme.ts";
import { webUrl } from "../../../web-url.ts";
import NotFound from "../../+not-found.tsx";

export default function FilmQuestionsScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <Questions groupId={groupId} />;
}

function Questions({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const format = useFormatter();
  const online = useOnline();
  const questions = useFilmQuestions(groupId);
  const answer = useAnswerFilmQuestion(groupId);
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
      testID="film-questions-screen"
    >
      <Stack.Screen options={{ title: t("film.questions.title") }} />
      <FormError errors={formErrorsOf(answer.error)} />
      {items.length === 0 ? <Muted>{t("film.questions.none")}</Muted> : null}
      {items.length > 0 ? (
        <Section title={t("film.questions.title")}>
          <Muted>{t("film.questions.answerFor")}</Muted>
          {items.map((q, i) => (
            <Row key={q.id} last={i === items.length - 1} testID={`film-question-${q.id}`}>
              <View style={{ gap: theme.space(2) }}>
                <Body>
                  {t("film.questions.text", {
                    team: q.team,
                    club: q.club,
                    date: format.dateTime(new Date(q.startsAt), {
                      dateStyle: "medium",
                      timeZone: q.timeZone,
                    }),
                    days: q.keepDays,
                  })}
                </Body>
                {q.refusing.length > 0 ? <Body>{t("film.questions.refusing")}</Body> : null}
                <Choice
                  name={`film-answer-${q.id}`}
                  label={t("film.questions.title")}
                  value={q.answer ?? ""}
                  options={[
                    { value: "yes", label: t("film.questions.yes") },
                    { value: "no", label: t("film.questions.no") },
                  ]}
                  onChange={(value) => {
                    if (online && value) answer.mutate({ id: q.id, answer: value });
                  }}
                />
              </View>
            </Row>
          ))}
        </Section>
      ) : null}
      <LinkButton
        label={t("film.app.webFor")}
        onPress={() => void Linking.openURL(webUrl(`/groups/${groupId}/film`))}
      />
    </Screen>
  );
}
