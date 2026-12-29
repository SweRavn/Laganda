// SPDX-License-Identifier: AGPL-3.0-only
// Changing a programme that was given (P3.38 part B), by whoever wrote it.
// Those who have added it keep theirs until they choose the new one.
import { BackLink } from "@laganda/ui/links";
import { notFound, redirect } from "next/navigation";

import { FormError } from "../../../../../../../components/form-error.tsx";
import { givenListHref } from "../../../../../../../components/given-programmes.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { ProgrammeForm } from "../../../../../../../components/programme-form.tsx";
import { programmeLabels } from "../../../../../../../components/programme-labels.ts";
import { getGivenProgramme } from "../../../../../../../server/data.ts";
import { trainingPerson } from "../../../../../../../server/training-person.ts";

type Props = {
  params: Promise<{ groupId: string; givenProgrammeId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await programmeLabels()).t("givenProgrammes.leader.change") };
}

export default async function EditGivenProgrammePage({ params, searchParams }: Props) {
  const [{ groupId, givenProgrammeId }, { error }, { t }] = await Promise.all([
    params,
    searchParams,
    programmeLabels(),
  ]);
  const programme = await getGivenProgramme(givenProgrammeId);
  if (programme.groupId !== groupId) notFound();
  const back = `${givenListHref(groupId, false)}/${programme.id}`;
  if (!programme.canChange) redirect(back);
  const { person } = await trainingPerson(undefined);
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <BackLink href={back}>{programme.content.title}</BackLink>
        <PageHeading helpTopic="my-training.give">{t("givenProgrammes.leader.change")}</PageHeading>
        <p className="max-w-prose text-sm" data-testid="change-about">
          {t("givenProgrammes.leader.changeText")} {t("givenProgrammes.leader.changeNotice")}
        </p>
        {programme.toOne ? (
          <p className="max-w-prose text-sm font-medium">
            {t("givenProgrammes.leader.noDiagnosis")}
          </p>
        ) : null}
      </div>
      {/* The form says what to do about that one itself. */}
      {error === "given_programme_changed" ? null : <FormError code={error} />}
      <ProgrammeForm
        personId={person.person.id}
        self
        canAddMedia={person.consentedAt !== null}
        programme={programme}
        given={{ groupId, clubId: programme.clubId, people: null }}
        error={typeof error === "string" ? error : null}
      />
    </div>
  );
}
