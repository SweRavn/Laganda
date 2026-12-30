// SPDX-License-Identifier: AGPL-3.0-only
// An exercise under a goal, whole, for those who read the plan (P3.41): the
// club's training library may be closed to a player.
import { BackLink } from "@laganda/ui/links";

import { developmentLabels, planHref } from "../../../../../../../../components/development.tsx";
import { PageHeading } from "../../../../../../../../components/page-heading.tsx";
import { TrainingVersionView } from "../../../../../../../../components/training.tsx";
import { getDevelopmentExercise } from "../../../../../../../../server/data.ts";

type Props = { params: Promise<{ planId: string; goalId: string; versionId: string }> };

export async function generateMetadata() {
  return { title: (await developmentLabels()).t("developmentPlans.goals.exercises") };
}

export default async function GoalExercisePage({ params }: Props) {
  const { planId, goalId, versionId } = await params;
  const [version, { t }] = await Promise.all([
    getDevelopmentExercise(planId, goalId, versionId),
    developmentLabels(),
  ]);
  return (
    <article className="space-y-6" data-testid="goal-exercise">
      <div className="space-y-2">
        <BackLink href={planHref(planId)}>{t("developmentPlans.exercise.back")}</BackLink>
        <PageHeading helpTopic="development.plan">{version.content.title}</PageHeading>
      </div>
      <TrainingVersionView version={version} />
    </article>
  );
}
