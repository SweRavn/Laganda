// SPDX-License-Identifier: AGPL-3.0-only
// The teams in a temporary group and its last day (P3.39 part C, ADR 0101):
// its leaders move the day, ask more teams and take them out; a team's
// leaders can let their team leave. Everybody else sees which teams are in it.
import type { Occasion } from "@laganda/shared";
import { router, Stack } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useAnswerOccasion, useChangeOccasion, useOccasion } from "../../../api/occasions.ts";
import { useGroup } from "../../../api/queries.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import {
  DateTimeField,
  FormError,
  formErrorsOf,
  SaveButton,
  useOnline,
} from "../../../components/form.tsx";
import {
  OccasionNotices,
  TeamChoice,
  useConfirmLeaving,
  useDayText,
  useTeamsToAsk,
} from "../../../components/occasions.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { Body, Button, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

export default function OccasionScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <OccasionOf groupId={groupId} />;
}

function OccasionOf({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const occasion = useOccasion(groupId);
  const day = useDayText();
  if (!occasion.data) {
    return occasion.isError ? (
      <Screen>
        <ErrorView error={occasion.error} onRetry={() => void occasion.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  const o = occasion.data;
  const manages = o.canManage && !o.archived;
  return (
    <Screen
      refreshing={occasion.isRefetching}
      onRefresh={() => void occasion.refetch()}
      testID="occasion-screen"
    >
      <Stack.Screen options={{ title: o.name }} />
      <DataAge updatedAt={occasion.dataUpdatedAt} />
      <OccasionNotices occasion={o} />
      {manages ? (
        <LastDay key={o.lastDay} occasion={o} />
      ) : (
        <Body>{t("occasions.until", { day: day(o.lastDay) })}</Body>
      )}
      <Teams occasion={o} />
      {manages && !o.ended ? <AskMore occasion={o} /> : null}
    </Screen>
  );
}

function LastDay({ occasion }: { occasion: Occasion }) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const change = useChangeOccasion(occasion.groupId);
  const [lastDay, setLastDay] = useState(occasion.lastDay);
  const errors = formErrorsOf(change.error);
  return (
    <View style={{ gap: theme.space(2) }}>
      <DateTimeField
        label={t("occasions.lastDay")}
        hint={t("occasions.lastDayHint")}
        mode="date"
        value={lastDay}
        onChange={setLastDay}
        name="occasion-last-day"
        error={errors.fields.lastDay}
      />
      <FormError errors={errors} />
      {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
      <SaveButton
        label={t("occasions.saveLastDay")}
        changed={lastDay !== occasion.lastDay}
        saved={change.isSuccess}
        busy={change.isPending}
        disabled={!online || lastDay === occasion.lastDay}
        onPress={() => change.mutate({ kind: "lastDay", lastDay })}
        testID="occasion-save-day"
      />
    </View>
  );
}

function Teams({ occasion }: { occasion: Occasion }) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const change = useChangeOccasion(occasion.groupId);
  const confirm = useConfirmLeaving();
  const manages = occasion.canManage && !occasion.archived;
  return (
    <Section title={t("occasions.teams")} testID="occasion-teams">
      <FormError errors={formErrorsOf(change.error)} />
      {occasion.groups.map(({ group, status, canLeave }, i, all) => (
        <Row key={group.id} last={i === all.length - 1} testID={`occasion-team-${group.id}`}>
          <View style={{ gap: theme.space(1) }}>
            <Body style={{ fontWeight: "600" }}>{group.name}</Body>
            <Muted>{t(`occasions.status.${status}`)}</Muted>
            {manages && (status === "asked" || status === "in") ? (
              <Button
                kind="secondary"
                label={t(status === "asked" ? "occasions.takeBack" : "occasions.remove")}
                accessibilityLabel={`${t(status === "asked" ? "occasions.takeBack" : "occasions.remove")}: ${group.name}`}
                disabled={!online || change.isPending}
                onPress={() => {
                  const run = () => change.mutate({ kind: "remove", memberGroupId: group.id });
                  if (status === "asked") run();
                  else confirm(t("occasions.remove"), run);
                }}
                testID={`occasion-remove-${group.id}`}
              />
            ) : null}
            {!manages && canLeave && status === "in" ? (
              <Leave teamId={group.id} occasionId={occasion.groupId} />
            ) : null}
          </View>
        </Row>
      ))}
    </Section>
  );
}

/** The team's leader may not see the group afterwards: on to the team's own list. */
function Leave({ teamId, occasionId }: { teamId: string; occasionId: string }) {
  const t = useTranslations();
  const online = useOnline();
  const confirm = useConfirmLeaving();
  const answer = useAnswerOccasion(teamId);
  return (
    <>
      <Button
        kind="secondary"
        label={t("occasions.leave")}
        disabled={!online}
        busy={answer.isPending}
        onPress={() =>
          confirm(t("occasions.leave"), () =>
            answer.mutate(
              { occasionId, answer: "leave" },
              { onSuccess: () => router.replace(`/group-occasions/${teamId}`) },
            ),
          )
        }
        testID={`occasion-leave-${teamId}`}
      />
      <FormError errors={formErrorsOf(answer.error)} />
    </>
  );
}

function AskMore({ occasion }: { occasion: Occasion }) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const group = useGroup(occasion.groupId);
  const change = useChangeOccasion(occasion.groupId);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const taken = new Set(
    occasion.groups.filter((g) => g.status === "in" || g.status === "asked").map((g) => g.group.id),
  );
  const teams = useTeamsToAsk(group.data?.clubId ?? "", taken);
  if (!teams) return null;
  return (
    <Section title={t("occasions.add")} testID="occasion-add-teams">
      <View style={{ paddingVertical: theme.space(2), gap: theme.space(2) }}>
        <TeamChoice teams={teams} chosen={chosen} onChange={setChosen} />
        <FormError errors={formErrorsOf(change.error)} />
        {teams.length > 0 ? (
          <Button
            label={t("occasions.addButton")}
            disabled={!online || chosen.size === 0}
            busy={change.isPending}
            onPress={() =>
              change.mutate(
                { kind: "add", groupIds: [...chosen] },
                { onSuccess: () => setChosen(new Set()) },
              )
            }
            testID="occasion-add"
          />
        ) : null}
      </View>
    </Section>
  );
}
