// SPDX-License-Identifier: AGPL-3.0-only
// Other clubs' questions to the team about new match times (P3.42 part D), for
// those who plan its activities, the latest first.
import { LinkButton } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { AskedMatchMoveItem } from "../../../../../components/match-moves-asked.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getAskedMatchMoves } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("matchMoves.asked.title") };
}

export default async function AskedMatchMovesPage({ params, searchParams }: Props) {
  const [{ groupId }, query, t] = await Promise.all([
    params,
    searchParams,
    getTranslations("matchMoves.asked"),
  ]);
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const { items, nextCursor } = await getAskedMatchMoves(groupId, cursor);
  const page = `/groups/${groupId}/match-moves`;
  return (
    <div className="max-w-3xl space-y-4" data-testid="asked-moves-page">
      <PageHeading helpTopic="activities.move-answer">{t("title")}</PageHeading>
      <p className="text-muted">{t("intro")}</p>
      {items.length === 0 ? (
        <p data-testid="asked-moves-none">{t("none")}</p>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <AskedMatchMoveItem key={item.id} groupId={groupId} item={item} />
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        {cursor ? <LinkButton href={page}>{t("newest")}</LinkButton> : null}
        {nextCursor ? (
          <LinkButton href={`${page}?cursor=${nextCursor}`}>{t("older")}</LinkButton>
        ) : null}
      </div>
    </div>
  );
}
