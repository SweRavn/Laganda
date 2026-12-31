// SPDX-License-Identifier: AGPL-3.0-only
// One question about a new match time (P3.42 part D): the notice leads here.
import { getTranslations } from "next-intl/server";

import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { AskedMatchMoveView } from "../../../../../../components/match-moves-asked.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getAskedMatchMove } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string; askId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("matchMoves.asked.title") };
}

export default async function AskedMatchMovePage({ params, searchParams }: Props) {
  const [{ groupId, askId }, query, t] = await Promise.all([
    params,
    searchParams,
    getTranslations("matchMoves.asked"),
  ]);
  const asked = await getAskedMatchMove(groupId, askId);
  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-2">
        <PageHeading helpTopic="activities.move-answer">
          {t("question", { team: asked.team })}
        </PageHeading>
        <FormError code={query.error} />
        {query.answered ? <Notice>{t("saved")}</Notice> : null}
      </div>
      <AskedMatchMoveView groupId={groupId} asked={asked} />
    </div>
  );
}
