// SPDX-License-Identifier: AGPL-3.0-only
// Changing a goal's words, or those of a proposal one has made (P3.41).
import { personLabel } from "@laganda/ui";
import { BackLink } from "@laganda/ui/links";
import { notFound, redirect } from "next/navigation";

import {
  BeforeWriting,
  developmentLabels,
  GoalForm,
  planHref,
} from "../../../../../../components/development.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getDevelopmentPlan } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ planId: string; goalId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await developmentLabels()).t("developmentPlans.goalForm.changeTitle") };
}

export default async function ChangeGoalPage({ params, searchParams }: Props) {
  const [{ planId, goalId }, query, { t }] = await Promise.all([
    params,
    searchParams,
    developmentLabels(),
  ]);
  const plan = await getDevelopmentPlan(planId);
  const goal = plan.goals.find((g) => g.id === goalId);
  if (!goal) notFound();
  if (!goal.canChange) redirect(planHref(planId));
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <BackLink href={planHref(planId)}>
          {t("developmentPlans.titleOf", { name: personLabel(plan.person) })}
        </BackLink>
        <PageHeading helpTopic="development.plan">
          {t(
            goal.status === "proposed"
              ? "developmentPlans.goalForm.changeProposal"
              : "developmentPlans.goalForm.changeTitle",
          )}
        </PageHeading>
      </div>
      <FormError code={query.error} />
      <BeforeWriting plan={plan} />
      <GoalForm plan={plan} goal={goal} />
    </div>
  );
}
