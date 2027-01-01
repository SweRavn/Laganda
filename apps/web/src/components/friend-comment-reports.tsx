// SPDX-License-Identifier: AGPL-3.0-only
// Reported comments between friends (P3.25 part E), for a club's safeguarding
// officers and for whoever moderates for the server: what was written, the
// reason and closing the case. Never the workout.
import { enumKey } from "@laganda/i18n";
import {
  type FriendCommentReport,
  type OpsFriendCommentReport,
  type PersonSummary,
  WORKOUT_COMMENT_REPORT_OUTCOMES,
} from "@laganda/shared";
import { EmptyState, formatDateTime, PersonName } from "@laganda/ui";
import { Choices, LinkButton, openerClass } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { ActionForm, buttonClass, inputClass } from "./action-form.tsx";
import { cardClass } from "./workout-sharing.tsx";

export type CaseStatus = "open" | "closed";
export const caseStatus = (value: string | string[] | undefined): CaseStatus =>
  value === "closed" ? "closed" : "open";

export async function CaseChoices({
  base,
  status,
  label,
}: {
  base: string;
  status: CaseStatus;
  /** What the cases are about, when not friends' comments. */
  label?: string;
}) {
  const t = await getTranslations();
  return (
    <Choices aria-label={label ?? t("trainingFriends.cases.title")}>
      {(["open", "closed"] as const).map((s) => (
        <a key={s} href={`${base}?status=${s}`} aria-current={s === status ? "page" : undefined}>
          {t(`safeguarding.${s}`)}
        </a>
      ))}
    </Choices>
  );
}

/** `clubId` null: the operators' own. */
export async function FriendCommentReports({
  reports,
  nextCursor,
  clubId,
  base,
  status,
}: {
  reports: readonly (FriendCommentReport | OpsFriendCommentReport)[];
  nextCursor: string | null;
  clubId: string | null;
  base: string;
  status: CaseStatus;
}) {
  const [t, locale, timeZone] = await Promise.all([getTranslations(), getLocale(), getTimeZone()]);
  if (reports.length === 0) return <EmptyState title={t("safeguarding.empty")} />;
  const when = (iso: string) =>
    formatDateTime(iso, { locale, timeZone, dateStyle: "medium", timeStyle: "short" });
  const unknown = t("workoutSharing.comments.unknown");
  const who = (person: PersonSummary | null) =>
    person ? <PersonName person={person} protectedLabel={t("protected.tooltip")} /> : unknown;
  const noteLabel = t(clubId ? "safeguarding.outcomeNote" : "trainingFriends.cases.noteOps");
  const outcomeKey = (outcome: string) =>
    enumKey(
      "trainingFriends.cases.outcomes",
      outcome === "referred" && !clubId ? "referredOps" : outcome,
    );
  return (
    <>
      <ul className="space-y-4" data-testid="friend-reports">
        {reports.map((r) => {
          const rows: [string, ReactNode][] = [
            ...("author" in r
              ? [[t("trainingFriends.cases.author"), r.author?.name ?? unknown] as [string, string]]
              : ([
                  [t("trainingFriends.cases.author"), who(r.reported)],
                  [t("safeguarding.reporter"), who(r.reporter)],
                ] as [string, ReactNode][])),
            [t("safeguarding.reportedAt"), when(r.createdAt)],
            ...(r.note ? [[t("safeguarding.note"), r.note] as [string, string]] : []),
            ...(r.outcome
              ? [
                  [
                    t("safeguarding.outcome"),
                    `${t(outcomeKey(r.outcome))}${r.closedAt ? ` · ${when(r.closedAt)}` : ""}`,
                  ] as [string, string],
                ]
              : []),
            ...(r.outcomeNote ? [[noteLabel, r.outcomeNote] as [string, string]] : []),
          ];
          return (
            <li key={r.id} className={cardClass} data-testid="friend-report">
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
                {rows.map(([label, value]) => (
                  <div key={label}>
                    <dt className="inline text-muted">{label}: </dt>
                    <dd className="inline whitespace-pre-wrap break-words">{value}</dd>
                  </div>
                ))}
              </dl>
              {r.status === "open" ? (
                <details>
                  <summary className={openerClass} data-testid="friend-report-open">
                    {t("safeguarding.close")}
                  </summary>
                  <ActionForm
                    action={clubId ? "friend-report-close" : "ops-friend-report-close"}
                    className="mt-3 max-w-prose space-y-3"
                  >
                    {clubId ? <input type="hidden" name="clubId" value={clubId} /> : null}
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
                          <span>{t(outcomeKey(o))}</span>
                        </label>
                      ))}
                    </fieldset>
                    <label className="block space-y-1 text-sm">
                      <span>{noteLabel}</span>
                      <textarea name="note" rows={3} maxLength={1000} className={inputClass} />
                    </label>
                    <button type="submit" className={buttonClass} data-testid="friend-report-close">
                      {t("safeguarding.close")}
                    </button>
                  </ActionForm>
                </details>
              ) : null}
            </li>
          );
        })}
      </ul>
      {nextCursor ? (
        <LinkButton href={`${base}?status=${status}&cursor=${nextCursor}`}>
          {t("workoutSharing.leader.more")}
        </LinkButton>
      ) : null}
    </>
  );
}
