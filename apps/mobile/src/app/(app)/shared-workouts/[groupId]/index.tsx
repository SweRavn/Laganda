// SPDX-License-Identifier: AGPL-3.0-only
// "Delade pass" (P3.25 part D): workouts that people have chosen to show the
// leaders of the team, newest first, or one person's. It never says that
// something is held back or that somebody is missing; nothing is sorted,
// summed or compared. Never on the phone (api/workout-sharing.ts).
import { isUuid, personLabel } from "@laganda/shared";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useTranslations } from "use-intl";

import { useSharedWorkouts } from "../../../../api/workout-sharing.ts";
import { ErrorView } from "../../../../components/error-view.tsx";
import { useOnline } from "../../../../components/form.tsx";
import { useTrainingLabels } from "../../../../components/my-training.tsx";
import { PersonName } from "../../../../components/person-name.tsx";
import { useProtectScreen } from "../../../../components/protect-screen.ts";
import { useIdParam } from "../../../../components/route-id.ts";
import {
  Body,
  Button,
  EmptyState,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { useFormatter } from "../../../../i18n/use-formatter.ts";
import NotFound from "../../../+not-found.tsx";

export default function SharedWorkoutsScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <SharedWorkouts groupId={groupId} />;
}

function SharedWorkouts({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const format = useFormatter();
  const online = useOnline();
  const { formName, rowFacts } = useTrainingLabels();
  const params = useLocalSearchParams<{ personId?: string }>();
  const [personId, setPersonId] = useState(isUuid(params.personId ?? "") ? params.personId! : null);
  const list = useSharedWorkouts(groupId, personId);
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const open = list.data?.pages[0]?.open;
  useProtectScreen(
    items.some((w) => w.person.protected),
    `shared-workouts-${groupId}`,
  );
  // Somebody may have stopped sharing since: without coverage there is nothing to show.
  if (!online)
    return (
      <Screen testID="shared-workouts-offline">
        <Muted>{t("workoutSharingApp.sharedOnline")}</Muted>
      </Screen>
    );
  if (open === undefined)
    return list.isError ? (
      <Screen>
        <ErrorView error={list.error} onRetry={() => void list.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  const only = personId ? items[0]?.person : undefined;
  return (
    <Screen
      testID="shared-workouts-screen"
      refreshing={list.isRefetching}
      onRefresh={() => void list.refetch()}
    >
      <Body>{t("workoutSharing.leader.rule")}</Body>
      <Muted>{t("workoutSharing.leader.keep")}</Muted>
      {personId ? (
        <>
          <Body style={{ fontWeight: "600" }}>
            {only
              ? t("workoutSharing.leader.onlyOne", { name: personLabel(only) })
              : t("workoutSharing.leader.onlyPerson")}
          </Body>
          <LinkButton
            label={t("workoutSharing.leader.everyone")}
            onPress={() => setPersonId(null)}
            testID="shared-everyone"
          />
        </>
      ) : null}
      {!open ? (
        <Muted testID="shared-club-off">{t("workoutSharing.leader.clubOff")}</Muted>
      ) : items.length === 0 && !list.hasNextPage ? (
        <EmptyState title={t("workoutSharing.leader.empty")} />
      ) : null}
      {items.length > 0 ? (
        <Section>
          {items.map((w, i) => (
            <Row
              key={w.id}
              last={i === items.length - 1}
              onPress={() => router.push(`/shared-workouts/${groupId}/${w.id}`)}
              testID={`shared-workout-${w.id}`}
            >
              <PersonName person={w.person} avatar="xs" />
              <Muted>
                {[
                  formName(w.form),
                  format.dateTime(new Date(`${w.day}T12:00:00Z`), {
                    dateStyle: "medium",
                    timeZone: "UTC",
                  }),
                  ...rowFacts(w),
                ].join(" · ")}
              </Muted>
              {personId ? null : (
                <LinkButton
                  label={t("workoutSharing.leader.only", { name: personLabel(w.person) })}
                  onPress={() => setPersonId(w.person.id)}
                  testID="shared-only"
                />
              )}
            </Row>
          ))}
        </Section>
      ) : null}
      {list.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("workoutSharing.leader.more")}
          busy={list.isFetchingNextPage}
          onPress={() => void list.fetchNextPage()}
          testID="shared-more"
        />
      ) : null}
    </Screen>
  );
}
