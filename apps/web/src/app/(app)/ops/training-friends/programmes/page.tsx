// SPDX-License-Identifier: AGPL-3.0-only
// Reported programmes between adult friends (P3.38 part C), beside their
// comments: no club has anything to do with them. Who reported is not in the
// answer; nothing about oneself is.
import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { FormError } from "../../../../../components/form-error.tsx";
import { CaseChoices, caseStatus } from "../../../../../components/friend-comment-reports.tsx";
import { FriendProgrammeReports } from "../../../../../components/friend-programme-reports.tsx";
import { one, type OpsPageProps } from "../../../../../components/ops.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getMe, getOpsFriendProgrammeReports } from "../../../../../server/data.ts";

const BASE = "/ops/training-friends/programmes";

export async function generateMetadata() {
  return { title: (await getTranslations())("friendProgrammes.cases.title") };
}

export default async function OpsFriendProgrammesPage({ searchParams }: OpsPageProps) {
  const [query, me] = await Promise.all([searchParams, getMe()]);
  if (me.trainingFriends !== true) notFound();
  const status = caseStatus(query.status);
  const [t, page] = await Promise.all([
    getTranslations(),
    getOpsFriendProgrammeReports(status, one(query.cursor) || null),
  ]);
  if (!page) forbidden();
  const title = t("friendProgrammes.cases.title");
  return (
    <div className="space-y-6" data-testid="ops-friend-programmes">
      <PageHeading helpTopic="ops.friend-programmes">{title}</PageHeading>
      <p className="max-w-prose text-muted">{t("friendProgrammes.cases.introOps")}</p>
      <FormError code={query.error} />
      <CaseChoices base={BASE} status={status} label={title} />
      <FriendProgrammeReports
        reports={page.items}
        nextCursor={page.nextCursor}
        base={BASE}
        status={status}
        operators
      />
    </div>
  );
}
