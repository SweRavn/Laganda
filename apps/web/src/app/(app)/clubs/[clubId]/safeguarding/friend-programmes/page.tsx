// SPDX-License-Identifier: AGPL-3.0-only
// Reported programmes between friends under 18 (P3.38 part C), beside the
// club's other reports: who and why are on the report's own page. For the
// safeguarding officers, with a second factor.
import { isUuid } from "@laganda/shared";
import { EmptyState } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { FormError } from "../../../../../../components/form-error.tsx";
import { CaseChoices, caseStatus } from "../../../../../../components/friend-comment-reports.tsx";
import { FriendProgrammeReports } from "../../../../../../components/friend-programme-reports.tsx";
import { HistoryError } from "../../../../../../components/history-list.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getFriendProgrammeReports, getMe } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("friendProgrammes.cases.title") };
}

export default async function FriendProgrammeReportsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, me] = await Promise.all([params, searchParams, getMe()]);
  if (me.trainingFriends !== true) notFound();
  const status = caseStatus(query.status);
  const cursor = typeof query.cursor === "string" && isUuid(query.cursor) ? query.cursor : null;
  const [t, reports] = await Promise.all([
    getTranslations(),
    getFriendProgrammeReports(clubId, status, cursor),
  ]);
  const base = `/clubs/${clubId}/safeguarding/friend-programmes`;
  const title = t("friendProgrammes.cases.title");
  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <PageHeading helpTopic="safeguarding.friend-programmes">{title}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("friendProgrammes.cases.intro")}</p>
      </div>
      <FormError code={query.error} />
      <CaseChoices base={base} status={status} label={title} />
      {reports.error ? (
        <HistoryError code={reports.error} />
      ) : reports.page ? (
        <FriendProgrammeReports
          reports={reports.page.items}
          nextCursor={reports.page.nextCursor}
          base={base}
          status={status}
          operators={false}
        />
      ) : (
        <EmptyState title={t("safeguarding.empty")} />
      )}
    </div>
  );
}
