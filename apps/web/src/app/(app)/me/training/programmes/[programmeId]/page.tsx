// SPDX-License-Identifier: AGPL-3.0-only
// One training programme (P3.38 part A): its sessions by week and day, what to
// do in each, when it was done last, and a button that starts it.
import { formatDateTime, personLabel } from "@laganda/ui";
import { BackLink, foldClass, LinkButton } from "@laganda/ui/links";

import { ActionForm, secondaryButtonClass } from "../../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import {
  copyMediaFrom,
  givenHref,
  ReportProgramme,
  Written,
} from "../../../../../../components/given-programmes.tsx";
import { Markdown } from "../../../../../../components/markdown.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  programmeLabels,
  PROGRAMMES,
  programmesHref,
} from "../../../../../../components/programme-labels.ts";
import { ProgrammeSessions } from "../../../../../../components/training-programmes.tsx";
import { resolveTimeZone } from "../../../../../../server/context.ts";
import { getMe, getMyWards, getTrainingProgramme } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ programmeId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await programmeLabels()).t("trainingProgrammes.title") };
}

export default async function ProgrammePage({ params, searchParams }: Props) {
  const [{ programmeId }, query, { t, locale }, timeZone, me] = await Promise.all([
    params,
    searchParams,
    programmeLabels(),
    resolveTimeZone(),
    getMe(),
  ]);
  const programme = await getTrainingProgramme(programmeId);
  const { content, canManage, given } = programme;
  const other = programme.personId === me.personId ? null : programme.personId;
  const ward = other ? (await getMyWards()).wards.find((w) => w.person.id === other)?.person : null;
  const last = programme.done
    .map((d) => d.startedAt)
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  const list = programmesHref(other);
  // The guardian of somebody from 13 is told neither when it was done nor that it was not.
  const tellsDone = canManage;
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-1">
        <BackLink href={list}>{t("trainingProgrammes.title")}</BackLink>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PageHeading
            helpTopic="my-training.programmes"
            className="break-words text-2xl font-semibold"
          >
            {content.title}
          </PageHeading>
          {canManage && !given ? (
            <LinkButton href={`${PROGRAMMES}/${programme.id}/edit`} data-testid="programme-edit">
              {t("trainingProgrammes.edit")}
            </LinkButton>
          ) : null}
        </div>
        <p className="text-sm text-muted" data-testid="programme-facts">
          {[
            ...(ward ? [personLabel(ward)] : []),
            t("trainingProgrammes.sessionCount", { count: content.sessions.length }),
            ...(tellsDone
              ? [
                  last
                    ? t("trainingProgrammes.lastDone", {
                        date: formatDateTime(last, { locale, timeZone, dateStyle: "medium" }),
                      })
                    : t("trainingProgrammes.notDone"),
                ]
              : []),
          ].join(" · ")}
        </p>
        {given ? (
          <>
            <Written programme={given} timeZone={timeZone} />
            <p className="text-sm text-muted" data-testid="programme-fixed">
              {t("givenProgrammes.copy.fixed")}
            </p>
          </>
        ) : null}
      </div>
      {query.done ? (
        <Notice>{t("myTraining.form.saved")}</Notice>
      ) : query.saved ? (
        <Notice>{t("trainingProgrammes.web.saved")}</Notice>
      ) : query.added ? (
        <Notice>
          {t(other ? "givenProgrammes.mine.addedWard" : "givenProgrammes.mine.added")}
        </Notice>
      ) : query.updated ? (
        <Notice>{t("givenProgrammes.newer.done")}</Notice>
      ) : null}
      <FormError code={query.error} />
      {given?.newer && given.givenProgrammeId ? (
        <section
          className="space-y-2 rounded-lg border border-border bg-raised p-4"
          aria-labelledby="programme-newer"
          data-testid="programme-newer"
        >
          <h2 id="programme-newer" className="font-semibold">
            {t("givenProgrammes.newer.title")}
          </h2>
          <p className="text-sm">
            {t(other ? "givenProgrammes.newer.textWard" : "givenProgrammes.newer.text")}
          </p>
          <LinkButton
            href={givenHref(given.givenProgrammeId, other)}
            data-testid="programme-newer-show"
          >
            {t("givenProgrammes.newer.show")}
          </LinkButton>
        </section>
      ) : null}
      {content.text ? (
        <div className="max-w-prose" data-testid="programme-text">
          <Markdown source={content.text} />
        </div>
      ) : null}
      <ProgrammeSessions
        programme={{
          id: programme.id,
          content,
          media: programme.media,
          canManage,
          ...(tellsDone ? { done: programme.done } : {}),
        }}
        timeZone={timeZone}
        person={other}
        {...(given ? { mediaFrom: copyMediaFrom(programme.id) } : {})}
      />
      {canManage ? (
        <details>
          <summary className={foldClass} data-testid="programme-delete-open">
            {t("trainingProgrammes.remove")}
          </summary>
          <ActionForm action="training-programme-delete" className="mt-3 space-y-3">
            <input type="hidden" name="programmeId" value={programme.id} />
            <input type="hidden" name="next" value={list} />
            <p className="text-sm">
              {t(
                !given
                  ? "trainingProgrammes.removeQuestion"
                  : given.toOne
                    ? "givenProgrammes.copy.removeOne"
                    : "givenProgrammes.copy.removeGroup",
              )}
            </p>
            <button
              type="submit"
              className={secondaryButtonClass}
              data-testid="programme-delete-confirm"
            >
              {t("trainingProgrammes.remove")}
            </button>
          </ActionForm>
        </details>
      ) : null}
      {given ? (
        <ReportProgramme
          about={
            given.givenProgrammeId
              ? { programmeId: given.givenProgrammeId }
              : { copyId: programme.id }
          }
          next={list}
        />
      ) : null}
    </div>
  );
}
