// SPDX-License-Identifier: AGPL-3.0-only
// One reported programme between adult friends (P3.38 part C), to read and to
// close. Who reported it is not in the answer.
import { BackLink } from "@laganda/ui/links";
import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { FormError } from "../../../../../../components/form-error.tsx";
import { FriendProgrammeCase } from "../../../../../../components/friend-programme-reports.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getMe, getOpsFriendProgrammeReport } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ reportId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("friendProgrammes.cases.one") };
}

export default async function OpsFriendProgrammePage({ params, searchParams }: Props) {
  const [{ reportId }, query, me] = await Promise.all([params, searchParams, getMe()]);
  if (me.trainingFriends !== true) notFound();
  const [t, report] = await Promise.all([getTranslations(), getOpsFriendProgrammeReport(reportId)]);
  if (!report) forbidden();
  return (
    <div className="max-w-2xl space-y-6" data-testid="ops-friend-programme">
      <div className="space-y-2">
        <BackLink href="/ops/training-friends/programmes">
          {t("friendProgrammes.cases.title")}
        </BackLink>
        <PageHeading helpTopic="ops.friend-programmes">
          {t("friendProgrammes.cases.one")}
        </PageHeading>
      </div>
      {query.error === "sure_needed" ? null : <FormError code={query.error} />}
      <FriendProgrammeCase report={report} clubId={null} error={query.error} />
    </div>
  );
}
