// SPDX-License-Identifier: AGPL-3.0-only
// Changing a training programme (P3.38 part A). When it was changed on another
// device meanwhile, what was written here stays, and one chooses.
import { BackLink } from "@laganda/ui/links";
import { redirect } from "next/navigation";

import { FormError } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { ProgrammeForm } from "../../../../../../../components/programme-form.tsx";
import { programmeLabels, PROGRAMMES } from "../../../../../../../components/programme-labels.ts";
import { getMe, getTrainingProgramme } from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ programmeId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await programmeLabels()).t("trainingProgrammes.edit") };
}

export default async function EditProgrammePage({ params, searchParams }: Props) {
  const [{ programmeId }, { error }, { t }, me] = await Promise.all([
    params,
    searchParams,
    programmeLabels(),
    getMe(),
  ]);
  const programme = await getTrainingProgramme(programmeId);
  const back = `${PROGRAMMES}/${programme.id}`;
  // A leader's and a friend's stay as they were written (P3.38 parts B and C).
  if (!programme.canManage || programme.given || programme.fromFriend) redirect(back);
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-1">
        <BackLink href={back}>{programme.content.title}</BackLink>
        <PageHeading helpTopic="my-training.programme-write">
          {t("trainingProgrammes.edit")}
        </PageHeading>
      </div>
      {/* The form says what to do about that one itself. */}
      {error === "training_programme_changed" ? null : <FormError code={error} />}
      <ProgrammeForm
        personId={programme.personId}
        self={programme.personId === me.personId}
        canAddMedia={programme.canAddMedia}
        programme={programme}
        error={typeof error === "string" ? error : null}
      />
    </div>
  );
}
