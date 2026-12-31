// SPDX-License-Identifier: AGPL-3.0-only
// Reported comments between friends under 18 (P3.25 part E), beside the
// chat's reports: for the safeguarding officers, with a second factor.
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { FormError } from "../../../../../../components/form-error.tsx";
import {
  CaseChoices,
  caseStatus,
  FriendCommentReports,
} from "../../../../../../components/friend-comment-reports.tsx";
import { HistoryError } from "../../../../../../components/history-list.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getFriendCommentReports, getMe } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("trainingFriends.cases.title") };
}

export default async function FriendCommentReportsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, me] = await Promise.all([params, searchParams, getMe()]);
  if (me.trainingFriends !== true) notFound();
  const status = caseStatus(query.status);
  const [t, reports] = await Promise.all([
    getTranslations(),
    getFriendCommentReports(clubId, status, typeof query.cursor === "string" ? query.cursor : null),
  ]);
  const base = `/clubs/${clubId}/safeguarding/friend-comments`;
  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <PageHeading helpTopic="safeguarding.friend-comments">
          {t("trainingFriends.cases.title")}
        </PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("trainingFriends.cases.intro")}</p>
      </div>
      <FormError code={query.error} />
      <CaseChoices base={base} status={status} />
      {reports.page ? (
        <FriendCommentReports
          reports={reports.page.items}
          nextCursor={reports.page.nextCursor}
          clubId={clubId}
          base={base}
          status={status}
        />
      ) : (
        <HistoryError code={reports.error} />
      )}
    </div>
  );
}
