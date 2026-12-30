// SPDX-License-Identifier: AGPL-3.0-only
// One reported programme (P3.38 part B): what was reported, as it was then,
// who and why, and closing the case. Everything but "no action" is asked about
// once more: it takes things away for everybody.
import { enumKey } from "@laganda/i18n";
import { GIVEN_REPORT_OUTCOMES, type PersonSummary } from "@laganda/shared";
import { formatDateTime, PersonName } from "@laganda/ui";
import { notFound } from "next/navigation";

import {
  ActionForm,
  buttonClass,
  inputClass,
} from "../../../../../../../components/action-form.tsx";
import { FormError } from "../../../../../../../components/form-error.tsx";
import { HistoryError } from "../../../../../../../components/history-list.tsx";
import { Markdown } from "../../../../../../../components/markdown.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { programmeLabels } from "../../../../../../../components/programme-labels.ts";
import { ProgrammeSessions } from "../../../../../../../components/training-programmes.tsx";
import { resolveTimeZone } from "../../../../../../../server/context.ts";
import { getGivenProgrammeReport, getMe } from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; reportId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await programmeLabels()).t("givenProgrammes.cases.one") };
}

export default async function GivenProgrammeReportPage({ params, searchParams }: Props) {
  const [{ clubId, reportId }, query, me] = await Promise.all([params, searchParams, getMe()]);
  if (!me.myTraining) notFound();
  const [{ t, locale }, timeZone, found] = await Promise.all([
    programmeLabels(),
    resolveTimeZone(),
    getGivenProgrammeReport(clubId, reportId),
  ]);
  const heading = (
    <div>
      <PageHeading helpTopic="safeguarding.given-programmes">
        {t("givenProgrammes.cases.one")}
      </PageHeading>
    </div>
  );
  if (!found.page) {
    return (
      <div className="space-y-4">
        {heading}
        <HistoryError code={found.error ?? "error"} />
      </div>
    );
  }
  const r = found.page;
  const when = (iso: string) =>
    formatDateTime(iso, { locale, timeZone, dateStyle: "medium", timeStyle: "short" });
  const who = (person: PersonSummary | null) =>
    person ? (
      <PersonName person={person} protectedLabel={t("protected.tooltip")} />
    ) : (
      t("workoutSharing.comments.unknown")
    );
  const open = r.status === "open";
  // What is shown no longer is not asked for, nor said to be gone, one by one.
  const showsMedia = open || r.outcome === "referred";
  const hadMedia = r.content.sessions.some((s) => s.exercises.some((e) => e.media.length > 0));
  const content = showsMedia
    ? r.content
    : {
        ...r.content,
        sessions: r.content.sessions.map((s) => ({
          ...s,
          exercises: s.exercises.map((e) => ({ ...e, media: [] })),
        })),
      };
  const facts = [
    { label: t("safeguarding.reportedPerson"), value: who(r.reported) },
    { label: t("safeguarding.reporter"), value: who(r.reporter) },
    { label: t("safeguarding.reportedAt"), value: when(r.createdAt) },
    ...(r.note ? [{ label: t("safeguarding.note"), value: r.note }] : []),
    ...(r.outcome
      ? [
          {
            label: t("safeguarding.outcome"),
            value: [
              t(enumKey("givenProgrammes.cases.outcomes", r.outcome)),
              ...(r.closedAt ? [when(r.closedAt)] : []),
            ].join(" · "),
          },
        ]
      : []),
    ...(r.outcomeNote ? [{ label: t("safeguarding.outcomeNote"), value: r.outcomeNote }] : []),
  ];
  return (
    <div className="max-w-2xl space-y-6">
      {heading}
      {query.error === "sure_needed" ? null : <FormError code={query.error} />}
      <section className="space-y-2" data-testid="given-report-facts">
        <p className="font-medium">{t(enumKey("givenProgrammes.report.reasons", r.reason))}</p>
        <p className="text-sm text-muted">
          {[
            t(r.toOne ? "givenProgrammes.cases.toOne" : "givenProgrammes.cases.toGroup"),
            t("givenProgrammes.cases.written", { time: when(r.writtenAt) }),
          ].join(" · ")}
        </p>
        {r.groupId === null ? (
          <p className="text-sm">{t("givenProgrammes.cases.copyOnly")}</p>
        ) : null}
        <dl className="space-y-1 text-sm">
          {facts.map((f) => (
            <div key={f.label}>
              <dt className="inline text-muted">{f.label}: </dt>
              <dd className="inline whitespace-pre-wrap break-words">{f.value}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section
        className="space-y-4"
        aria-label={t("givenProgrammes.cases.content")}
        data-testid="given-report-content"
      >
        <p className="text-sm text-muted">{t("givenProgrammes.cases.content")}</p>
        <p className="break-words text-lg font-semibold">{content.title}</p>
        {content.text ? (
          <div className="max-w-prose">
            <Markdown source={content.text} />
          </div>
        ) : null}
        {!showsMedia && hadMedia ? (
          <p className="text-sm">{t("givenProgrammes.cases.mediaClosed")}</p>
        ) : null}
        <ProgrammeSessions
          programme={{ id: r.id, content, media: r.media }}
          timeZone={timeZone}
          person={null}
          mediaFrom={`/api/v1/clubs/${clubId}/safeguarding/given-programmes/${r.id}`}
        />
      </section>
      {open ? (
        <ActionForm action="given-report-close" className="max-w-prose space-y-4">
          <input type="hidden" name="clubId" value={clubId} />
          <input type="hidden" name="reportId" value={r.id} />
          <fieldset className="space-y-2">
            <legend className="font-medium">{t("givenProgrammes.cases.choose")}</legend>
            {GIVEN_REPORT_OUTCOMES.filter((o) => o !== "media_removed" || hadMedia).map((o) => (
              <label key={o} className="flex items-start gap-3">
                <input
                  type="radio"
                  name="outcome"
                  value={o}
                  required
                  className="mt-1 size-5 shrink-0"
                />
                <span>{t(`givenProgrammes.cases.outcomes.${o}`)}</span>
              </label>
            ))}
          </fieldset>
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              name="sure"
              value="1"
              className="mt-1 size-5 shrink-0"
              data-testid="given-report-sure"
            />
            <span>
              {t("givenProgrammes.cases.sure")}
              <span className="block text-sm text-muted">
                {t("givenProgrammes.cases.sureHint")}
              </span>
            </span>
          </label>
          {query.error === "sure_needed" ? (
            <p role="alert" className="text-sm text-protected" data-testid="given-sure-needed">
              {t("givenProgrammes.cases.sureNeeded")}
            </p>
          ) : null}
          <label className="block space-y-1 text-sm">
            <span>{t("safeguarding.outcomeNote")}</span>
            <textarea name="note" rows={3} maxLength={1000} className={inputClass} />
          </label>
          <button type="submit" className={buttonClass} data-testid="given-report-close">
            {t("safeguarding.close")}
          </button>
        </ActionForm>
      ) : null}
    </div>
  );
}
