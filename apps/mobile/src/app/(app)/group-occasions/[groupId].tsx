// SPDX-License-Identifier: AGPL-3.0-only
// A team's temporary groups (P3.39 part C, ADR 0101), opened from the notice:
// the questions, with what a yes means before the buttons, one tap each; those
// the team is in, which it can leave; and earlier ones.
import { type GroupOccasions, personLabel } from "@laganda/shared";
import { router, Stack } from "expo-router";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useAnswerOccasion, useGroupOccasions } from "../../../api/occasions.ts";
import { useGroup } from "../../../api/queries.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { FormError, formErrorsOf, useOnline } from "../../../components/form.tsx";
import { useConfirmLeaving, useDayText } from "../../../components/occasions.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import {
  Banner,
  Body,
  Button,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

type Item = GroupOccasions["items"][number];

export default function GroupOccasionsScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <OfTeam teamId={groupId} />;
}

function OfTeam({ teamId }: { teamId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const day = useDayText();
  const team = useGroup(teamId);
  const occasions = useGroupOccasions(teamId);
  const answer = useAnswerOccasion(teamId);
  const confirm = useConfirmLeaving();
  if (!occasions.data || !team.data) {
    const failed = occasions.isError ? occasions : team.isError ? team : null;
    return failed ? (
      <Screen>
        <ErrorView error={failed.error} onRetry={() => void failed.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  const { items } = occasions.data;
  const { name: group, clubId, archived } = team.data;
  const asked = items.filter((i) => i.status === "asked");
  const inIt = items.filter((i) => i.status === "in");
  const earlier = items.filter((i) => i.status !== "asked" && i.status !== "in");
  const question = (i: Item) => {
    const said = { group, occasion: i.occasion.name, day: day(i.lastDay) };
    return i.askedBy
      ? t("occasions.asks", { ...said, name: personLabel(i.askedBy) })
      : t("occasions.asksNoName", said);
  };
  const done = answer.isSuccess ? answer.variables.answer : null;
  return (
    <Screen
      refreshing={occasions.isRefetching}
      onRefresh={() => void occasions.refetch()}
      testID="group-occasions-screen"
    >
      <Stack.Screen options={{ title: t("occasions.title") }} />
      <DataAge updatedAt={occasions.dataUpdatedAt} />
      {done ? (
        <Banner testID="occasion-answered">
          {t(
            done === "yes"
              ? "occasions.answeredYes"
              : done === "no"
                ? "occasions.answeredNo"
                : "occasions.hasLeft",
          )}
        </Banner>
      ) : null}
      <FormError errors={formErrorsOf(answer.error)} />
      {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
      {asked.length === 0 ? <Body>{t("occasions.noQuestions")}</Body> : null}
      {asked.map((i) => (
        <Section
          key={i.occasion.id}
          title={i.occasion.name}
          testID={`occasion-question-${i.occasion.id}`}
        >
          <View style={{ gap: theme.space(2), paddingVertical: theme.space(2) }}>
            <Body>{question(i)}</Body>
            {i.groups.length > 0 ? (
              <Body>{t("occasions.already", { groups: i.groups.join(", ") })}</Body>
            ) : null}
            <Body testID="occasion-means">
              {t("occasions.means", { occasion: i.occasion.name })}
            </Body>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
              <Button
                label={t("occasions.yes")}
                disabled={!online || answer.isPending}
                onPress={() => answer.mutate({ occasionId: i.occasion.id, answer: "yes" })}
                testID={`occasion-yes-${i.occasion.id}`}
              />
              <Button
                kind="secondary"
                label={t("occasions.no")}
                disabled={!online || answer.isPending}
                onPress={() => answer.mutate({ occasionId: i.occasion.id, answer: "no" })}
                testID={`occasion-no-${i.occasion.id}`}
              />
            </View>
            {i.answerBefore ? (
              <Muted>{t("occasions.answerBefore", { day: day(i.answerBefore) })}</Muted>
            ) : null}
          </View>
        </Section>
      ))}
      {inIt.length > 0 ? (
        <Section title={t("occasions.inIt")} testID="occasions-in">
          {inIt.map((i, index) => (
            <Row key={i.occasion.id} last={index === inIt.length - 1}>
              <View style={{ gap: theme.space(2), alignItems: "flex-start" }}>
                <LinkButton
                  label={i.occasion.name}
                  onPress={() => router.push(`/groups/${i.occasion.id}`)}
                  testID={`occasion-open-${i.occasion.id}`}
                />
                <Muted>{t("occasions.until", { day: day(i.lastDay) })}</Muted>
                <Button
                  kind="secondary"
                  label={t("occasions.leave")}
                  accessibilityLabel={`${t("occasions.leave")}: ${i.occasion.name}`}
                  disabled={!online || answer.isPending}
                  onPress={() =>
                    confirm(t("occasions.leave"), () =>
                      answer.mutate({ occasionId: i.occasion.id, answer: "leave" }),
                    )
                  }
                  testID={`occasion-leave-${i.occasion.id}`}
                />
              </View>
            </Row>
          ))}
        </Section>
      ) : null}
      {earlier.length > 0 ? (
        <Section title={t("occasions.earlier")} testID="occasions-earlier">
          {earlier.map((i, index) => (
            <Row key={i.occasion.id} last={index === earlier.length - 1}>
              <Body>{i.occasion.name}</Body>
              <Muted>
                {`${t(`occasions.status.${i.status}`)} · ${t("occasions.until", { day: day(i.lastDay) })}`}
              </Muted>
            </Row>
          ))}
        </Section>
      ) : null}
      {archived ? null : (
        <Button
          kind="secondary"
          label={t("occasions.new")}
          onPress={() => router.push(`/occasion-new/${clubId}?groupId=${teamId}`)}
          testID="team-new-occasion"
        />
      )}
    </Screen>
  );
}
