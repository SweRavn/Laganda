// SPDX-License-Identifier: AGPL-3.0-only
// A new programme to the group, or to one person in it (P3.38 part B).
import { TextLink } from "@laganda/ui/links";
import { redirect } from "next/navigation";

import { FormError } from "../../../../../../components/form-error.tsx";
import { givenListHref } from "../../../../../../components/given-programmes.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { ProgrammeForm } from "../../../../../../components/programme-form.tsx";
import { programmeLabels } from "../../../../../../components/programme-labels.ts";
import { getGivenProgrammes, getGroup, getGroupMembers } from "../../../../../../server/data.ts";
import { trainingPerson } from "../../../../../../server/training-person.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const PEOPLE = 200;

export async function generateMetadata() {
  return { title: (await programmeLabels()).t("givenProgrammes.title") };
}

export default async function GiveProgrammePage({ params, searchParams }: Props) {
  const [{ groupId }, query, { t }] = await Promise.all([params, searchParams, programmeLabels()]);
  const one = query.to === "one";
  const list = givenListHref(groupId, one);
  const [group, page, { person }] = await Promise.all([
    getGroup(groupId),
    getGivenProgrammes(groupId, one ? "one" : "group"),
    // The pictures and films are in one's own training: only once it is kept.
    trainingPerson(undefined),
  ]);
  if (!page?.canGive) redirect(list);
  // Those who take part: a leader who also plays is one of them, but not oneself.
  const people = one
    ? ((await getGroupMembers(groupId, PEOPLE))?.items ?? [])
        .filter((m) => m.functions.includes("member") && m.person.id !== person.person.id)
        .map((m) => m.person)
    : null;
  const canAddMedia = person.consentedAt !== null;
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <PageHeading helpTopic="my-training.give">
          {t(one ? "givenProgrammes.leader.newOne" : "givenProgrammes.leader.newGroup")}
        </PageHeading>
        <div className="max-w-prose space-y-2 text-sm" data-testid="give-about">
          {one ? (
            <>
              <p>{t("givenProgrammes.leader.oneIntro")}</p>
              <p className="font-medium">
                {t("givenProgrammes.leader.noDiagnosis")} {t("givenProgrammes.leader.notRecord")}
              </p>
              <p>
                {t("givenProgrammes.leader.unanswered")} {t("givenProgrammes.leader.howLong")}
              </p>
            </>
          ) : (
            <p>{t("givenProgrammes.leader.groupIntro")}</p>
          )}
          {canAddMedia ? <p>{t("givenProgrammes.leader.mediaRoom")}</p> : null}
        </div>
        {canAddMedia ? null : (
          <p className="text-sm" data-testid="give-needs-training">
            {t("givenProgrammes.leader.mediaNeedsTraining")}{" "}
            <TextLink href="/me/training">{t("givenProgrammes.mine.toTraining")}</TextLink>
          </p>
        )}
      </div>
      <FormError code={query.error} />
      {people?.length === 0 ? (
        <p data-testid="give-nobody">{t("givenProgrammes.leader.nobody")}</p>
      ) : (
        <ProgrammeForm
          personId={person.person.id}
          self
          canAddMedia={canAddMedia}
          given={{ groupId, clubId: group.clubId, people }}
          error={null}
        />
      )}
    </div>
  );
}
