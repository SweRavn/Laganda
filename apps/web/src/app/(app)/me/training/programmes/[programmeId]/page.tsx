// SPDX-License-Identifier: AGPL-3.0-only
// One training programme (P3.38 part A): its sessions by week and day, what to
// do in each, when it was done last, and a button that starts it.
import { formatDateTime, personLabel } from "@laganda/ui";
import { BackLink, foldClass, LinkButton } from "@laganda/ui/links";

import { ActionForm, secondaryButtonClass } from "../../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { Markdown } from "../../../../../../components/markdown.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  programmeLabels,
  PROGRAMMES,
  ProgrammeSessions,
  programmesHref,
} from "../../../../../../components/training-programmes.tsx";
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
  const { content, canManage } = programme;
  const other = programme.personId === me.personId ? null : programme.personId;
  const ward = other ? (await getMyWards()).wards.find((w) => w.person.id === other)?.person : null;
  const last = programme.done
    .map((d) => d.startedAt)
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  const list = programmesHref(other);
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
          {canManage ? (
            <LinkButton href={`${PROGRAMMES}/${programme.id}/edit`} data-testid="programme-edit">
              {t("trainingProgrammes.edit")}
            </LinkButton>
          ) : null}
        </div>
        <p className="text-sm text-muted" data-testid="programme-facts">
          {[
            ...(ward ? [personLabel(ward)] : []),
            t("trainingProgrammes.sessionCount", { count: content.sessions.length }),
            last
              ? t("trainingProgrammes.lastDone", {
                  date: formatDateTime(last, { locale, timeZone, dateStyle: "medium" }),
                })
              : t("trainingProgrammes.notDone"),
          ].join(" · ")}
        </p>
      </div>
      {query.done ? (
        <Notice>{t("myTraining.form.saved")}</Notice>
      ) : query.saved ? (
        <Notice>{t("trainingProgrammes.web.saved")}</Notice>
      ) : null}
      <FormError code={query.error} />
      {content.text ? (
        <div className="max-w-prose" data-testid="programme-text">
          <Markdown source={content.text} />
        </div>
      ) : null}
      <ProgrammeSessions programme={programme} timeZone={timeZone} person={other} />
      {canManage ? (
        <details>
          <summary className={foldClass} data-testid="programme-delete-open">
            {t("trainingProgrammes.remove")}
          </summary>
          <ActionForm action="training-programme-delete" className="mt-3 space-y-3">
            <input type="hidden" name="programmeId" value={programme.id} />
            <input type="hidden" name="next" value={list} />
            <p className="text-sm">{t("trainingProgrammes.removeQuestion")}</p>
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
    </div>
  );
}
