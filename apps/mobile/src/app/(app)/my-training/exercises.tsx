// SPDX-License-Identifier: AGPL-3.0-only
// The exercises one has done at the gym (P3.25 part C), the latest first, with
// what one did last time. From the cache at once.
import { isUuid } from "@laganda/shared";
import { router, useLocalSearchParams } from "expo-router";
import { useTranslations } from "use-intl";

import { useMyExercises } from "../../../api/my-training.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { useSetLabels } from "../../../components/gym.tsx";
import { Body, EmptyState, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";
import { useFormatter } from "../../../i18n/use-formatter.ts";

export default function ExercisesScreen() {
  const t = useTranslations();
  const format = useFormatter();
  const labels = useSetLabels();
  const params = useLocalSearchParams<{ personId?: string }>();
  const personId = isUuid(params.personId ?? "") ? params.personId! : null;
  const found = useMyExercises(personId);
  if (!found.data) {
    if (found.isError)
      return (
        <Screen>
          <ErrorView error={found.error} onRetry={() => void found.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const { items } = found.data;
  return (
    <Screen
      testID="exercises-screen"
      refreshing={found.isRefetching}
      onRefresh={() => void found.refetch()}
    >
      <DataAge updatedAt={found.dataUpdatedAt} />
      {items.length === 0 ? (
        <EmptyState title={t("myTraining.exercises.empty")} />
      ) : (
        <Section>
          {items.map((e, i) => (
            <Row
              key={e.id}
              last={i === items.length - 1}
              onPress={() =>
                router.push(
                  `/my-training/exercise/${e.id}${personId ? `?personId=${personId}` : ""}`,
                )
              }
              testID="exercise-row"
            >
              <Body style={{ fontWeight: "600" }}>{e.name}</Body>
              <Muted>
                {t("myTraining.exercises.last", {
                  day: format.dateTime(new Date(e.last.startedAt), { dateStyle: "medium" }),
                  sets: labels.all(e.last.sets),
                })}
              </Muted>
            </Row>
          ))}
        </Section>
      )}
    </Screen>
  );
}
