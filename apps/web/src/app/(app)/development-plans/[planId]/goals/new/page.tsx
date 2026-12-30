// SPDX-License-Identifier: AGPL-3.0-only
// A new goal in a plan (P3.41): whoever decides writes one, others propose.
import { personLabel } from "@laganda/ui";
import { BackLink } from "@laganda/ui/links";
import { redirect } from "next/navigation";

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
  params: Promise<{ planId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await developmentLabels()).t("developmentPlans.goals.title") };
}

export default async function NewGoalPage({ params, searchParams }: Props) {
  const [{ planId }, query, { t }] = await Promise.all([params, searchParams, developmentLabels()]);
  const plan = await getDevelopmentPlan(planId);
  if (!plan.can.propose) redirect(planHref(planId));
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <BackLink href={planHref(planId)}>
          {t("developmentPlans.titleOf", { name: personLabel(plan.person) })}
        </BackLink>
        <PageHeading helpTopic="development.plan">
          {t(plan.can.decide ? "developmentPlans.goals.write" : "developmentPlans.goals.propose")}
        </PageHeading>
      </div>
      <FormError code={query.error} />
      <BeforeWriting plan={plan} />
      <GoalForm plan={plan} />
    </div>
  );
}
