// SPDX-License-Identifier: AGPL-3.0-only
// One reported programme between friends under 18 (P3.38 part C): what was
// reported, as it was then, who and why, and closing the case. The club's
// pages have the way back.
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { FormError } from "../../../../../../../components/form-error.tsx";
import { FriendProgrammeCase } from "../../../../../../../components/friend-programme-reports.tsx";
import { HistoryError } from "../../../../../../../components/history-list.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { getFriendProgrammeReport, getMe } from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; reportId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("friendProgrammes.cases.one") };
}

export default async function FriendProgrammeReportPage({ params, searchParams }: Props) {
  const [{ clubId, reportId }, query, me] = await Promise.all([params, searchParams, getMe()]);
  if (me.trainingFriends !== true) notFound();
  const [t, found] = await Promise.all([
    getTranslations(),
    getFriendProgrammeReport(clubId, reportId),
  ]);
  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <PageHeading helpTopic="safeguarding.friend-programmes">
          {t("friendProgrammes.cases.one")}
        </PageHeading>
      </div>
      {query.error === "sure_needed" ? null : <FormError code={query.error} />}
      {found.page ? (
        <FriendProgrammeCase report={found.page} clubId={clubId} error={query.error} />
      ) : (
        <HistoryError code={found.error ?? "error"} />
      )}
    </div>
  );
}
