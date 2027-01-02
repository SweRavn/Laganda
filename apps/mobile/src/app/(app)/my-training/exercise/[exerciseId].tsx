// SPDX-License-Identifier: AGPL-3.0-only
// One exercise over time (P3.25 part C): each time it was done, newest first,
// with a bar for its top set beside the words, as on the web. No records and
// no verdicts (ADR 0082). Whoever has turned on their own figures over time
// (P3.38 part D) has the heaviest set and the most times with each weight
// above them; nobody else, and never about a child.
import { isUuid, progressMeasure, topSet } from "@laganda/shared";
import { router, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useExerciseProgress } from "../../../../api/my-training.ts";
import { useExerciseDevelopment } from "../../../../api/training-development.ts";
import { ErrorView } from "../../../../components/error-view.tsx";
import { useSetLabels } from "../../../../components/gym.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import { ExerciseBests } from "../../../../components/training-development.tsx";
import {
  Body,
  Button,
  Heading,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { useFormatter } from "../../../../i18n/use-formatter.ts";
import { useTheme } from "../../../../theme.ts";
import NotFound from "../../../+not-found.tsx";

export default function ExerciseScreen() {
  const exerciseId = useIdParam("exerciseId");
  const { personId } = useLocalSearchParams<{ personId?: string }>();
  if (!exerciseId) return <NotFound />;
  return (
    <ExercisePage exerciseId={exerciseId} personId={isUuid(personId ?? "") ? personId! : null} />
  );
}

function ExercisePage({ exerciseId, personId }: { exerciseId: string; personId: string | null }) {
  const t = useTranslations();
  const theme = useTheme();
  const format = useFormatter();
  const labels = useSetLabels();
  const found = useExerciseProgress(exerciseId, personId);
  const development = useExerciseDevelopment(exerciseId, personId === null);
  const pages = found.data?.pages ?? [];
  const exercise = pages[0]?.exercise;
  if (!exercise) {
    if (found.isError)
      return (
        <Screen>
          <ErrorView error={found.error} onRetry={() => void found.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const items = pages.flatMap((p) => p.items);
  const measure = progressMeasure(items.flatMap((i) => i.sets));
  const tops = items.map((i) => topSet(i.sets)?.[measure] ?? 0);
  const most = Math.max(1, ...tops);
  return (
    <Screen
      testID="exercise-screen"
      refreshing={found.isRefetching && !found.isFetchingNextPage}
      onRefresh={() => void found.refetch()}
    >
      <Heading>{exercise.name}</Heading>
      {development ? <ExerciseBests development={development} /> : null}
      <Muted>{t(`myTraining.exercises.bars.${measure}`)}</Muted>
      <Section>
        {items.map((item, i) => (
          <Row
            key={item.id}
            last={i === items.length - 1}
            onPress={() => router.push(`/my-training/${item.workoutId}`)}
            testID="exercise-time"
          >
            <Body style={{ fontWeight: "600" }}>
              {format.dateTime(new Date(item.startedAt), { dateStyle: "medium" })}
            </Body>
            <Muted>{labels.all(item.sets)}</Muted>
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={{
                height: 8,
                borderRadius: 3,
                marginTop: theme.space(1),
                width: `${(tops[i]! / most) * 100}%`,
                backgroundColor: theme.colors.muted,
              }}
            />
          </Row>
        ))}
      </Section>
      {found.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("myTraining.earlier")}
          busy={found.isFetchingNextPage}
          onPress={() => void found.fetchNextPage()}
          testID="exercise-earlier"
        />
      ) : null}
    </Screen>
  );
}
