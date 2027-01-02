// SPDX-License-Identifier: AGPL-3.0-only
// One's own figures over time in one form of training (P3.38 part D): the
// longest, the shortest time for its distances, and two years month by month.
// Nothing says when a best was, that it is one, or better or worse.
import { trainingForm } from "@laganda/shared/training-forms";
import { BackLink } from "@laganda/ui/links";
import { notFound } from "next/navigation";

import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  DEVELOPMENT,
  FormBests,
  FormMonths,
} from "../../../../../../components/training-development.tsx";
import { trainingLabels } from "../../../../../../components/training-labels.ts";
import { getFormDevelopment } from "../../../../../../server/data.ts";

type Props = { params: Promise<{ form: string }> };

export async function generateMetadata() {
  return { title: (await trainingLabels()).t("trainingDevelopment.title") };
}

export default async function FormDevelopmentPage({ params }: Props) {
  const { form } = await params;
  if (!trainingForm(form)?.figure) notFound();
  const [{ t, formName }, development] = await Promise.all([
    trainingLabels(),
    getFormDevelopment(form),
  ]);
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-1">
        <BackLink href={DEVELOPMENT}>{t("trainingDevelopment.title")}</BackLink>
        <PageHeading helpTopic="my-training.development">{formName(form)}</PageHeading>
        <p className="text-sm text-muted">{t("trainingDevelopment.onlyYou")}</p>
      </div>
      {development.longest || development.months.length > 0 ? (
        <>
          <FormBests development={development} />
          <FormMonths development={development} />
        </>
      ) : (
        <p className="text-muted">{t("trainingDevelopment.empty")}</p>
      )}
    </div>
  );
}
