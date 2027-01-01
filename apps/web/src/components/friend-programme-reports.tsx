// SPDX-License-Identifier: AGPL-3.0-only
// Reported programmes between friends (P3.38 part C), for a club's
// safeguarding officers and for whoever moderates for the server: the list
// says who, why and when and no titles; one of them is read whole, and
// closed. Everything but "no action" is asked about once more.
import { enumKey } from "@laganda/i18n";
import {
  FRIEND_PROGRAMME_REPORT_OUTCOMES,
  type FriendProgrammeReport,
  type FriendProgrammeReportDetail,
  type OpsFriendProgrammeReport,
  type OpsFriendProgrammeReportDetail,
  type PersonSummary,
} from "@laganda/shared";
import { EmptyState, formatDateTime, PersonName } from "@laganda/ui";
import { LinkButton, RowLink } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { ActionForm, buttonClass, inputClass } from "./action-form.tsx";
import type { CaseStatus } from "./friend-comment-reports.tsx";
import { Markdown } from "./markdown.tsx";
import { ProgrammeSessions, withoutPictures } from "./training-programmes.tsx";

async function caseLabels() {
  const [t, locale, timeZone] = await Promise.all([getTranslations(), getLocale(), getTimeZone()]);
  return {
    t,
    timeZone,
    when: (iso: string) =>
      formatDateTime(iso, { locale, timeZone, dateStyle: "medium", timeStyle: "short" }),
  };
}

/** `referred` leads elsewhere for the operators, who are no club's. */
const outcomeKey = (outcome: string, operators: boolean) =>
  enumKey(
    "friendProgrammes.cases.outcomes",
    outcome === "referred" && operators ? "referredOps" : outcome,
  );

export async function FriendProgrammeReports({
  reports,
  nextCursor,
  base,
  status,
  operators,
}: {
  reports: readonly (FriendProgrammeReport | OpsFriendProgrammeReport)[];
  nextCursor: string | null;
  base: string;
  status: CaseStatus;
  operators: boolean;
}) {
  const { t, when } = await caseLabels();
  if (reports.length === 0) return <EmptyState title={t("safeguarding.empty")} />;
  return (
    <>
      <ul className="space-y-3" data-testid="friend-programme-reports">
        {reports.map((r) => (
          <li key={r.id} data-testid="friend-programme-report-row">
            <RowLink href={`${base}/${r.id}`}>{t(enumKey("chat.reportReasons", r.reason))}</RowLink>
            <span className="block text-sm text-muted">
              {[
                `${t("safeguarding.reportedAt")}: ${when(r.createdAt)}`,
                ...(r.outcome ? [t(outcomeKey(r.outcome, operators))] : []),
              ].join(" · ")}
            </span>
          </li>
        ))}
      </ul>
      {nextCursor ? (
        <LinkButton href={`${base}?status=${status}&cursor=${nextCursor}`}>
          {t("givenProgrammes.more")}
        </LinkButton>
      ) : null}
    </>
  );
}

/** `clubId` null: the operators', who see who gave it and never who reported. */
export async function FriendProgrammeCase({
  report: r,
  clubId,
  error,
}: {
  report: FriendProgrammeReportDetail | OpsFriendProgrammeReportDetail;
  clubId: string | null;
  error?: string | string[] | undefined;
}) {
  const { t, when, timeZone } = await caseLabels();
  const operators = clubId === null;
  const unknown = t("workoutSharing.comments.unknown");
  const who = (person: PersonSummary | null) =>
    person ? <PersonName person={person} protectedLabel={t("protected.tooltip")} /> : unknown;
  const open = r.status === "open";
  // What is shown no longer is not asked for, nor said to be gone, one by one.
  const showsMedia = open || r.outcome === "referred";
  const hadMedia = r.content.sessions.some((s) => s.exercises.some((e) => e.media.length > 0));
  const content = showsMedia ? r.content : withoutPictures(r.content);
  const noteLabel = t(operators ? "trainingFriends.cases.noteOps" : "safeguarding.outcomeNote");
  const facts: [string, ReactNode][] = [
    ...("giver" in r
      ? [[t("friendProgrammes.cases.giver"), r.giver?.name ?? unknown] as [string, ReactNode]]
      : ([
          [t("friendProgrammes.cases.giver"), who(r.reported)],
          [t("safeguarding.reporter"), who(r.reporter)],
        ] as [string, ReactNode][])),
    [t("safeguarding.reportedAt"), when(r.createdAt)],
    ...(r.note ? [[t("safeguarding.note"), r.note] as [string, ReactNode]] : []),
    ...(r.outcome
      ? [
          [
            t("safeguarding.outcome"),
            [t(outcomeKey(r.outcome, operators)), ...(r.closedAt ? [when(r.closedAt)] : [])].join(
              " · ",
            ),
          ] as [string, ReactNode],
        ]
      : []),
    ...(r.outcomeNote ? [[noteLabel, r.outcomeNote] as [string, ReactNode]] : []),
  ];
  return (
    <>
      <section className="space-y-2" data-testid="friend-programme-case-facts">
        <p className="font-medium">{t(enumKey("chat.reportReasons", r.reason))}</p>
        <p className="text-sm text-muted">
          {t("friendProgrammes.cases.given", { time: when(r.writtenAt) })}
        </p>
        <dl className="space-y-1 text-sm">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt className="inline text-muted">{label}: </dt>
              <dd className="inline whitespace-pre-wrap break-words">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section
        className="space-y-4"
        aria-label={t("givenProgrammes.cases.content")}
        data-testid="friend-programme-case-content"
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
          mediaFrom={
            clubId
              ? `/api/v1/clubs/${clubId}/safeguarding/friend-programmes/${r.id}`
              : `/api/v1/ops/training-friends/programme-reports/${r.id}`
          }
        />
      </section>
      {open ? (
        <ActionForm
          action={clubId ? "friend-programme-report-close" : "ops-friend-programme-report-close"}
          className="max-w-prose space-y-4"
        >
          {clubId ? <input type="hidden" name="clubId" value={clubId} /> : null}
          <input type="hidden" name="reportId" value={r.id} />
          <fieldset className="space-y-2">
            <legend className="font-medium">{t("givenProgrammes.cases.choose")}</legend>
            {FRIEND_PROGRAMME_REPORT_OUTCOMES.map((o) => (
              <label key={o} className="flex items-start gap-3">
                <input
                  type="radio"
                  name="outcome"
                  value={o}
                  required
                  className="mt-1 size-5 shrink-0"
                />
                <span>{t(outcomeKey(o, operators))}</span>
              </label>
            ))}
          </fieldset>
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              name="sure"
              value="1"
              className="mt-1 size-5 shrink-0"
              data-testid="friend-programme-sure"
            />
            <span>
              {t("givenProgrammes.cases.sure")}
              <span className="block text-sm text-muted">
                {t("givenProgrammes.cases.sureHint")}
              </span>
            </span>
          </label>
          {error === "sure_needed" ? (
            <p role="alert" className="text-sm text-protected" data-testid="friend-sure-needed">
              {t("givenProgrammes.cases.sureNeeded")}
            </p>
          ) : null}
          <label className="block space-y-1 text-sm">
            <span>{noteLabel}</span>
            <textarea name="note" rows={3} maxLength={1000} className={inputClass} />
          </label>
          <button type="submit" className={buttonClass} data-testid="friend-programme-report-close">
            {t("safeguarding.close")}
          </button>
        </ActionForm>
      ) : null}
    </>
  );
}
