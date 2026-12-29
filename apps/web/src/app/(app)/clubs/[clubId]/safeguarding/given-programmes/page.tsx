// SPDX-License-Identifier: AGPL-3.0-only
// Reported programmes that a leader gave (P3.38 part B), beside the club's
// other reports: who, why and when. No titles here: what was written is on the
// report's own page. For the safeguarding officers, with a second factor.
import { enumKey } from "@laganda/i18n";
import { isUuid } from "@laganda/shared";
import { EmptyState, formatDateTime } from "@laganda/ui";
import { Choices, LinkButton, RowLink } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { FormError } from "../../../../../../components/form-error.tsx";
import { HistoryError } from "../../../../../../components/history-list.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getGivenProgrammeReports, getMe } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("givenProgrammes.cases.title") };
}

export default async function GivenProgrammeReportsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, me] = await Promise.all([params, searchParams, getMe()]);
  if (!me.myTraining) notFound();
  const status = query.status === "closed" ? "closed" : "open";
  const cursor = typeof query.cursor === "string" && isUuid(query.cursor) ? query.cursor : null;
  const [t, locale, timeZone, reports] = await Promise.all([
    getTranslations(),
    getLocale(),
    getTimeZone(),
    getGivenProgrammeReports(clubId, status, cursor),
  ]);
  const when = (iso: string) =>
    formatDateTime(iso, { locale, timeZone, dateStyle: "medium", timeStyle: "short" });
  const base = `/clubs/${clubId}/safeguarding/given-programmes`;
  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <PageHeading helpTopic="safeguarding.given-programmes">
          {t("givenProgrammes.cases.title")}
        </PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("givenProgrammes.cases.intro")}</p>
      </div>
      <FormError code={query.error} />
      <Choices aria-label={t("givenProgrammes.cases.title")}>
        {(["open", "closed"] as const).map((s) => (
          <a key={s} href={`${base}?status=${s}`} aria-current={s === status ? "page" : undefined}>
            {t(`safeguarding.${s}`)}
          </a>
        ))}
      </Choices>
      {reports.error ? (
        <HistoryError code={reports.error} />
      ) : reports.page && reports.page.items.length > 0 ? (
        <ul className="space-y-3" data-testid="given-reports">
          {reports.page.items.map((r) => (
            <li key={r.id} data-testid="given-report-row">
              <RowLink href={`${base}/${r.id}`}>
                {t(enumKey("givenProgrammes.report.reasons", r.reason))}
              </RowLink>
              <span className="block text-sm text-muted">
                {[
                  t(r.toOne ? "givenProgrammes.cases.toOne" : "givenProgrammes.cases.toGroup"),
                  `${t("safeguarding.reportedAt")}: ${when(r.createdAt)}`,
                  ...(r.outcome ? [t(enumKey("givenProgrammes.cases.outcomes", r.outcome))] : []),
                ].join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title={t("safeguarding.empty")} />
      )}
      {reports.page?.nextCursor ? (
        <LinkButton href={`${base}?status=${status}&cursor=${reports.page.nextCursor}`}>
          {t("givenProgrammes.more")}
        </LinkButton>
      ) : null}
    </div>
  );
}
