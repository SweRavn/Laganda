// SPDX-License-Identifier: AGPL-3.0-only
// An exercise under a goal in a development plan (P3.41), as it was when it
// was put there.
import { router } from "expo-router";
import { useTranslations } from "use-intl";

import { useGoalExercise } from "../../../../../api/development-plans.ts";
import { usePlanPictures } from "../../../../../api/training.ts";
import { ErrorView } from "../../../../../components/error-view.tsx";
import { useIdParam } from "../../../../../components/route-id.ts";
import { PlanItem } from "../../../../../components/training-plan.tsx";
import { LinkButton, Loading, Screen } from "../../../../../components/ui.tsx";
import NotFound from "../../../../+not-found.tsx";

export default function GoalExerciseScreen() {
  const planId = useIdParam("planId");
  const goalId = useIdParam("goalId");
  const versionId = useIdParam("versionId");
  if (!planId || !goalId || !versionId) return <NotFound />;
  return <GoalExercise planId={planId} goalId={goalId} versionId={versionId} />;
}

function GoalExercise(ids: { planId: string; goalId: string; versionId: string }) {
  const t = useTranslations();
  const found = useGoalExercise(ids.planId, ids.goalId, ids.versionId);
  const version = found.data;
  const kept = usePlanPictures(version ? { items: [{ version }] } : undefined);
  if (version === null) return <NotFound />;
  if (!version)
    return found.isError ? (
      <Screen>
        <ErrorView error={found.error} onRetry={() => void found.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  return (
    <Screen
      testID="goal-exercise-screen"
      refreshing={found.isRefetching}
      onRefresh={() => void found.refetch()}
    >
      <PlanItem item={{ version, note: null }} kept={kept} />
      <LinkButton
        label={t("developmentPlans.exercise.back")}
        onPress={() =>
          router.canGoBack() ? router.back() : router.replace(`/development-plans/${ids.planId}`)
        }
      />
    </Screen>
  );
}
