// SPDX-License-Identifier: AGPL-3.0-only
// A new training programme (P3.38 part A).
import { BackLink } from "@laganda/ui/links";
import { redirect } from "next/navigation";

import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { ProgrammeForm } from "../../../../../../components/programme-form.tsx";
import {
  programmeLabels,
  programmesHref,
} from "../../../../../../components/training-programmes.tsx";
import { getTrainingProgrammes } from "../../../../../../server/data.ts";
import { keepsTraining } from "../../../../../../server/training-person.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await programmeLabels()).t("trainingProgrammes.new") };
}

export default async function NewProgrammePage({ searchParams }: Props) {
  const [query, { t }] = await Promise.all([searchParams, programmeLabels()]);
  const { person } = await keepsTraining(query.person);
  const list = programmesHref(person.self ? null : person.person.id);
  const { canManage, canAddMedia } = await getTrainingProgrammes(
    person.self ? null : person.person.id,
  );
  if (!canManage) redirect(list);
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-1">
        <BackLink href={list}>{t("trainingProgrammes.title")}</BackLink>
        <PageHeading helpTopic="my-training.programme-write">
          {t("trainingProgrammes.new")}
        </PageHeading>
      </div>
      <FormError code={query.error} />
      <ProgrammeForm
        personId={person.person.id}
        self={person.self}
        canAddMedia={canAddMedia}
        error={null}
      />
    </div>
  );
}
