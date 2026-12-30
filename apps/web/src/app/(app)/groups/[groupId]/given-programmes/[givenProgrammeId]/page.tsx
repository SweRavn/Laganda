// SPDX-License-Identifier: AGPL-3.0-only
// One programme that was given (P3.38 part B), as the leaders see it: what it
// is, that somebody has added it (never that somebody has not), changing it
// and taking it back.
import { personLabel } from "@laganda/ui";
import { foldClass, LinkButton } from "@laganda/ui/links";
import { notFound } from "next/navigation";

import { ActionForm, buttonClass } from "../../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import {
  givenLabels,
  givenListHref,
  givenMediaFrom,
  ReportProgramme,
  Written,
} from "../../../../../../components/given-programmes.tsx";
import { Markdown } from "../../../../../../components/markdown.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { programmeLabels } from "../../../../../../components/programme-labels.ts";
import { ProgrammeSessions } from "../../../../../../components/training-programmes.tsx";
import { resolveTimeZone } from "../../../../../../server/context.ts";
import { getGivenProgramme } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string; givenProgrammeId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await programmeLabels()).t("givenProgrammes.title") };
}

export default async function GivenProgrammePage({ params, searchParams }: Props) {
  const [{ groupId, givenProgrammeId }, query, timeZone] = await Promise.all([
    params,
    searchParams,
    resolveTimeZone(),
  ]);
  const programme = await getGivenProgramme(givenProgrammeId);
  if (programme.groupId !== groupId) notFound();
  const { t } = await givenLabels(timeZone);
  const { id, content, toOne, person } = programme;
  const list = givenListHref(groupId, toOne);
  const added = toOne
    ? programme.isAdded
      ? person
        ? t("givenProgrammes.leader.addedOne", { name: personLabel(person) })
        : t("givenProgrammes.leader.addedSomebody")
      : null
    : programme.added === null
      ? null
      : t("givenProgrammes.leader.addedCount", { count: programme.added });
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PageHeading helpTopic="my-training.give" className="break-words text-2xl font-semibold">
            {content.title}
          </PageHeading>
          {programme.canChange ? (
            <LinkButton
              href={`${givenListHref(groupId, false)}/${id}/edit`}
              data-testid="given-edit"
            >
              {t("givenProgrammes.leader.change")}
            </LinkButton>
          ) : null}
        </div>
        <p className="text-sm text-muted" data-testid="given-to">
          {[
            person
              ? t("givenProgrammes.leader.forName", { name: personLabel(person) })
              : toOne
                ? t("givenProgrammes.leader.toOne")
                : t("givenProgrammes.toGroup", { group: programme.groupName }),
            t("trainingProgrammes.sessionCount", { count: content.sessions.length }),
          ].join(" · ")}
        </p>
        <Written programme={programme} timeZone={timeZone} />
        {added ? (
          <p className="text-sm" data-testid="given-added-by">
            {added}
          </p>
        ) : null}
      </div>
      {query.added ? (
        <Notice>{t("givenProgrammes.leader.given")}</Notice>
      ) : query.saved ? (
        <Notice>{t("givenProgrammes.leader.changed")}</Notice>
      ) : null}
      <FormError code={query.error} />
      {content.text ? (
        <div className="max-w-prose" data-testid="programme-text">
          <Markdown source={content.text} />
        </div>
      ) : null}
      <ProgrammeSessions
        programme={{ id, content, media: programme.media }}
        timeZone={timeZone}
        person={null}
        mediaFrom={givenMediaFrom(id)}
      />
      {programme.canTakeBack ? (
        <details>
          <summary className={foldClass} data-testid="given-take-back-open">
            {t("givenProgrammes.leader.takeBack")}
          </summary>
          <ActionForm action="given-programme-take-back" className="mt-3 space-y-3">
            <input type="hidden" name="programmeId" value={id} />
            <input type="hidden" name="next" value={list} />
            <p className="max-w-prose text-sm">{t("givenProgrammes.leader.takeBackText")}</p>
            <button type="submit" className={buttonClass} data-testid="given-take-back">
              {t("givenProgrammes.leader.takeBack")}
            </button>
          </ActionForm>
        </details>
      ) : null}
      {programme.canReport ? <ReportProgramme about={{ programmeId: id }} next={list} /> : null}
    </div>
  );
}
