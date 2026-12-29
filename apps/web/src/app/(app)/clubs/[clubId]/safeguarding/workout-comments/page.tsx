// SPDX-License-Identifier: AGPL-3.0-only
// Reported comments on shared workouts (P3.25 part D), beside the chat's
// reports: what was written, who reported it and why, and closing the case.
// For the safeguarding officers, with a second factor. Never the workout.
import { enumKey } from "@laganda/i18n";
import { type PersonSummary, WORKOUT_COMMENT_REPORT_OUTCOMES } from "@laganda/shared";
import { EmptyState, formatDateTime, PersonName } from "@laganda/ui";
import { Choices, LinkButton, openerClass } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../../../components/action-form.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { HistoryError } from "../../../../../../components/history-list.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { cardClass } from "../../../../../../components/workout-sharing.tsx";
import { getMe, getWorkoutCommentReports } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("workoutSharing.cases.title") };
}

export default async function WorkoutCommentReportsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, me] = await Promise.all([params, searchParams, getMe()]);
  if (!me.myTraining) notFound();
  const status = query.status === "closed" ? "closed" : "open";
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const [t, locale, timeZone, reports] = await Promise.all([
    getTranslations(),
    getLocale(),
    getTimeZone(),
    getWorkoutCommentReports(clubId, status, cursor),
  ]);
  const when = (iso: string) =>
    formatDateTime(iso, { locale, timeZone, dateStyle: "medium", timeStyle: "short" });
  const who = (person: PersonSummary | null) =>
    person ? (
      <PersonName person={person} protectedLabel={t("protected.tooltip")} />
    ) : (
      t("workoutSharing.comments.unknown")
    );
  const base = `/clubs/${clubId}/safeguarding/workout-comments`;
  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <PageHeading helpTopic="safeguarding.workout-comments">
          {t("workoutSharing.cases.title")}
        </PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("workoutSharing.cases.intro")}</p>
      </div>
      <FormError code={query.error} />
      <Choices aria-label={t("workoutSharing.cases.title")}>
        {(["open", "closed"] as const).map((s) => (
          <a key={s} href={`${base}?status=${s}`} aria-current={s === status ? "page" : undefined}>
            {t(`safeguarding.${s}`)}
          </a>
        ))}
      </Choices>
      {reports.error ? (
        <HistoryError code={reports.error} />
      ) : reports.page && reports.page.items.length > 0 ? (
        <ul className="space-y-4" data-testid="comment-reports">
          {reports.page.items.map((r) => (
            <li key={r.id} className={cardClass} data-testid="comment-report-case">
              <h2 className="font-semibold">{t(enumKey("chat.reportReasons", r.reason))}</h2>
              <blockquote className="whitespace-pre-wrap break-words border-l-4 border-border pl-3">
                {r.text}
              </blockquote>
              <p className="text-sm text-muted">
                {[
                  t("workoutSharing.cases.written", { time: when(r.writtenAt) }),
                  t(
                    r.commentRemains ? "workoutSharing.cases.remains" : "workoutSharing.cases.gone",
                  ),
                ].join(" · ")}
              </p>
              <dl className="space-y-1 text-sm">
                <div>
                  <dt className="inline text-muted">{t("safeguarding.reportedPerson")}: </dt>
                  <dd className="inline">{who(r.reported)}</dd>
                </div>
                <div>
                  <dt className="inline text-muted">{t("safeguarding.reporter")}: </dt>
                  <dd className="inline">{who(r.reporter)}</dd>
                </div>
                <div>
                  <dt className="inline text-muted">{t("safeguarding.reportedAt")}: </dt>
                  <dd className="inline">{when(r.createdAt)}</dd>
                </div>
                {r.note ? (
                  <div>
                    <dt className="inline text-muted">{t("safeguarding.note")}: </dt>
                    <dd className="inline whitespace-pre-wrap break-words">{r.note}</dd>
                  </div>
                ) : null}
                {r.outcome ? (
                  <div>
                    <dt className="inline text-muted">{t("safeguarding.outcome")}: </dt>
                    <dd className="inline">
                      {t(enumKey("workoutSharing.cases.outcomes", r.outcome))}
                      {r.closedAt ? ` · ${when(r.closedAt)}` : null}
                    </dd>
                  </div>
                ) : null}
                {r.outcomeNote ? (
                  <div>
                    <dt className="inline text-muted">{t("safeguarding.outcomeNote")}: </dt>
                    <dd className="inline whitespace-pre-wrap break-words">{r.outcomeNote}</dd>
                  </div>
                ) : null}
              </dl>
              {r.status === "open" ? (
                <details>
                  <summary className={openerClass} data-testid="comment-case-open">
                    {t("safeguarding.close")}
                  </summary>
                  <ActionForm action="workout-comment-close" className="mt-3 max-w-prose space-y-3">
                    <input type="hidden" name="clubId" value={clubId} />
                    <input type="hidden" name="reportId" value={r.id} />
                    <fieldset className="space-y-2">
                      <legend className="text-sm font-medium">{t("safeguarding.outcome")}</legend>
                      {WORKOUT_COMMENT_REPORT_OUTCOMES.filter(
                        (o) => o !== "comment_removed" || r.commentRemains,
                      ).map((o) => (
                        <label key={o} className="flex items-start gap-3">
                          <input
                            type="radio"
                            name="outcome"
                            value={o}
                            required
                            className="mt-1 size-5 shrink-0"
                          />
                          <span>{t(`workoutSharing.cases.outcomes.${o}`)}</span>
                        </label>
                      ))}
                    </fieldset>
                    <label className="block space-y-1 text-sm">
                      <span>{t("safeguarding.outcomeNote")}</span>
                      <textarea name="note" rows={3} maxLength={1000} className={inputClass} />
                    </label>
                    <button type="submit" className={buttonClass} data-testid="comment-case-close">
                      {t("safeguarding.close")}
                    </button>
                  </ActionForm>
                </details>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title={t("safeguarding.empty")} />
      )}
      {reports.page?.nextCursor ? (
        <LinkButton href={`${base}?status=${status}&cursor=${reports.page.nextCursor}`}>
          {t("workoutSharing.leader.more")}
        </LinkButton>
      ) : null}
    </div>
  );
}
