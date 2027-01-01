// SPDX-License-Identifier: AGPL-3.0-only
// Reported comments between adult friends in "Min träning" (P3.25 part E):
// no club has anything to do with them, so whoever moderates for the server
// reads them. Who reported is not in the answer; nothing about oneself is.
// The notice of a reported programme leads here too: said above, when there is one.
import { LinkButton } from "@laganda/ui/links";
import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { FormError } from "../../../../components/form-error.tsx";
import {
  CaseChoices,
  caseStatus,
  FriendCommentReports,
} from "../../../../components/friend-comment-reports.tsx";
import { one, type OpsPageProps } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import {
  getMe,
  getOpsFriendCommentReports,
  getOpsFriendProgrammeReports,
} from "../../../../server/data.ts";

const BASE = "/ops/training-friends";

export async function generateMetadata() {
  return { title: (await getTranslations())("trainingFriends.cases.title") };
}

export default async function OpsFriendCommentsPage({ searchParams }: OpsPageProps) {
  const [query, me] = await Promise.all([searchParams, getMe()]);
  if (me.trainingFriends !== true) notFound();
  const status = caseStatus(query.status);
  const [t, page, programmes] = await Promise.all([
    getTranslations(),
    getOpsFriendCommentReports(status, one(query.cursor) || null),
    getOpsFriendProgrammeReports("open", null),
  ]);
  if (!page) forbidden();
  return (
    <div className="space-y-6" data-testid="ops-friend-comments">
      <PageHeading helpTopic="ops.friend-comments">{t("trainingFriends.cases.title")}</PageHeading>
      <p className="max-w-prose text-muted">{t("trainingFriends.cases.introOps")}</p>
      <FormError code={query.error} />
      {programmes && programmes.items.length > 0 ? (
        <section
          className="space-y-3 rounded-lg border border-border bg-raised p-4"
          aria-label={t("friendProgrammes.cases.title")}
          data-testid="ops-programmes-waiting"
        >
          <p>{t("friendProgrammes.cases.waiting")}</p>
          <LinkButton href={`${BASE}/programmes`}>{t("friendProgrammes.cases.show")}</LinkButton>
        </section>
      ) : null}
      <CaseChoices base={BASE} status={status} />
      <FriendCommentReports
        reports={page.items}
        nextCursor={page.nextCursor}
        clubId={null}
        base={BASE}
        status={status}
      />
    </div>
  );
}
